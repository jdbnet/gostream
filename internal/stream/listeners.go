package stream

import (
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"gostream/internal/db"
)

const (
	listenerPoll   = 10 * time.Second
	listenerKeep   = 90 * 24 * time.Hour
	sampleInterval = 60 * time.Second
)

type icestats struct {
	Sources []struct {
		Mount     string `xml:"mount,attr"`
		Listeners int    `xml:"listeners"`
		Peak      int    `xml:"listener_peak"`
	} `xml:"source"`
}

func parseListeners(body io.Reader, mount string) (int, int, error) {
	var stats icestats
	if err := xml.NewDecoder(body).Decode(&stats); err != nil {
		return 0, 0, err
	}
	want := "/" + strings.TrimPrefix(mount, "/")
	for _, s := range stats.Sources {
		if s.Mount == want {
			return s.Listeners, s.Peak, nil
		}
	}
	return 0, 0, fmt.Errorf("mount %s is not live", want)
}

func (e *Engine) fetchListeners() (int, int, error) {
	count, peak := e.hub.Listeners(), e.hub.Peak()
	if !e.cfg.Icecast.Enabled {
		return count, peak, nil
	}
	resp, err := e.icecastAdmin("/admin/stats?mount=" + url.QueryEscape(e.cfg.Icecast.Mount))
	if err != nil {
		return count, peak, nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return count, peak, nil
	}
	n, p, err := parseListeners(io.LimitReader(resp.Body, 1<<20), e.cfg.Icecast.Mount)
	if err != nil {
		return count, peak, nil
	}
	return count + n, max(peak, p), nil
}

// listenerLoop records the audience: every change, and at least once a minute.
func (e *Engine) listenerLoop() {
	var lastSample, lastPrune time.Time
	last := -1
	for {
		count, peak, err := e.fetchListeners()
		e.mu.Lock()
		connected := e.connected
		track := 0
		if e.current != nil && e.current.Track != nil {
			track = e.current.Track.ID
		}
		previous := e.listeners
		if err != nil || !connected {
			e.listeners = nil
		} else {
			if peak < e.listenerPeak {
				peak = e.listenerPeak
			}
			if count > peak {
				peak = count
			}
			e.listeners, e.listenerPeak = &count, peak
		}
		changed := (previous == nil) != (e.listeners == nil) || previous != nil && e.listeners != nil && *previous != *e.listeners
		e.mu.Unlock()
		if changed {
			e.notify()
		}
		if !connected {
			if !sleep(e.ctx, time.Second) {
				return
			}
			continue
		}
		if err != nil {
			if !sleep(e.ctx, listenerPoll) {
				return
			}
			continue
		}
		now := time.Now()
		if count != last || now.Sub(lastSample) >= sampleInterval {
			if err := e.database.AddListenerSample(db.ListenerSample{At: now.Unix(), Listeners: count, TrackID: track}); err == nil {
				last, lastSample = count, now
			}
		}
		if now.Sub(lastPrune) > 24*time.Hour {
			lastPrune = now
			_ = e.database.PruneListenerSamples(now.Add(-listenerKeep))
		}
		if !sleep(e.ctx, listenerPoll) {
			return
		}
	}
}
