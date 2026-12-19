package stream

import (
	"bytes"
	"testing"
	"time"
)

func TestHubFansOutAndBursts(t *testing.T) {
	h := newHub(8)
	h.Write([]byte("abcd"))
	h.Write([]byte("efgh"))
	recent, sub := h.Subscribe(true, true)
	defer sub.Close()
	if got := string(bytes.Join(recent, nil)); got != "abcdefgh" {
		t.Fatalf("burst %q", got)
	}
	if h.Listeners() != 1 {
		t.Fatalf("listeners %d", h.Listeners())
	}
	h.Write([]byte("ijkl"))
	select {
	case frame := <-sub.Frames():
		if string(frame) != "ijkl" {
			t.Fatalf("live %q", frame)
		}
	case <-time.After(time.Second):
		t.Fatal("no live frame")
	}
}

func TestHubDropsSlowListeners(t *testing.T) {
	h := newHub(1024)
	_, slow := h.Subscribe(true, false)
	defer slow.Close()
	for i := 0; i < subBuffer+2; i++ {
		h.Write([]byte{byte(i)})
	}
	deadline := time.After(time.Second)
	for {
		select {
		case _, ok := <-slow.Frames():
			if !ok {
				if h.Listeners() != 0 {
					t.Fatalf("dropped listener still counted: %d", h.Listeners())
				}
				return
			}
		case <-deadline:
			t.Fatal("slow listener was not dropped")
		}
	}
}

func TestHubCloseEndsSubscribers(t *testing.T) {
	h := newHub(16)
	_, sub := h.Subscribe(true, false)
	h.Close()
	select {
	case _, ok := <-sub.Frames():
		if ok {
			t.Fatal("expected closed channel")
		}
	case <-time.After(time.Second):
		t.Fatal("subscriber stayed open")
	}
}
