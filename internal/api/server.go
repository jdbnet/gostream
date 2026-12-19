package api

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"path"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"

	"gostream/internal/auth"
	"gostream/internal/config"
	"gostream/internal/db"
	"gostream/internal/storage"
	"gostream/internal/stream"
)

// runtime is what saving Settings replaces, swapped as one so requests never see a half-built station.
type runtime struct {
	cfg      *config.Config
	database *db.DB
	store    storage.Backend
	engine   *stream.Engine
}

func (r *runtime) ready() bool { return r.database != nil && r.store != nil }

type Server struct {
	router *gin.Engine
	http   *http.Server
	auth   *auth.Store
	hub    hub
	scans  scanJob
	limits limiter

	current  atomic.Pointer[runtime]
	applying sync.Mutex
}

func NewServer(cfg *config.Config, accounts *auth.Store, frontendFS embed.FS) *Server {
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.LoggerWithConfig(gin.LoggerConfig{SkipPaths: []string{"/api/status", "/stream"}}), gin.Recovery())
	// Only a proxy on a private network may say who the client is.
	_ = r.SetTrustedProxies([]string{"127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1", "fc00::/7"})

	s := &Server{router: r, auth: accounts}
	s.apply(cfg)
	s.routes(r)
	s.static(r, frontendFS)
	return s
}

func (s *Server) config() *config.Config { return s.current.Load().cfg }
func (s *Server) db() *db.DB             { return s.current.Load().database }
func (s *Server) files() storage.Backend { return s.current.Load().store }
func (s *Server) engine() *stream.Engine { return s.current.Load().engine }

// apply connects the database and storage for a config and starts a fresh engine.
func (s *Server) apply(cfg *config.Config) []string {
	s.applying.Lock()
	defer s.applying.Unlock()

	problems := []string{}
	next := &runtime{cfg: cfg}
	old := s.current.Load()

	if database, err := db.Connect(cfg); err != nil {
		log.Printf("Warning: Failed to connect to database: %v", err)
		problems = append(problems, "Database: "+err.Error())
	} else {
		next.database = database
	}
	if store, err := storage.New(cfg); err != nil {
		log.Printf("Warning: Failed to initialize storage: %v", err)
		problems = append(problems, "Storage: "+err.Error())
	} else {
		next.store = store
		if local, ok := store.(*storage.LocalBackend); ok && !local.Writable() {
			log.Printf("Warning: tracks path %s is read-only; uploads are disabled but scanning and playback will work", local.TracksPath())
		}
	}

	if old != nil && old.engine != nil {
		old.engine.Stop()
	}
	if next.ready() {
		next.engine = stream.NewEngine(cfg, next.database, next.store, s.hub.notify)
		next.engine.Start()
	} else {
		log.Printf("Warning: Stream engine disabled until database and storage are configured.")
	}
	s.current.Store(next)
	if old != nil && old.database != nil {
		old.database.Close()
	}
	s.hub.notify()
	return problems
}

func (s *Server) routes(r *gin.Engine) {
	protection := http.NewCrossOriginProtection()
	api := r.Group("/api")
	api.Use(func(c *gin.Context) {
		if err := protection.Check(c.Request); err != nil {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"error": "cross-origin request refused"})
			return
		}
		c.Header("Cache-Control", "no-store")
		c.Next()
	})

	r.GET("/stream", s.handleStream)
	r.HEAD("/stream", s.handleStream)

	// Open to anyone.
	api.GET("/status", s.handleStatus)
	api.GET("/auth/me", s.handleMe)
	api.POST("/auth/setup", s.handleSetup)
	api.POST("/auth/login", s.handleLogin)
	api.POST("/auth/verify-2fa", s.handleVerify2FA)
	api.POST("/auth/logout", s.handleLogout)
	api.GET("/auth/sso/login", s.handleSSOLogin)
	api.POST("/auth/sso/callback", s.handleSSOCallback)
	api.GET("/public/station", s.handlePublicStation)
	api.GET("/public/search", s.requireStation, s.handlePublicSearch)
	api.POST("/public/request", s.requireStation, s.handlePublicRequest)
	api.GET("/artwork", s.requireStation, s.handleGetArtwork)

	private := api.Group("", s.requireUser)
	private.GET("/config", s.handleGetConfig)
	private.POST("/config", s.handleSaveConfig)
	private.GET("/events", s.handleEvents)
	private.POST("/account/password", s.handleChangePassword)
	private.POST("/account/2fa/setup", s.handleBegin2FA)
	private.POST("/account/2fa/enable", s.handleEnable2FA)
	private.POST("/account/2fa/disable", s.handleDisable2FA)
	private.GET("/users", s.handleUsers)
	private.POST("/users", s.handleCreateUser)
	private.DELETE("/users/:id", s.handleDeleteUser)
	private.POST("/users/:id/password", s.handleUserPassword)

	station := private.Group("", s.requireStation)
	station.POST("/stream/skip", s.handleSkip)
	station.POST("/stream/reload", s.handleReload)
	station.POST("/stream/request/:id", s.handleRequestTrack)
	station.POST("/queue", s.handleQueueAdd)
	station.PUT("/queue/:uid", s.handleQueueMove)
	station.DELETE("/queue/:uid", s.handleQueueRemove)
	station.POST("/queue/:uid/play", s.handleQueuePlay)

	station.GET("/tracks", s.handleGetTracks)
	station.POST("/tracks", s.handleUploadTrack)
	station.PUT("/tracks/:id", s.handleUpdateTrack)
	station.POST("/tracks/:id/artwork", s.handleReplaceArtwork)
	station.DELETE("/tracks/:id", s.handleDeleteTrack)

	station.GET("/library/tracks", s.handleLibraryTracks)
	station.GET("/library/artists", s.handleLibraryArtists)
	station.GET("/library/albums", s.handleLibraryAlbums)
	station.GET("/library/genres", s.handleLibraryGenres)
	station.POST("/library/tracks/ids", s.handleLibraryTrackIDs)
	station.GET("/library/health", s.handleLibraryHealth)
	station.POST("/library/tracks/bulk-edit", s.handleBulkEdit)
	station.POST("/library/tracks/bulk-delete", s.handleBulkDelete)

	station.GET("/jingles", s.handleGetJingles)
	station.POST("/jingles", s.handleUploadJingle)
	station.GET("/jingles/:id/audio", s.handleStreamJingle)
	station.PUT("/jingles/:id", s.handleUpdateJingle)
	station.DELETE("/jingles/:id", s.handleDeleteJingle)
	station.GET("/jingle-groups", s.handleJingleGroups)
	station.POST("/jingle-groups", s.handleSaveJingleGroup)
	station.PUT("/jingle-groups/:id", s.handleSaveJingleGroup)
	station.DELETE("/jingle-groups/:id", s.handleDeleteJingleGroup)

	station.GET("/playlists", s.handleGetPlaylists)
	station.POST("/playlists", s.handleCreatePlaylist)
	station.POST("/playlists/preview", s.handlePreviewRules)
	station.PUT("/playlists/:id", s.handleUpdatePlaylist)
	station.DELETE("/playlists/:id", s.handleDeletePlaylist)
	station.GET("/playlists/:id/tracks", s.handleGetPlaylistTracks)
	station.POST("/playlists/:id/tracks", s.handleAddPlaylistTrack)
	station.POST("/playlists/:id/tracks/bulk", s.handleBulkAddPlaylistTracks)
	station.DELETE("/playlists/:id/tracks", s.handleBulkRemovePlaylistTracks)
	station.PUT("/playlists/:id/tracks/order", s.handleReorderPlaylistTracks)
	station.DELETE("/playlists/:id/tracks/:trackId", s.handleRemovePlaylistTrack)

	station.GET("/timetables", s.handleGetTimetables)
	station.POST("/timetables", s.handleCreateTimetable)
	station.PUT("/timetables/:id", s.handleRenameTimetable)
	station.POST("/timetables/:id/activate", s.handleActivateTimetable)
	station.DELETE("/timetables/:id", s.handleDeleteTimetableSchedule)
	station.GET("/timetables/:id/entries", s.handleTimetableEntries)
	station.PUT("/timetables/:id/entries", s.handleSaveTimetableEntries)
	station.GET("/timetable", s.handleGetTimetable)
	station.POST("/timetable", s.handleSaveTimetable)
	station.DELETE("/timetable/:id", s.handleDeleteTimetable)

	station.GET("/history", s.handleGetHistory)
	station.GET("/history.csv", s.handleHistoryCSV)
	station.GET("/reports", s.handleReports)
	station.GET("/listeners", s.handleListeners)

	station.GET("/storage/scan", s.handleStorageScanStatus)
	station.POST("/storage/scan", s.handleStorageScan)
	station.POST("/storage/refresh", s.handleRefreshMetadata)
}

func (s *Server) requireStation(c *gin.Context) {
	if !s.current.Load().ready() {
		c.AbortWithStatusJSON(http.StatusServiceUnavailable, gin.H{"error": "Database or storage not configured. Please save settings."})
		return
	}
	c.Next()
}

func (s *Server) static(r *gin.Engine, frontendFS embed.FS) {
	files, err := fs.Sub(frontendFS, "frontend/dist")
	if err != nil {
		panic(err)
	}
	server := http.FileServer(http.FS(files))
	r.NoRoute(func(c *gin.Context) {
		p := c.Request.URL.Path
		if p == "/api" || strings.HasPrefix(p, "/api/") {
			c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
			return
		}
		name := strings.TrimPrefix(path.Clean(p), "/")
		if _, err := fs.Stat(files, name); name == "" || err != nil {
			// Any other path is a page of the app.
			c.Request.URL.Path = "/"
			c.Header("Cache-Control", "no-cache")
		} else if strings.HasSuffix(name, ".js") || strings.HasSuffix(name, ".css") || strings.HasSuffix(name, ".woff2") {
			// Build output is content-hashed.
			c.Header("Cache-Control", "public, max-age=31536000, immutable")
		}
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Referrer-Policy", "same-origin")
		c.Header("X-Frame-Options", "SAMEORIGIN")
		server.ServeHTTP(c.Writer, c.Request)
	})
}

func (s *Server) Start() error {
	s.http = &http.Server{
		Addr:              fmt.Sprintf(":%d", s.config().Server.Port),
		Handler:           s.router,
		ReadHeaderTimeout: 15 * time.Second,
	}
	if err := s.http.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func (s *Server) Shutdown() {
	if s.http != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = s.http.Shutdown(ctx)
	}
	if e := s.engine(); e != nil {
		e.Stop()
	}
}

// StartLibraryScanOnBoot scans a local library when the config asks for it.
func (s *Server) StartLibraryScanOnBoot() {
	rt := s.current.Load()
	if rt.ready() && rt.cfg.Storage.Type == "local" && rt.cfg.Storage.AutoScanOnStartup {
		s.startLibraryJob(false)
	}
}

func (s *Server) handleSkip(c *gin.Context) {
	s.engine().Skip()
	c.JSON(http.StatusOK, gin.H{"status": "skipped"})
}

func (s *Server) handleReload(c *gin.Context) {
	s.engine().Flush(s.engine().Status().OnAir.PlaylistID)
	c.JSON(http.StatusOK, gin.H{"status": "reloaded"})
}
