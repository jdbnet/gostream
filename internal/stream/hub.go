package stream

import "sync"

const subBuffer = 64

// Hub fans MP3 frames out to HTTP listeners and an optional Icecast source.
type Hub struct {
	mu         sync.Mutex
	subs       map[*Subscription]struct{}
	burst      [][]byte
	burstSize  int
	burstLimit int
	title      string
	counted    int
	peak       int
	closed     bool
}

// Subscription is one consumer of the live stream.
type Subscription struct {
	hub     *Hub
	ch      chan []byte
	counted bool
	closed  bool
}

func newHub(burstLimit int) *Hub {
	if burstLimit < 1 {
		burstLimit = 1
	}
	return &Hub{subs: map[*Subscription]struct{}{}, burstLimit: burstLimit}
}

func burstBytes(seconds, bitrate int) int {
	if seconds < 1 {
		seconds = 1
	}
	if bitrate <= 0 {
		bitrate = 192
	}
	return seconds * bitrate * 1000 / 8
}

// Write sends one MP3 frame to every subscriber and keeps it for the burst buffer.
func (h *Hub) Write(frame []byte) {
	if len(frame) == 0 {
		return
	}
	copied := append([]byte(nil), frame...)
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.burst = append(h.burst, copied)
	h.burstSize += len(copied)
	for h.burstSize > h.burstLimit && len(h.burst) > 1 {
		h.burstSize -= len(h.burst[0])
		h.burst = h.burst[1:]
	}
	for sub := range h.subs {
		select {
		case sub.ch <- copied:
		default:
			h.dropLocked(sub)
		}
	}
}

// Subscribe joins the live stream. counted listeners appear in the audience figures.
// burst asks for the recent frames so a new listener starts quickly.
func (h *Hub) Subscribe(counted, burst bool) ([][]byte, *Subscription) {
	h.mu.Lock()
	defer h.mu.Unlock()
	sub := &Subscription{hub: h, ch: make(chan []byte, subBuffer), counted: counted}
	if h.closed {
		close(sub.ch)
		sub.closed = true
		return nil, sub
	}
	h.subs[sub] = struct{}{}
	if counted {
		h.counted++
		if h.counted > h.peak {
			h.peak = h.counted
		}
	}
	var recent [][]byte
	if burst {
		recent = append([][]byte(nil), h.burst...)
	}
	return recent, sub
}

func (h *Hub) SetTitle(title string) {
	h.mu.Lock()
	h.title = title
	h.mu.Unlock()
}

func (h *Hub) Title() string {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.title
}

func (h *Hub) Listeners() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.counted
}

func (h *Hub) Peak() int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.peak
}

func (h *Hub) Close() {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closed {
		return
	}
	h.closed = true
	for sub := range h.subs {
		h.dropLocked(sub)
	}
}

func (h *Hub) dropLocked(sub *Subscription) {
	if sub.closed {
		return
	}
	sub.closed = true
	delete(h.subs, sub)
	if sub.counted && h.counted > 0 {
		h.counted--
	}
	close(sub.ch)
}

// Frames is the live MP3 frames for this subscriber. The channel closes when the subscriber is dropped.
func (s *Subscription) Frames() <-chan []byte {
	return s.ch
}

func (s *Subscription) Close() {
	s.hub.mu.Lock()
	s.hub.dropLocked(s)
	s.hub.mu.Unlock()
}
