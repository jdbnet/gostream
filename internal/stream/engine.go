// Package stream feeds MP3 frames to the built-in mount, optionally Icecast, and decides what plays next.
package stream

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"math/rand"
	"net"
	"net/http"
	"net/url"
	"slices"
	"sync"
	"time"

	"gostream/internal/config"
	"gostream/internal/db"
	"gostream/internal/storage"
)

// Where a queue item came from.
const (
	SourceAuto     = "auto"     // picked from the playlist on air
	SourceRequest  = "request"  // queued by a signed-in user
	SourceListener = "listener" // requested from the public page
	SourceJingle   = "jingle"   // inserted by the jingle interval
	SourceIdent    = "ident"    // top of the hour
)

// Why a playlist is on air.
const (
	ReasonPinned    = "pinned"
	ReasonTimetable = "timetable"
	ReasonFallback  = "fallback"
	ReasonNone      = "none"
)

const (
	upcomingTracks = 8
	maxManual      = 200
)

var (
	ErrQueueFull  = errors.New("the queue is full")
	ErrNotInQueue = errors.New("that item is no longer in the queue")
	errSkipped    = errors.New("skipped")
)

type Item struct {
	UID    int64      `json:"uid"`
	Kind   string     `json:"kind"` // "track" or "jingle"
	Source string     `json:"source"`
	Track  *db.Track  `json:"track,omitempty"`
	Jingle *db.Jingle `json:"jingle,omitempty"`

	pinned   bool // moved by hand: survives a change of playlist
	position int  // place in an in-order playlist
}

func (i Item) key() string {
	if i.Jingle != nil {
		return i.Jingle.S3Key
	}
	return i.Track.S3Key
}

func (i Item) manual() bool {
	return i.pinned || i.Source == SourceRequest || i.Source == SourceListener
}

type Playing struct {
	Item
	StartedAt       time.Time `json:"started_at"`
	DurationSeconds int       `json:"duration_seconds"`
}

type OnAir struct {
	PlaylistID   int    `json:"playlist_id"`
	PlaylistName string `json:"playlist_name"`
	Reason       string `json:"reason"`
}

type NextChange struct {
	At           time.Time `json:"at"`
	PlaylistID   int       `json:"playlist_id"`
	PlaylistName string    `json:"playlist_name"`
	Reason       string    `json:"reason"`
}

type Status struct {
	IsConnected    bool        `json:"is_connected"`
	IsReconnecting bool        `json:"is_reconnecting"`
	Current        *Playing    `json:"current"`
	Queue          []Item      `json:"queue"`
	OnAir          OnAir       `json:"on_air"`
	Next           *NextChange `json:"next_change"`
	Listeners      *int        `json:"listeners"` // nil until the engine is on air
	ListenerPeak   int         `json:"listener_peak"`
	ListenURL      string      `json:"listen_url"`
	ServerTime     time.Time   `json:"server_time"`
}

// programme is everything about the playlist on air that changes what gets picked.
type programme struct {
	air            OnAir
	playlist       db.Playlist
	fallback       *db.Playlist
	jingleInterval int
	jingleGroup    int
	signature      string
}

type Engine struct {
	cfg      *config.Config
	database *db.DB
	storage  storage.Backend
	notify   func()
	hub      *Hub

	ctx    context.Context
	cancel context.CancelFunc
	wg     sync.WaitGroup
	skip   chan struct{}
	wake   chan struct{}

	mu           sync.Mutex
	prog         programme
	queue        []Item
	removed      []int // track ids taken out of the queue by hand, not to be picked straight back
	jingles      []db.Jingle
	identGroups  map[int]bool
	current      *Playing
	lastUID      int64
	lastPosition int
	sinceJingle  int
	identHour    time.Time
	connected    bool
	reconnecting bool
	listeners    *int
	listenerPeak int
}

func NewEngine(cfg *config.Config, database *db.DB, store storage.Backend, notify func()) *Engine {
	if notify == nil {
		notify = func() {}
	}
	ctx, cancel := context.WithCancel(context.Background())
	return &Engine{
		cfg: cfg, database: database, storage: store, notify: notify,
		hub: newHub(burstBytes(cfg.Stream.BufferSeconds, cfg.Icecast.Bitrate)),
		ctx: ctx, cancel: cancel,
		skip:         make(chan struct{}, 1),
		wake:         make(chan struct{}, 1),
		lastPosition: -1,
		identHour:    time.Now().Truncate(time.Hour),
	}
}

func (e *Engine) Start() {
	e.Refresh()
	for _, loop := range []func(){e.run, e.scheduleLoop, e.listenerLoop, e.icecastLoop} {
		e.wg.Add(1)
		go func() {
			defer e.wg.Done()
			loop()
		}()
	}
}

// Stop ends every engine goroutine and waits for them.
func (e *Engine) Stop() {
	e.cancel()
	e.hub.Close()
	e.wg.Wait()
}

// SubscribeStream joins the built-in mount, including the recent burst of frames.
func (e *Engine) SubscribeStream() ([][]byte, *Subscription) {
	return e.hub.Subscribe(true, true)
}

// StreamTitle is the ICY now-playing string.
func (e *Engine) StreamTitle() string {
	return e.hub.Title()
}

func (e *Engine) Skip() {
	signalOnce(e.skip)
}

func signalOnce(ch chan struct{}) {
	select {
	case ch <- struct{}{}:
	default:
	}
}

func (e *Engine) scheduleLoop() {
	// Wake just after each minute so scheduled blocks start on time.
	for {
		wait := time.Until(time.Now().Truncate(time.Minute).Add(time.Minute + 200*time.Millisecond))
		if !sleep(e.ctx, wait) {
			return
		}
		e.Refresh()
	}
}

func sleep(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// Refresh re-reads the schedule, playlists and jingles, and rebuilds the automatic part of the queue if they changed.
func (e *Engine) Refresh() {
	if e.database == nil {
		return
	}
	e.mu.Lock()
	changed := e.refreshLocked(time.Now(), false)
	e.mu.Unlock()
	if changed {
		e.notify()
	}
}

// Flush rebuilds the automatic queue even when the playlist's settings look unchanged, for edits to its tracks.
func (e *Engine) Flush(playlistID int) {
	if e.database == nil {
		return
	}
	e.mu.Lock()
	match := e.prog.air.PlaylistID == playlistID
	if match {
		e.refreshLocked(time.Now(), true)
	}
	e.mu.Unlock()
	if match {
		e.notify()
	}
}

func (e *Engine) refreshLocked(now time.Time, force bool) bool {
	next := e.resolve(now)
	jingles, err := e.database.GetJingles()
	if err == nil {
		e.jingles = jingles
	}
	e.identGroups = map[int]bool{}
	if groups, err := e.database.JingleGroups(); err == nil {
		for _, g := range groups {
			if g.TopOfHour {
				e.identGroups[g.ID] = true
			}
		}
	}
	changed := force || next.signature != e.prog.signature
	if changed {
		if next.air.PlaylistID != e.prog.air.PlaylistID {
			e.lastPosition = -1
		} else if e.current != nil {
			e.lastPosition = e.current.position
		}
		e.queue = slices.DeleteFunc(e.queue, func(i Item) bool { return !i.manual() })
		e.removed = nil
		e.prog = next
	}
	before := len(e.queue)
	e.fillLocked()
	return changed || len(e.queue) != before
}

// resolve works out what should be on air at a moment: a pinned playlist, then the timetable, then the fallback.
func (e *Engine) resolve(now time.Time) programme {
	p := programme{air: OnAir{Reason: ReasonNone}, jingleInterval: e.cfg.Stream.JingleInterval}
	p.fallback, _ = e.database.FallbackPlaylist()

	var chosen *db.Playlist
	var block *db.TimetableEntry
	if pinned, err := e.database.GetActivePlaylist(); err == nil {
		chosen, p.air.Reason = pinned, ReasonPinned
	} else {
		entries, _ := e.database.GetTimetable()
		if block = blockAt(entries, now); block != nil {
			if pl, err := e.database.GetPlaylist(block.PlaylistID); err == nil {
				chosen, p.air.Reason = pl, ReasonTimetable
			}
		}
	}
	if chosen == nil && p.fallback != nil {
		chosen, p.air.Reason = p.fallback, ReasonFallback
	}
	if chosen != nil {
		p.playlist = *chosen
		p.air.PlaylistID, p.air.PlaylistName = chosen.ID, chosen.Name
		if chosen.JingleInterval >= 0 {
			p.jingleInterval = chosen.JingleInterval
		}
		p.jingleGroup = chosen.JingleGroupID
	}
	if block != nil && p.air.Reason == ReasonTimetable {
		if block.JingleInterval >= 0 {
			p.jingleInterval = block.JingleInterval
		}
		if block.JingleGroupID > 0 {
			p.jingleGroup = block.JingleGroupID
		}
	}
	fallbackID := 0
	if p.fallback != nil {
		fallbackID = p.fallback.ID
	}
	p.signature = fmt.Sprintf("%s|%d|%s|%s|%s|%d|%d|%d|%d|%d", p.air.Reason, p.air.PlaylistID, p.playlist.Kind, p.playlist.Rules,
		p.playlist.PlaybackMode, p.playlist.ArtistSeparation, p.playlist.TrackRepeatHours, p.jingleInterval, p.jingleGroup, fallbackID)
	return p
}

func blockAt(entries []db.TimetableEntry, now time.Time) *db.TimetableEntry {
	day, minute := int(now.Weekday()), now.Hour()*60+now.Minute()
	for i := range entries {
		if entries[i].DayOfWeek == day && minute >= entries[i].StartMinute && minute < entries[i].EndMinute {
			return &entries[i]
		}
	}
	return nil
}

// nextChange finds the next time the timetable puts something different on air.
func nextChange(entries []db.TimetableEntry, now time.Time) (time.Time, int, bool) {
	current := 0
	if b := blockAt(entries, now); b != nil {
		current = b.PlaylistID
	}
	midnight := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, now.Location())
	for offset := 0; offset <= 7; offset++ {
		day := midnight.AddDate(0, 0, offset)
		marks := []int{}
		for _, entry := range entries {
			if entry.DayOfWeek == int(day.Weekday()) {
				marks = append(marks, entry.StartMinute, entry.EndMinute)
			}
		}
		slices.Sort(marks)
		for _, m := range marks {
			at := time.Date(day.Year(), day.Month(), day.Day(), 0, m, 0, 0, day.Location())
			if !at.After(now) {
				continue
			}
			id := 0
			if b := blockAt(entries, at); b != nil {
				id = b.PlaylistID
			}
			if id != current {
				return at, id, true
			}
		}
	}
	return time.Time{}, 0, false
}

// pickTrack takes the next track from one playlist, respecting its rotation rules.
func (e *Engine) pickTrack(p db.Playlist) (*db.Track, int) {
	rules, _ := db.ParseSmartRules(p.Rules)
	mode := p.PlaybackMode
	if mode == "" {
		mode = "shuffle"
	}
	query := db.PickQuery{
		PlaylistID:      p.ID,
		Kind:            p.Kind,
		Mode:            mode,
		Rules:           rules,
		AfterPosition:   e.lastPosition,
		ExcludeTrackIDs: append(e.queuedTrackIDs(), e.removed...),
	}
	switch mode {
	case "weighted":
		separation, hours := p.ArtistSeparation, p.TrackRepeatHours
		if separation <= 0 {
			separation = 5
		}
		if hours <= 0 {
			hours = 4
		}
		query.ExcludeArtists = e.recentArtists(separation)
		since := time.Now().Add(-time.Duration(hours) * time.Hour)
		query.RepeatSince = &since
	case "shuffle":
		query.ExcludeArtists = e.recentArtists(1)
	}
	track, pos, err := e.database.PickTrack(query)
	if err == nil && track == nil && len(query.ExcludeTrackIDs) > 0 {
		// A short playlist has everything queued already: allow repeats.
		query.ExcludeTrackIDs = nil
		track, pos, err = e.database.PickTrack(query)
	}
	if err != nil {
		log.Printf("Could not pick a track: %v", err)
		return nil, 0
	}
	return track, pos
}

func (e *Engine) queuedTrackIDs() []int {
	ids := []int{}
	if e.current != nil && e.current.Track != nil {
		ids = append(ids, e.current.Track.ID)
	}
	for _, item := range e.queue {
		if item.Track != nil {
			ids = append(ids, item.Track.ID)
		}
	}
	return ids
}

func (e *Engine) recentArtists(n int) []string {
	artists := []string{}
	for i := len(e.queue) - 1; i >= 0 && len(artists) < n; i-- {
		if t := e.queue[i].Track; t != nil && t.Artist != "" {
			artists = append(artists, t.Artist)
		}
	}
	if len(artists) < n && e.current != nil && e.current.Track != nil && e.current.Track.Artist != "" {
		artists = append(artists, e.current.Track.Artist)
	}
	return artists
}

func (e *Engine) newItem(source string, track *db.Track, jingle *db.Jingle) Item {
	e.lastUID++
	kind := "track"
	if jingle != nil {
		kind = "jingle"
	}
	return Item{UID: e.lastUID, Kind: kind, Source: source, Track: track, Jingle: jingle}
}

// rotationJingle picks a jingle from the programme's group. Top-of-hour groups only play on the hour.
func (e *Engine) rotationJingle() *db.Jingle {
	pool := []db.Jingle{}
	for _, j := range e.jingles {
		if e.prog.jingleGroup > 0 {
			if j.GroupID == e.prog.jingleGroup {
				pool = append(pool, j)
			}
		} else if !e.identGroups[j.GroupID] {
			pool = append(pool, j)
		}
	}
	if len(pool) == 0 {
		return nil
	}
	j := pool[rand.Intn(len(pool))]
	return &j
}

// fillLocked tops the queue up from the playlist on air, slotting jingles in at the interval.
func (e *Engine) fillLocked() {
	if e.prog.air.PlaylistID <= 0 {
		return
	}
	tracks, since := 0, e.sinceJingle
	for _, item := range e.queue {
		if item.Track != nil {
			tracks++
			since++
		} else {
			since = 0
		}
	}
	for tracks < upcomingTracks {
		track, pos := e.pickTrack(e.prog.playlist)
		if track == nil && e.prog.fallback != nil && e.prog.fallback.ID != e.prog.playlist.ID {
			// The playlist on air has nothing to give: cover it with the fallback rather than go silent.
			track, pos = e.pickTrack(*e.prog.fallback)
			if track != nil {
				e.prog.air = OnAir{PlaylistID: e.prog.fallback.ID, PlaylistName: e.prog.fallback.Name, Reason: ReasonFallback}
			}
		}
		if track == nil {
			return
		}
		if e.prog.jingleInterval > 0 && since >= e.prog.jingleInterval {
			if j := e.rotationJingle(); j != nil {
				e.queue = append(e.queue, e.newItem(SourceJingle, nil, j))
				since = 0
			}
		}
		item := e.newItem(SourceAuto, track, nil)
		item.position = pos
		e.queue = append(e.queue, item)
		if e.prog.playlist.PlaybackMode == "order" {
			e.lastPosition = pos
		}
		tracks++
		since++
	}
}

// --- Queue editing -----------------------------------------------------------

// manualEnd is where the next hand-queued item goes: after those already waiting, before the automatic ones.
func (e *Engine) manualEnd() int {
	end := 0
	for i, item := range e.queue {
		if item.manual() {
			end = i + 1
		}
	}
	return end
}

func (e *Engine) enqueue(source string, track *db.Track, jingle *db.Jingle) (Item, error) {
	e.mu.Lock()
	manual := 0
	for _, item := range e.queue {
		if item.manual() {
			manual++
		}
	}
	if manual >= maxManual {
		e.mu.Unlock()
		return Item{}, ErrQueueFull
	}
	item := e.newItem(source, track, jingle)
	e.queue = slices.Insert(e.queue, e.manualEnd(), item)
	e.mu.Unlock()
	signalOnce(e.wake)
	e.notify()
	return item, nil
}

func (e *Engine) QueueTrack(track db.Track, source string) (Item, error) {
	return e.enqueue(source, &track, nil)
}

func (e *Engine) QueueJingle(jingle db.Jingle) (Item, error) {
	return e.enqueue(SourceRequest, nil, &jingle)
}

// ListenerRequests counts listener requests still waiting.
func (e *Engine) ListenerRequests() int {
	e.mu.Lock()
	defer e.mu.Unlock()
	n := 0
	for _, item := range e.queue {
		if item.Source == SourceListener {
			n++
		}
	}
	return n
}

func (e *Engine) indexOf(uid int64) int {
	return slices.IndexFunc(e.queue, func(i Item) bool { return i.UID == uid })
}

func (e *Engine) Remove(uid int64) error {
	e.mu.Lock()
	at := e.indexOf(uid)
	if at < 0 {
		e.mu.Unlock()
		return ErrNotInQueue
	}
	if t := e.queue[at].Track; t != nil {
		e.removed = append(e.removed, t.ID)
		if len(e.removed) > 100 {
			e.removed = e.removed[1:]
		}
	}
	e.queue = slices.Delete(e.queue, at, at+1)
	e.fillLocked()
	e.mu.Unlock()
	e.notify()
	return nil
}

func (e *Engine) moveLocked(uid int64, to int) error {
	at := e.indexOf(uid)
	if at < 0 {
		return ErrNotInQueue
	}
	item := e.queue[at]
	e.queue = slices.Delete(e.queue, at, at+1)
	to = max(0, min(to, len(e.queue)))
	item.pinned = true
	e.queue = slices.Insert(e.queue, to, item)
	// Anything ahead of a hand-placed item has to stay ahead of it.
	for i := range to {
		e.queue[i].pinned = true
	}
	return nil
}

func (e *Engine) Move(uid int64, to int) error {
	e.mu.Lock()
	err := e.moveLocked(uid, to)
	e.mu.Unlock()
	if err == nil {
		e.notify()
	}
	return err
}

func (e *Engine) PlayNow(uid int64) error {
	e.mu.Lock()
	err := e.moveLocked(uid, 0)
	e.mu.Unlock()
	if err == nil {
		e.Skip()
	}
	return err
}

// ForgetTracks drops deleted tracks from the queue.
func (e *Engine) ForgetTracks(ids []int) {
	if len(ids) == 0 {
		return
	}
	e.mu.Lock()
	e.queue = slices.DeleteFunc(e.queue, func(i Item) bool { return i.Track != nil && slices.Contains(ids, i.Track.ID) })
	e.mu.Unlock()
	e.notify()
}

// UpdateTrack keeps queued copies in step with edited tags.
func (e *Engine) UpdateTrack(t db.Track) {
	e.mu.Lock()
	for i := range e.queue {
		if e.queue[i].Track != nil && e.queue[i].Track.ID == t.ID {
			copied := t
			e.queue[i].Track = &copied
		}
	}
	if e.current != nil && e.current.Track != nil && e.current.Track.ID == t.ID {
		copied := t
		e.current.Track = &copied
	}
	e.mu.Unlock()
	e.notify()
}

// ReloadTracks re-reads queued tracks from the database, after a scan has rewritten their details.
func (e *Engine) ReloadTracks() {
	if e.database == nil {
		return
	}
	e.mu.Lock()
	var ids []int
	for _, item := range e.queue {
		if item.Track != nil {
			ids = append(ids, item.Track.ID)
		}
	}
	e.mu.Unlock()
	for _, id := range ids {
		if t, err := e.database.GetTrack(id); err == nil {
			e.UpdateTrack(*t)
		}
	}
}

// ForgetJingle drops a deleted jingle.
func (e *Engine) ForgetJingle(id int) {
	e.mu.Lock()
	gone := func(j *db.Jingle) bool { return j != nil && j.ID == id }
	e.queue = slices.DeleteFunc(e.queue, func(i Item) bool { return gone(i.Jingle) })
	e.jingles = slices.DeleteFunc(e.jingles, func(j db.Jingle) bool { return j.ID == id })
	e.mu.Unlock()
	e.notify()
}

// --- Status ------------------------------------------------------------------

func (e *Engine) Status() Status {
	now := time.Now()
	s := Status{Queue: []Item{}, OnAir: OnAir{Reason: ReasonNone}, ServerTime: now, ListenURL: e.cfg.EffectiveListenURL()}
	if e.database == nil {
		return s
	}
	e.mu.Lock()
	s.IsConnected, s.IsReconnecting = e.connected, e.reconnecting
	s.OnAir = e.prog.air
	s.Queue = append(s.Queue, e.queue...)
	if e.current != nil {
		current := *e.current
		s.Current = &current
	}
	s.Listeners, s.ListenerPeak = e.listeners, e.listenerPeak
	e.mu.Unlock()

	if s.OnAir.Reason == ReasonPinned {
		return s
	}
	if entries, err := e.database.GetTimetable(); err == nil {
		if at, id, ok := nextChange(entries, now); ok {
			change := &NextChange{At: at, PlaylistID: id, Reason: ReasonTimetable}
			if id == 0 {
				change.Reason = ReasonNone
				if fb, _ := e.database.FallbackPlaylist(); fb != nil {
					change.PlaylistID, change.Reason = fb.ID, ReasonFallback
				}
			}
			if pl, err := e.database.GetPlaylist(change.PlaylistID); err == nil {
				change.PlaylistName = pl.Name
			}
			s.Next = change
		}
	}
	return s
}

// --- Streaming ---------------------------------------------------------------

// next takes the item to play, or nil when there is nothing.
func (e *Engine) next() *Item {
	e.mu.Lock()
	defer e.mu.Unlock()

	if hour := time.Now().Truncate(time.Hour); hour.After(e.identHour) {
		e.identHour = hour
		pool := []db.Jingle{}
		for _, j := range e.jingles {
			if e.identGroups[j.GroupID] {
				pool = append(pool, j)
			}
		}
		if len(pool) > 0 {
			j := pool[rand.Intn(len(pool))]
			item := e.newItem(SourceIdent, nil, &j)
			return &item
		}
	}
	if len(e.queue) == 0 {
		e.fillLocked()
	}
	if len(e.queue) == 0 {
		return nil
	}
	item := e.queue[0]
	e.queue = slices.Delete(e.queue, 0, 1)
	if item.Track != nil {
		e.sinceJingle++
	} else {
		e.sinceJingle = 0
	}
	return &item
}

func (e *Engine) setConnection(connected, reconnecting bool) {
	e.mu.Lock()
	e.connected, e.reconnecting = connected, reconnecting
	if !connected {
		e.current = nil
	}
	e.mu.Unlock()
	e.notify()
}

func (e *Engine) run() {
	e.setConnection(true, false)
	e.feed()
	e.setConnection(false, false)
}

func (e *Engine) icecastLoop() {
	if !e.cfg.Icecast.Enabled {
		return
	}
	delay := func() time.Duration { return time.Duration(max(1, e.cfg.Stream.ReconnectDelaySeconds)) * time.Second }
	for e.ctx.Err() == nil {
		conn, err := connectIcecastSource(e.ctx, e.cfg)
		if err != nil {
			log.Printf("Failed to connect to Icecast: %v", err)
			sleep(e.ctx, delay())
			continue
		}
		log.Printf("Connected to Icecast")
		err = e.relayIcecast(conn)
		conn.Close()
		if e.ctx.Err() != nil {
			break
		}
		log.Printf("Icecast connection dropped: %v", err)
		sleep(e.ctx, delay())
	}
}

func (e *Engine) relayIcecast(conn net.Conn) error {
	ctx, cancel := context.WithCancelCause(e.ctx)
	defer cancel(nil)
	go func() {
		buf := make([]byte, 1)
		_, err := conn.Read(buf)
		if err == nil {
			err = errors.New("icecast closed the connection")
		}
		cancel(err)
	}()

	_, sub := e.hub.Subscribe(false, false)
	defer sub.Close()
	for {
		select {
		case <-ctx.Done():
			return context.Cause(ctx)
		case frame, ok := <-sub.Frames():
			if !ok {
				return errors.New("stream closed")
			}
			_ = conn.SetWriteDeadline(time.Now().Add(30 * time.Second))
			if _, err := conn.Write(frame); err != nil {
				return err
			}
		}
	}
}

// pacer holds the send rate to the audio's own clock, a few seconds ahead of the listener.
type pacer struct {
	start time.Time
	sent  time.Duration
	lead  time.Duration
}

// wait returns how long to pause after sending a frame of the given length.
func (p *pacer) wait(frame time.Duration, now time.Time) time.Duration {
	if p.start.IsZero() {
		p.start = now
	}
	p.sent += frame
	elapsed := now.Sub(p.start)
	// Fallen well behind (a slow source, or nothing to play): restart the clock rather than burst.
	if elapsed > p.sent+time.Second {
		p.start, p.sent = now, frame
		return 0
	}
	return max(0, p.sent-elapsed-p.lead)
}

// feed plays items into the hub until the engine stops.
func (e *Engine) feed() {
	clock := &pacer{lead: time.Duration(max(1, e.cfg.Stream.BufferSeconds)) * time.Second}
	for e.ctx.Err() == nil {
		// A skip pressed while nothing was playing must not cut the next item.
		select {
		case <-e.skip:
		default:
		}
		item := e.next()
		if item == nil {
			e.mu.Lock()
			e.current = nil
			e.mu.Unlock()
			select {
			case <-e.ctx.Done():
			case <-e.wake:
			case <-time.After(time.Second):
			}
			continue
		}
		if e.storage == nil {
			sleep(e.ctx, time.Second)
			continue
		}
		source, err := e.storage.GetStream(item.key())
		if err != nil {
			log.Printf("Could not open %s: %v", item.key(), err)
			sleep(e.ctx, time.Second)
			continue
		}
		err = e.play(e.ctx, clock, *item, source)
		source.Close()
		if err != nil && !errors.Is(err, errSkipped) && e.ctx.Err() == nil {
			log.Printf("Playback stopped: %v", err)
		}
	}
}

// play sends one item's frames. A bad file just ends early.
func (e *Engine) play(ctx context.Context, clock *pacer, item Item, source io.Reader) error {
	e.started(item)
	reader := bufio.NewReader(source)
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-e.skip:
			return errSkipped
		default:
		}
		header, frame, err := FindNextFrame(reader)
		if err != nil {
			if !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
				log.Printf("Frame error: %v", err)
			}
			return nil
		}
		e.hub.Write(frame)
		if pause := clock.wait(header.Duration(), time.Now()); pause > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-e.skip:
				return errSkipped
			case <-time.After(pause):
			}
		}
	}
}

func (e *Engine) started(item Item) {
	playing := &Playing{Item: item, StartedAt: time.Now()}
	artist, title, id := "", "", 0
	if item.Jingle != nil {
		title, id, playing.DurationSeconds = item.Jingle.Name, item.Jingle.ID, item.Jingle.DurationSeconds
		log.Printf("Playing jingle: %s", title)
	} else {
		t := item.Track
		artist, title, id, playing.DurationSeconds = t.Artist, t.Title, t.ID, t.DurationSeconds
		log.Printf("Playing %s track: %s - %s", item.Source, artist, title)
		if err := e.database.IncrementPlayCount(id); err != nil {
			log.Printf("Could not count play: %v", err)
		}
	}
	if err := e.database.RecordPlayFrom(id, item.Jingle != nil, item.Source); err != nil {
		log.Printf("Could not record play: %v", err)
	}
	display := title
	if artist != "" {
		display = artist + " - " + title
	}
	e.hub.SetTitle(display)
	e.mu.Lock()
	e.current = playing
	e.fillLocked()
	e.mu.Unlock()
	if e.cfg.Icecast.Enabled {
		go e.updateIcecastMetadata(display)
	}
	e.notify()
}

func (e *Engine) updateIcecastMetadata(display string) {
	resp, err := e.icecastAdmin("/admin/metadata?mode=updinfo&mount=" + url.QueryEscape(e.cfg.Icecast.Mount) + "&song=" + url.QueryEscape(display))
	if err != nil {
		if e.ctx.Err() == nil {
			log.Printf("Failed to update icecast metadata: %v", err)
		}
		return
	}
	resp.Body.Close()
}

var adminClient = &http.Client{Timeout: 10 * time.Second}

func (e *Engine) icecastAdmin(path string) (*http.Response, error) {
	protocol := e.cfg.Icecast.Protocol
	if protocol == "" {
		protocol = "http"
	}
	req, err := http.NewRequestWithContext(e.ctx, http.MethodGet, fmt.Sprintf("%s://%s:%d%s", protocol, e.cfg.Icecast.Host, e.cfg.Icecast.Port, path), nil)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth("admin", e.cfg.Icecast.AdminPassword)
	return adminClient.Do(req)
}
