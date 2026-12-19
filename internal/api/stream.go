package api

import (
	"io"
	"net/http"
	"strconv"
	"time"

	"github.com/gin-gonic/gin"

	"gostream/internal/stream"
)

func (s *Server) handleStream(c *gin.Context) {
	engine := s.engine()
	if engine == nil {
		c.Status(http.StatusServiceUnavailable)
		return
	}
	cfg := s.config()
	name := cfg.Public.StationName
	if name == "" {
		name = "GoStream"
	}
	icy := c.GetHeader("Icy-MetaData") == "1"
	header := c.Writer.Header()
	header.Set("Content-Type", "audio/mpeg")
	header.Set("Cache-Control", "no-cache, no-store")
	header.Set("Pragma", "no-cache")
	header.Set("icy-name", name)
	header.Set("icy-genre", "Various")
	header.Set("icy-br", strconv.Itoa(cfg.Icecast.Bitrate))
	header.Set("icy-pub", "1")
	header.Set("Accept-Ranges", "none")
	header.Set("Access-Control-Allow-Origin", "*")
	header.Set("X-Accel-Buffering", "no")
	if icy {
		header.Set("icy-metaint", strconv.Itoa(stream.StreamMetaInt))
	}
	c.Status(http.StatusOK)
	c.Writer.WriteHeaderNow()
	if c.Request.Method == http.MethodHead {
		return
	}

	control := http.NewResponseController(c.Writer)
	_ = control.Flush()

	burst, sub := engine.SubscribeStream()
	defer sub.Close()

	var out io.Writer = c.Writer
	var icyOut *stream.ICYWriter
	if icy {
		icyOut = stream.NewICYWriter(c.Writer, stream.StreamMetaInt)
		out = icyOut
	}
	write := func(frame []byte) error {
		_ = control.SetWriteDeadline(time.Now().Add(30 * time.Second))
		if icyOut != nil {
			icyOut.SetTitle(engine.StreamTitle())
		}
		if _, err := out.Write(frame); err != nil {
			return err
		}
		return control.Flush()
	}
	for _, frame := range burst {
		if err := write(frame); err != nil {
			return
		}
	}
	for {
		select {
		case <-c.Request.Context().Done():
			return
		case frame, ok := <-sub.Frames():
			if !ok {
				return
			}
			if err := write(frame); err != nil {
				return
			}
		}
	}
}
