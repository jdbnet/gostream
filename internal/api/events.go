package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"gostream/internal/stream"
)

// hub tells open event streams that the station's state changed.
type hub struct {
	mu   sync.Mutex
	subs map[chan struct{}]struct{}
}

func (h *hub) subscribe() (chan struct{}, func()) {
	ch := make(chan struct{}, 1)
	h.mu.Lock()
	if h.subs == nil {
		h.subs = map[chan struct{}]struct{}{}
	}
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs, ch)
		h.mu.Unlock()
	}
}

func (h *hub) notify() {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (s *Server) status() stream.Status {
	if e := s.engine(); e != nil {
		return e.Status()
	}
	return stream.Status{Queue: []stream.Item{}, OnAir: stream.OnAir{Reason: stream.ReasonNone}, ServerTime: time.Now()}
}

// handleStatus answers health checks for anyone, and gives signed-in users the whole picture.
func (s *Server) handleStatus(c *gin.Context) {
	status := s.status()
	if s.currentUser(c) == nil {
		c.JSON(http.StatusOK, gin.H{"is_connected": status.IsConnected, "is_reconnecting": status.IsReconnecting})
		return
	}
	c.JSON(http.StatusOK, status)
}

func (s *Server) handleEvents(c *gin.Context) {
	changed, done := s.hub.subscribe()
	defer done()
	c.Header("Content-Type", "text/event-stream")
	c.Header("X-Accel-Buffering", "no")
	beat := time.NewTicker(15 * time.Second)
	defer beat.Stop()
	for {
		// A session revoked while the stream is open stops getting updates.
		if s.currentUser(c) == nil {
			return
		}
		data, err := json.Marshal(s.status())
		if err != nil {
			return
		}
		if _, err := fmt.Fprintf(c.Writer, "event: status\ndata: %s\n\n", data); err != nil {
			return
		}
		c.Writer.Flush()
		select {
		case <-c.Request.Context().Done():
			return
		case <-changed:
			time.Sleep(100 * time.Millisecond) // let a burst of changes settle
		case <-beat.C:
		}
	}
}
