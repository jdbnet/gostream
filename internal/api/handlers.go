package api

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gostream/internal/config"
	"gostream/internal/db"
	"gostream/internal/storage"
	"gostream/internal/stream"
)

// Tracks
func (s *Server) handleGetTracks(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	if page < 1 {
		page = 1
	}
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "50"))
	if limit <= 0 {
		limit = 50
	}
	if limit > 1000 {
		limit = 1000
	}
	offset := (page - 1) * limit
	searchQuery := c.Query("q")

	tracks, total, err := s.db().GetTracks(searchQuery, offset, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"tracks": tracks,
		"total":  total,
	})
}

func (s *Server) handleUploadTrack(c *gin.Context) {
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "file missing"})
		return
	}
	defer file.Close()

	title := c.PostForm("title")
	artist := c.PostForm("artist")

	tmpDir, err := os.MkdirTemp("", "gostream_upload")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer os.RemoveAll(tmpDir)

	inPath := filepath.Join(tmpDir, "input.mp3")
	if err := c.SaveUploadedFile(header, inPath); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	opts := storage.TrackImportOptions{
		Title:  title,
		Artist: artist,
	}
	if playlistID := c.PostForm("playlist_id"); playlistID != "" {
		if pid, err := strconv.Atoi(playlistID); err == nil {
			opts.PlaylistID = pid
		}
	}

	t, err := storage.ProcessTrack(s.db(), s.files(), inPath, opts)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, t)
}

func (s *Server) handleUpdateTrack(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	track, err := s.db().GetTrack(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "track not found"})
		return
	}

	var req struct {
		Title       string `json:"title"`
		Artist      string `json:"artist"`
		Album       string `json:"album"`
		AlbumArtist string `json:"album_artist"`
		Genre       string `json:"genre"`
		Year        int    `json:"year"`
		TrackNumber int    `json:"track_number"`
		DiscNumber  int    `json:"disc_number"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if strings.TrimSpace(req.Title) == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "title is required"})
		return
	}

	track.Title = strings.TrimSpace(req.Title)
	track.Artist = strings.TrimSpace(req.Artist)
	track.Album = strings.TrimSpace(req.Album)
	track.AlbumArtist = strings.TrimSpace(req.AlbumArtist)
	track.Genre = strings.TrimSpace(req.Genre)
	track.Year = req.Year
	track.TrackNumber = req.TrackNumber
	track.DiscNumber = req.DiscNumber
	if err := s.db().UpdateTrackMetadata(track); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	s.engine().UpdateTrack(*track)
	c.JSON(http.StatusOK, track)
}

func (s *Server) handleReplaceArtwork(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	track, err := s.db().GetTrack(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "track not found"})
		return
	}
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "file missing"})
		return
	}
	defer file.Close()

	ext := strings.ToLower(filepath.Ext(header.Filename))
	switch ext {
	case ".jpg", ".jpeg", ".png", ".webp":
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "artwork must be a jpeg, png, or webp image"})
		return
	}
	if ext == ".jpeg" {
		ext = ".jpg"
	}
	key := fmt.Sprintf("artworks/%d_%d%s", id, time.Now().UnixNano(), ext)
	if err := s.files().Upload(key, file, artworkContentType(key)); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	previous := track.ArtworkS3Key
	track.ArtworkS3Key = key
	if err := s.db().UpdateTrackMetadata(track); err != nil {
		_ = s.files().Delete(key)
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if previous != "" && previous != key {
		_ = s.files().Delete(previous)
	}
	s.engine().UpdateTrack(*track)
	c.JSON(http.StatusOK, track)
}

func (s *Server) handleDeleteTrack(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	t, err := s.db().GetTrack(id)
	if err == nil {
		_ = s.files().Delete(t.S3Key)
		_ = s.db().DeleteTrack(id)
		s.engine().ForgetTracks([]int{id})
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// Jingles
func (s *Server) handleGetJingles(c *gin.Context) {
	jingles, err := s.db().GetJingles()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, jingles)
}

func (s *Server) handleUploadJingle(c *gin.Context) {
	file, header, err := c.Request.FormFile("file")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "file missing"})
		return
	}
	defer file.Close()

	name := c.PostForm("name")
	if name == "" {
		name = header.Filename
	}

	tmpDir, err := os.MkdirTemp("", "gostream_jingle")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	defer os.RemoveAll(tmpDir)

	inPath := filepath.Join(tmpDir, "input.mp3")
	if err := c.SaveUploadedFile(header, inPath); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	j, err := storage.ProcessJingle(s.db(), s.files(), inPath, "", name)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	if group, _ := strconv.Atoi(c.PostForm("group_id")); group > 0 {
		if err := s.db().SetJingleGroup(j.ID, group); err == nil {
			j.GroupID = group
		}
	}
	s.engine().Refresh()
	c.JSON(http.StatusOK, j)
}

func (s *Server) handleStreamJingle(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	j, err := s.db().GetJingle(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "jingle not found"})
		return
	}
	reader, err := s.files().GetStream(j.S3Key)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer reader.Close()
	c.DataFromReader(http.StatusOK, -1, "audio/mpeg", reader, nil)
}

func (s *Server) handleDeleteJingle(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	j, err := s.db().GetJingle(id)
	if err == nil {
		_ = s.files().Delete(j.S3Key)
		_ = s.db().DeleteJingle(id)
		s.engine().ForgetJingle(id)
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleUpdateJingle(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))

	var req struct {
		Name    *string `json:"name"`
		GroupID *int    `json:"group_id"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			c.JSON(http.StatusBadRequest, gin.H{"error": "name is required"})
			return
		}
		if err := s.db().UpdateJingle(id, name); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}
	if req.GroupID != nil {
		if err := s.db().SetJingleGroup(id, *req.GroupID); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		s.engine().Refresh()
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// Playlists
func (s *Server) handleGetPlaylists(c *gin.Context) {
	playlists, err := s.db().GetPlaylists()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	type playlistResponse struct {
		db.Playlist
		TrackCount    int `json:"track_count"`
		TotalDuration int `json:"total_duration"`
	}
	out := make([]playlistResponse, 0, len(playlists))
	for _, playlist := range playlists {
		count, duration, _ := s.db().PlaylistTotals(&playlist)
		out = append(out, playlistResponse{Playlist: playlist, TrackCount: count, TotalDuration: duration})
	}
	c.JSON(http.StatusOK, out)
}

func (s *Server) handleCreatePlaylist(c *gin.Context) {
	var req struct {
		Name             string `json:"name"`
		Kind             string `json:"kind"`
		Rules            string `json:"rules"`
		PlaybackMode     string `json:"playback_mode"`
		ArtistSeparation int    `json:"artist_separation"`
		TrackRepeatHours int    `json:"track_repeat_hours"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	p, err := s.db().CreatePlaylist(req.Name)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if req.Kind != "" || req.Rules != "" || req.PlaybackMode != "" || req.ArtistSeparation > 0 || req.TrackRepeatHours > 0 {
		if req.Kind != "" {
			p.Kind = req.Kind
		}
		if req.Rules != "" {
			p.Rules = req.Rules
		}
		if req.PlaybackMode != "" {
			p.PlaybackMode = req.PlaybackMode
		}
		if req.ArtistSeparation > 0 {
			p.ArtistSeparation = req.ArtistSeparation
		}
		if req.TrackRepeatHours > 0 {
			p.TrackRepeatHours = req.TrackRepeatHours
		}
		if err := s.db().SavePlaylist(p); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
	}
	c.JSON(http.StatusOK, p)
}

func (s *Server) handleUpdatePlaylist(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var req struct {
		IsActive         *bool   `json:"is_active"`
		Name             *string `json:"name"`
		Kind             *string `json:"kind"`
		Rules            *string `json:"rules"`
		PlaybackMode     *string `json:"playback_mode"`
		ArtistSeparation *int    `json:"artist_separation"`
		TrackRepeatHours *int    `json:"track_repeat_hours"`
		JingleGroupID    *int    `json:"jingle_group_id"`
		JingleInterval   *int    `json:"jingle_interval"`
		IsFallback       *bool   `json:"is_fallback"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	if req.IsActive != nil {
		target := 0
		if *req.IsActive {
			target = id
		}
		if err := s.db().SetActivePlaylist(target); err != nil {
			serverError(c, err)
			return
		}
		s.engine().Refresh()
	}
	if req.IsFallback != nil {
		target := 0
		if *req.IsFallback {
			target = id
		}
		if err := s.db().SetFallbackPlaylist(target); err != nil {
			serverError(c, err)
			return
		}
		s.engine().Refresh()
	}
	if req.Name != nil || req.Kind != nil || req.Rules != nil || req.PlaybackMode != nil || req.ArtistSeparation != nil || req.TrackRepeatHours != nil || req.JingleGroupID != nil || req.JingleInterval != nil {
		playlist, err := s.db().GetPlaylist(id)
		if err != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "playlist not found"})
			return
		}
		if req.Name != nil {
			playlist.Name = *req.Name
		}
		if req.Kind != nil {
			playlist.Kind = *req.Kind
		}
		if req.Rules != nil {
			playlist.Rules = *req.Rules
		}
		if req.PlaybackMode != nil {
			playlist.PlaybackMode = *req.PlaybackMode
		}
		if req.ArtistSeparation != nil {
			playlist.ArtistSeparation = *req.ArtistSeparation
		}
		if req.TrackRepeatHours != nil {
			playlist.TrackRepeatHours = *req.TrackRepeatHours
		}
		if req.JingleGroupID != nil {
			playlist.JingleGroupID = *req.JingleGroupID
		}
		if req.JingleInterval != nil {
			playlist.JingleInterval = *req.JingleInterval
		}
		if err := s.db().SavePlaylist(playlist); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		s.engine().Refresh()
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleDeletePlaylist(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := s.db().DeletePlaylist(id); err != nil {
		serverError(c, err)
		return
	}
	s.engine().Refresh()
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleGetPlaylistTracks(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	limit, _ := strconv.Atoi(c.DefaultQuery("limit", "200"))
	offset, _ := strconv.Atoi(c.DefaultQuery("offset", "0"))
	if limit <= 0 {
		limit = 200
	}
	if limit > 500 {
		limit = 500
	}
	page, err := s.db().ListPlaylistPage(id, c.Query("q"), offset, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{
		"tracks":         page.Tracks,
		"total":          page.Total,
		"total_duration": page.TotalDuration,
		"artwork":        page.Artwork,
	})
}

func (s *Server) handleAddPlaylistTrack(c *gin.Context) {
	playlistID, _ := strconv.Atoi(c.Param("id"))
	var req struct {
		TrackID  int `json:"track_id"`
		Position int `json:"position"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	err := s.db().AddTrackToPlaylist(playlistID, req.TrackID, req.Position)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	s.engine().Flush(playlistID)
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleRemovePlaylistTrack(c *gin.Context) {
	playlistID, _ := strconv.Atoi(c.Param("id"))
	trackID, _ := strconv.Atoi(c.Param("trackId"))
	err := s.db().RemoveTrackFromPlaylist(playlistID, trackID)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	s.engine().Flush(playlistID)
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// Timetable
func (s *Server) handleGetTimetables(c *gin.Context) {
	rows, err := s.db().GetTimetables()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, rows)
}

func (s *Server) handleCreateTimetable(c *gin.Context) {
	var req struct {
		Name     string `json:"name"`
		Copy     bool   `json:"copy"`
		CopyFrom int    `json:"copy_from"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name is required"})
		return
	}
	if req.Copy && req.CopyFrom == 0 {
		if active, err := s.db().ActiveTimetable(); err == nil {
			req.CopyFrom = active.ID
		}
	}
	row, err := s.db().CreateTimetable(name, req.CopyFrom)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, row)
}

func (s *Server) handleRenameTimetable(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var req struct {
		Name string `json:"name"`
	}
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name is required"})
		return
	}
	if err := s.db().RenameTimetable(id, name); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleActivateTimetable(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := s.db().ActivateTimetable(id); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	s.engine().Refresh()
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleDeleteTimetableSchedule(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := s.db().DeleteTimetable(id); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleGetTimetable(c *gin.Context) {
	entries, err := s.db().GetTimetable()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, entries)
}

func (s *Server) handleSaveTimetable(c *gin.Context) {
	var entry db.TimetableEntry
	if err := c.BindJSON(&entry); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}
	if err := s.db().SaveTimetableEntry(&entry); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	s.engine().Refresh()

	c.JSON(http.StatusOK, entry)
}

func (s *Server) handleDeleteTimetable(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if err := s.db().DeleteTimetableEntry(id); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	s.engine().Refresh()

	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

const mask = "********"

func (s *Server) handleGetConfig(c *gin.Context) {
	safeCfg := *s.config()
	for _, secret := range []*string{&safeCfg.Database.Password, &safeCfg.Storage.S3.SecretKey, &safeCfg.Icecast.Password, &safeCfg.Icecast.AdminPassword, &safeCfg.SSO.ClientSecret} {
		if *secret != "" {
			*secret = mask
		}
	}
	c.JSON(http.StatusOK, safeCfg)
}

func (s *Server) handleSaveConfig(c *gin.Context) {
	var req config.Config
	if err := c.BindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": err.Error()})
		return
	}

	current := s.config()
	for _, secret := range []struct{ dst, keep *string }{
		{&req.Database.Password, &current.Database.Password},
		{&req.Storage.S3.SecretKey, &current.Storage.S3.SecretKey},
		{&req.Icecast.Password, &current.Icecast.Password},
		{&req.Icecast.AdminPassword, &current.Icecast.AdminPassword},
		{&req.SSO.ClientSecret, &current.SSO.ClientSecret},
	} {
		if *secret.dst == mask {
			*secret.dst = *secret.keep
		}
	}
	req.Normalize()

	if err := config.Save(&req); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	if err := config.ApplyTimezone(&req); err != nil {
		fmt.Printf("Timezone update failed: %v\n", err)
	}
	problems := s.apply(&req)
	c.JSON(http.StatusOK, gin.H{"status": "saved and applied successfully", "problems": problems})
}

func (s *Server) handleRequestTrack(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	track, err := s.db().GetTrack(id)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "track not found"})
		return
	}

	if _, err := s.engine().QueueTrack(*track, stream.SourceRequest); err != nil {
		queueError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "track requested"})
}

func (s *Server) handleGetArtwork(c *gin.Context) {
	key := c.Query("key")
	// Only artwork: this endpoint is open, and storage also holds the audio.
	if !strings.HasPrefix(key, "artworks/") {
		c.Status(http.StatusBadRequest)
		return
	}

	reader, err := s.files().GetStream(key)
	if err != nil {
		c.Status(http.StatusNotFound)
		return
	}
	defer reader.Close()

	c.Writer.Header().Del("Cache-Control")
	c.DataFromReader(http.StatusOK, -1, artworkContentType(key), reader, map[string]string{
		"Cache-Control": "public, max-age=31536000",
	})
}

func artworkContentType(key string) string {
	switch strings.ToLower(filepath.Ext(key)) {
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	default:
		return "image/jpeg"
	}
}
