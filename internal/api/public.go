package api

import (
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gostream/internal/db"
	"gostream/internal/stream"
)

const maxListenerRequests = 5

type publicTrack struct {
	ID       int    `json:"id,omitempty"`
	Title    string `json:"title"`
	Artist   string `json:"artist"`
	Album    string `json:"album,omitempty"`
	Artwork  string `json:"artwork,omitempty"`
	PlayedAt string `json:"played_at,omitempty"`
}

func (s *Server) handlePublicStation(c *gin.Context) {
	cfg := s.config()
	if !cfg.Public.Enabled {
		c.JSON(http.StatusOK, gin.H{"enabled": false})
		return
	}
	status := s.status()
	out := gin.H{
		"enabled":     true,
		"requests":    cfg.Public.Requests && s.current.Load().ready(),
		"name":        cfg.Public.StationName,
		"listen_url":  cfg.EffectiveListenURL(),
		"on_air":      status.IsConnected,
		"server_time": status.ServerTime,
		"recent":      []publicTrack{},
		"now":         nil,
	}
	if p := status.Current; p != nil {
		now := gin.H{"started_at": p.StartedAt, "duration_seconds": p.DurationSeconds}
		if p.Track != nil {
			now["title"], now["artist"], now["album"], now["artwork"] = p.Track.Title, p.Track.Artist, p.Track.Album, p.Track.ArtworkS3Key
		} else {
			now["title"], now["artist"] = p.Jingle.Name, cfg.Public.StationName
		}
		out["now"] = now
	}
	if database := s.db(); database != nil {
		entries, _, err := database.History(db.HistoryFilter{Kind: "track", Limit: 6})
		if err == nil {
			recent := []publicTrack{}
			for i, e := range entries {
				// The newest entry is what is playing now.
				if i == 0 && status.Current != nil && status.Current.Track != nil && e.TrackID == status.Current.Track.ID {
					continue
				}
				recent = append(recent, publicTrack{Title: e.Title, Artist: e.Artist, Artwork: e.ArtworkS3Key, PlayedAt: e.PlayedAt.UTC().Format(time.RFC3339)})
			}
			out["recent"] = recent[:min(5, len(recent))]
		}
	}
	c.JSON(http.StatusOK, out)
}

func (s *Server) requestsOpen(c *gin.Context) bool {
	cfg := s.config()
	if !cfg.Public.Enabled || !cfg.Public.Requests {
		c.JSON(http.StatusForbidden, gin.H{"error": "requests are closed"})
		return false
	}
	return true
}

func (s *Server) handlePublicSearch(c *gin.Context) {
	if !s.requestsOpen(c) {
		return
	}
	if !s.limits.allow("search:"+c.ClientIP(), 60, time.Minute) {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "slow down a little"})
		return
	}
	q := strings.TrimSpace(c.Query("q"))
	out := []publicTrack{}
	if len(q) >= 2 && len(q) <= 80 {
		tracks, _, err := s.db().QueryTracks(db.TrackFilter{Query: q, Sort: "title", Limit: 20})
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "search failed"})
			return
		}
		for _, t := range tracks {
			out = append(out, publicTrack{ID: t.ID, Title: t.Title, Artist: t.Artist, Album: t.Album, Artwork: t.ArtworkS3Key})
		}
	}
	c.JSON(http.StatusOK, out)
}

func (s *Server) handlePublicRequest(c *gin.Context) {
	if !s.requestsOpen(c) {
		return
	}
	var req struct {
		TrackID int `json:"track_id"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	engine := s.engine()
	track, err := s.db().GetTrack(req.TrackID)
	if err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "track not found"})
		return
	}
	for _, item := range engine.Status().Queue {
		if item.Track != nil && item.Track.ID == track.ID && item.Source != stream.SourceAuto {
			c.JSON(http.StatusConflict, gin.H{"error": "that one is already coming up"})
			return
		}
	}
	if engine.ListenerRequests() >= maxListenerRequests {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "the request list is full, try again shortly"})
		return
	}
	if !s.limits.allow("request:"+c.ClientIP(), 1, 2*time.Minute) {
		c.JSON(http.StatusTooManyRequests, gin.H{"error": "one request every couple of minutes, please"})
		return
	}
	if _, err := engine.QueueTrack(*track, stream.SourceListener); err != nil {
		c.JSON(http.StatusConflict, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "requested"})
}
