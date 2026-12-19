package stream

import (
	"fmt"
	"net"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gostream/internal/config"
	"gostream/internal/db"
)

func testEngine(t *testing.T) (*Engine, *db.DB, *config.Config) {
	t.Helper()
	cfg := config.DefaultConfig()
	cfg.Database.Path = filepath.Join(t.TempDir(), "gostream.db")
	database, err := db.Connect(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { database.Close() })
	return NewEngine(cfg, database, nil, nil), database, cfg
}

func playlist(t *testing.T, database *db.DB, name string, tracks int) *db.Playlist {
	t.Helper()
	p, err := database.CreatePlaylist(name)
	if err != nil {
		t.Fatal(err)
	}
	for i := range tracks {
		track := &db.Track{Title: fmt.Sprintf("%s %d", name, i), Artist: fmt.Sprintf("Artist %d", i), S3Key: fmt.Sprintf("tracks/%s%d.mp3", name, i)}
		if err := database.InsertTrack(track); err != nil {
			t.Fatal(err)
		}
		if err := database.AddTrackToPlaylist(p.ID, track.ID, i); err != nil {
			t.Fatal(err)
		}
	}
	return p
}

func titles(items []Item) string {
	out := []string{}
	for _, i := range items {
		if i.Jingle != nil {
			out = append(out, "J:"+i.Jingle.Name)
		} else {
			out = append(out, i.Track.Title)
		}
	}
	return strings.Join(out, ",")
}

func TestJinglesGoInAtTheInterval(t *testing.T) {
	e, database, cfg := testEngine(t)
	cfg.Stream.JingleInterval = 3
	p := playlist(t, database, "main", 20)
	if err := database.InsertJingle(&db.Jingle{Name: "ident", S3Key: "jingles/a.mp3"}); err != nil {
		t.Fatal(err)
	}
	if err := database.SetActivePlaylist(p.ID); err != nil {
		t.Fatal(err)
	}
	e.Refresh()
	kinds := ""
	for _, i := range e.Status().Queue {
		kinds += i.Kind[:1]
	}
	if !strings.HasPrefix(kinds, "tttjtttj") {
		t.Fatalf("queue shape %q", kinds)
	}
}

func TestQueueEditingAndPlaylistChange(t *testing.T) {
	e, database, cfg := testEngine(t)
	cfg.Stream.JingleInterval = 0
	first := playlist(t, database, "first", 10)
	second := playlist(t, database, "second", 10)
	if err := database.SetActivePlaylist(first.ID); err != nil {
		t.Fatal(err)
	}
	e.Refresh()
	requested := db.Track{ID: 999, Title: "requested"}
	item, err := e.QueueTrack(requested, SourceRequest)
	if err != nil {
		t.Fatal(err)
	}
	if e.Status().Queue[0].UID != item.UID {
		t.Fatalf("a request should be next: %s", titles(e.Status().Queue))
	}
	moved := e.Status().Queue[4]
	if err := e.Move(moved.UID, 1); err != nil {
		t.Fatal(err)
	}
	gone := e.Status().Queue[3]
	if err := e.Remove(gone.UID); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(titles(e.Status().Queue), gone.Track.Title+",") {
		t.Fatalf("removed track came straight back: %s", titles(e.Status().Queue))
	}
	if err := database.SetActivePlaylist(second.ID); err != nil {
		t.Fatal(err)
	}
	e.Refresh()
	queue := e.Status().Queue
	if queue[0].Track.Title != "requested" || queue[1].UID != moved.UID {
		t.Fatalf("hand-queued items should survive: %s", titles(queue))
	}
	if !strings.HasPrefix(queue[2].Track.Title, "second") {
		t.Fatalf("automatic items should follow the new playlist: %s", titles(queue))
	}
	if err := e.Remove(12345); err != ErrNotInQueue {
		t.Fatalf("remove unknown: %v", err)
	}
	e.ForgetTracks([]int{999})
	if strings.Contains(titles(e.Status().Queue), "requested") {
		t.Fatal("forgotten track still queued")
	}
}

func TestFallbackCoversGapsAndEmptyPlaylists(t *testing.T) {
	e, database, _ := testEngine(t)
	fallback := playlist(t, database, "safety", 3)
	if err := database.SetFallbackPlaylist(fallback.ID); err != nil {
		t.Fatal(err)
	}
	e.Refresh()
	if air := e.Status().OnAir; air.Reason != ReasonFallback || len(e.Status().Queue) == 0 {
		t.Fatalf("gap: %+v", air)
	}
	empty := playlist(t, database, "empty", 0)
	if err := database.SetActivePlaylist(empty.ID); err != nil {
		t.Fatal(err)
	}
	e.Refresh()
	if air := e.Status().OnAir; air.Reason != ReasonFallback || len(e.Status().Queue) == 0 {
		t.Fatalf("empty playlist: %+v", air)
	}
}

func TestNextChange(t *testing.T) {
	now := time.Date(2026, 12, 14, 9, 30, 0, 0, time.UTC) // a Monday
	entries := []db.TimetableEntry{
		{PlaylistID: 1, DayOfWeek: 1, StartMinute: 540, EndMinute: 600},
		{PlaylistID: 1, DayOfWeek: 1, StartMinute: 600, EndMinute: 660},
		{PlaylistID: 2, DayOfWeek: 1, StartMinute: 720, EndMinute: 780},
	}
	at, id, ok := nextChange(entries, now)
	if !ok || id != 0 || at.Hour() != 11 {
		t.Fatalf("got %v %d %v", at, id, ok)
	}
}

// A 128 kbps file must take as long to send as it takes to play, whatever bitrate is configured.
func TestPacingFollowsTheAudioClock(t *testing.T) {
	header, ok := parseHeader([]byte{0xFF, 0xFB, 0x90, 0x00}) // MPEG1 layer III, 128 kbps, 44.1 kHz
	if !ok {
		t.Fatal("header")
	}
	clock := &pacer{lead: 2 * time.Second}
	now := time.Unix(0, 0)
	frames := 0
	for now.Before(time.Unix(60, 0)) {
		now = now.Add(clock.wait(header.Duration(), now))
		frames++
	}
	audio := time.Duration(frames) * header.Duration()
	if audio < 61*time.Second || audio > 63*time.Second {
		t.Fatalf("sent %s of audio in 60s", audio)
	}
}

func TestStopEndsEveryLoop(t *testing.T) {
	e, _, cfg := testEngine(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := listener.Addr().(*net.TCPAddr).Port
	listener.Close() // nothing listens, so Icecast sits in its reconnect wait
	cfg.Icecast.Enabled = true
	cfg.Icecast.Host, cfg.Icecast.Port = "127.0.0.1", port
	cfg.Stream.ReconnectDelaySeconds = 60
	e.Start()
	time.Sleep(100 * time.Millisecond)
	done := make(chan struct{})
	go func() { e.Stop(); close(done) }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("Stop did not return")
	}
}

func TestEngineRunsWithoutIcecast(t *testing.T) {
	e, _, cfg := testEngine(t)
	cfg.Icecast.Enabled = false
	e.Start()
	defer e.Stop()
	deadline := time.Now().Add(time.Second)
	for time.Now().Before(deadline) {
		status := e.Status()
		if status.IsConnected && status.ListenURL == "/stream" {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("station should be on air without Icecast: %+v", e.Status())
}

func TestParseListeners(t *testing.T) {
	body := `<?xml version="1.0"?><icestats><source mount="/gostream"><listener_peak>7</listener_peak><listeners>3</listeners></source></icestats>`
	n, peak, err := parseListeners(strings.NewReader(body), "gostream")
	if err != nil || n != 3 || peak != 7 {
		t.Fatalf("%d %d %v", n, peak, err)
	}
}
