package api

import (
	"database/sql"
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gostream/internal/db"
	"gostream/internal/stream"
)

func serverError(c *gin.Context, err error) {
	c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
}

func intParam(c *gin.Context, name string) int {
	v, _ := strconv.Atoi(c.Param(name))
	return v
}

// --- Queue -------------------------------------------------------------------

func queueError(c *gin.Context, err error) {
	status := http.StatusConflict
	if errors.Is(err, stream.ErrNotInQueue) {
		status = http.StatusNotFound
	}
	c.JSON(status, gin.H{"error": err.Error()})
}

func (s *Server) handleQueueAdd(c *gin.Context) {
	var req struct {
		TrackID  int  `json:"track_id"`
		JingleID int  `json:"jingle_id"`
		PlayNow  bool `json:"play_now"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	engine := s.engine()
	var item stream.Item
	var err error
	switch {
	case req.TrackID > 0:
		track, lookup := s.db().GetTrack(req.TrackID)
		if lookup != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "track not found"})
			return
		}
		item, err = engine.QueueTrack(*track, stream.SourceRequest)
	case req.JingleID > 0:
		jingle, lookup := s.db().GetJingle(req.JingleID)
		if lookup != nil {
			c.JSON(http.StatusNotFound, gin.H{"error": "jingle not found"})
			return
		}
		item, err = engine.QueueJingle(*jingle)
	default:
		c.JSON(http.StatusBadRequest, gin.H{"error": "track_id or jingle_id required"})
		return
	}
	if err == nil && req.PlayNow {
		err = engine.PlayNow(item.UID)
	}
	if err != nil {
		queueError(c, err)
		return
	}
	c.JSON(http.StatusOK, item)
}

func queueUID(c *gin.Context) int64 {
	v, _ := strconv.ParseInt(c.Param("uid"), 10, 64)
	return v
}

func (s *Server) handleQueueMove(c *gin.Context) {
	var req struct {
		Index int `json:"index"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	if err := s.engine().Move(queueUID(c), req.Index); err != nil {
		queueError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleQueueRemove(c *gin.Context) {
	if err := s.engine().Remove(queueUID(c)); err != nil {
		queueError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

func (s *Server) handleQueuePlay(c *gin.Context) {
	if err := s.engine().PlayNow(queueUID(c)); err != nil {
		queueError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// --- Jingle groups -----------------------------------------------------------

func (s *Server) handleJingleGroups(c *gin.Context) {
	groups, err := s.db().JingleGroups()
	if err != nil {
		serverError(c, err)
		return
	}
	c.JSON(http.StatusOK, groups)
}

func (s *Server) handleSaveJingleGroup(c *gin.Context) {
	var group db.JingleGroup
	if err := c.BindJSON(&group); err != nil {
		return
	}
	group.ID = intParam(c, "id")
	if group.Name = strings.TrimSpace(group.Name); group.Name == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name is required"})
		return
	}
	if err := s.db().SaveJingleGroup(&group); err != nil {
		serverError(c, err)
		return
	}
	s.engine().Refresh()
	c.JSON(http.StatusOK, group)
}

func (s *Server) handleDeleteJingleGroup(c *gin.Context) {
	if err := s.db().DeleteJingleGroup(intParam(c, "id")); err != nil {
		serverError(c, err)
		return
	}
	s.engine().Refresh()
	c.JSON(http.StatusOK, gin.H{"status": "ok"})
}

// --- Smart playlist preview --------------------------------------------------

func (s *Server) handlePreviewRules(c *gin.Context) {
	var rules db.SmartRules
	if err := c.BindJSON(&rules); err != nil {
		return
	}
	if rules.Empty() {
		c.JSON(http.StatusOK, gin.H{"total": 0, "total_duration": 0, "tracks": []db.Track{}})
		return
	}
	encoded, err := json.Marshal(rules)
	if err != nil {
		serverError(c, err)
		return
	}
	draft := &db.Playlist{Kind: "smart", Rules: string(encoded)}
	total, duration, err := s.db().PlaylistTotals(draft)
	if err != nil {
		serverError(c, err)
		return
	}
	filter := rules.Filter("")
	filter.Sort, filter.Limit = "artist", 50
	tracks, _, err := s.db().QueryTracks(filter)
	if err != nil {
		serverError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"total": total, "total_duration": duration, "tracks": tracks})
}

// --- Timetable ---------------------------------------------------------------

func (s *Server) handleTimetableEntries(c *gin.Context) {
	entries, err := s.db().TimetableEntries(intParam(c, "id"))
	if err != nil {
		serverError(c, err)
		return
	}
	c.JSON(http.StatusOK, entries)
}

func (s *Server) handleSaveTimetableEntries(c *gin.Context) {
	var req struct {
		Entries []db.TimetableEntry `json:"entries"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	if len(req.Entries) > 2000 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "too many blocks"})
		return
	}
	playlists, err := s.db().GetPlaylists()
	if err != nil {
		serverError(c, err)
		return
	}
	for _, e := range req.Entries {
		known := slices.ContainsFunc(playlists, func(p db.Playlist) bool { return p.ID == e.PlaylistID })
		if !known || e.DayOfWeek < 0 || e.DayOfWeek > 6 || e.StartMinute < 0 || e.EndMinute > 1440 || e.StartMinute >= e.EndMinute {
			c.JSON(http.StatusBadRequest, gin.H{"error": "a block has an invalid playlist or time"})
			return
		}
	}
	id := intParam(c, "id")
	if err := s.db().ReplaceTimetableEntries(id, req.Entries); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			c.JSON(http.StatusNotFound, gin.H{"error": "timetable not found"})
			return
		}
		serverError(c, err)
		return
	}
	s.engine().Refresh()
	s.handleTimetableEntries(c)
}

// --- History, reports and listeners ------------------------------------------

func historyFilter(c *gin.Context) db.HistoryFilter {
	f := db.HistoryFilter{Query: c.Query("q"), Kind: c.Query("kind"), Limit: min(queryInt(c, "limit"), 500), Offset: queryInt(c, "offset")}
	f.From = parseFilterTime(c.Query("from"))
	f.To = parseFilterTime(c.Query("to"))
	return f
}

func (s *Server) handleGetHistory(c *gin.Context) {
	entries, total, err := s.db().History(historyFilter(c))
	if err != nil {
		serverError(c, err)
		return
	}
	c.JSON(http.StatusOK, gin.H{"entries": entries, "total": total})
}

// safeCell stops a spreadsheet running a tag as a formula.
func safeCell(v string) string {
	if v != "" && strings.ContainsRune("=+-@\t\r", rune(v[0])) {
		return "'" + v
	}
	return v
}

func (s *Server) handleHistoryCSV(c *gin.Context) {
	f := historyFilter(c)
	f.Limit, f.Offset = 100000, 0
	entries, _, err := s.db().History(f)
	if err != nil {
		serverError(c, err)
		return
	}
	c.Header("Content-Type", "text/csv; charset=utf-8")
	c.Header("Content-Disposition", `attachment; filename="gostream-history.csv"`)
	w := csv.NewWriter(c.Writer)
	_ = w.Write([]string{"played_at", "type", "title", "artist", "source"})
	for _, e := range entries {
		kind := "track"
		if e.WasJingle {
			kind = "jingle"
		}
		_ = w.Write([]string{e.PlayedAt.In(time.Local).Format(time.RFC3339), kind, safeCell(e.Title), safeCell(e.Artist), e.Source})
	}
	w.Flush()
}

type ranked struct {
	Title  string `json:"title"`
	Artist string `json:"artist"`
	Plays  int    `json:"plays"`
}

func top(counts map[ranked]int, n int) []ranked {
	out := make([]ranked, 0, len(counts))
	for k, v := range counts {
		k.Plays = v
		out = append(out, k)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Plays != out[j].Plays {
			return out[i].Plays > out[j].Plays
		}
		return out[i].Artist+out[i].Title < out[j].Artist+out[j].Title
	})
	return out[:min(n, len(out))]
}

func (s *Server) handleReports(c *gin.Context) {
	days := queryInt(c, "days")
	if days <= 0 || days > 366 {
		days = 30
	}
	now := time.Now()
	from := time.Date(now.Year(), now.Month(), now.Day()-days+1, 0, 0, 0, 0, time.Local)
	entries, _, err := s.db().History(db.HistoryFilter{Kind: "track", From: &from, Limit: 500000})
	if err != nil {
		serverError(c, err)
		return
	}
	tracks, artists, perDay := map[ranked]int{}, map[ranked]int{}, map[string]int{}
	requests := 0
	for _, e := range entries {
		tracks[ranked{Title: e.Title, Artist: e.Artist}]++
		if e.Artist != "" {
			artists[ranked{Artist: e.Artist}]++
		}
		perDay[e.PlayedAt.In(time.Local).Format(time.DateOnly)]++
		if e.Source == stream.SourceRequest || e.Source == stream.SourceListener {
			requests++
		}
	}
	type day struct {
		Date  string `json:"date"`
		Plays int    `json:"plays"`
	}
	series := make([]day, 0, days)
	for i := range days {
		key := from.AddDate(0, 0, i).Format(time.DateOnly)
		series = append(series, day{key, perDay[key]})
	}
	c.JSON(http.StatusOK, gin.H{
		"plays": len(entries), "unique_tracks": len(tracks), "unique_artists": len(artists), "requests": requests,
		"top_tracks": top(tracks, 20), "top_artists": top(artists, 20), "per_day": series,
	})
}

func (s *Server) handleListeners(c *gin.Context) {
	hours := queryInt(c, "hours")
	if hours <= 0 || hours > 24*90 {
		hours = 24
	}
	span := time.Duration(hours) * time.Hour
	samples, err := s.db().ListenerSamples(time.Now().Add(-span))
	if err != nil {
		serverError(c, err)
		return
	}
	// At most about 200 points, each the busiest moment of its bucket.
	step := max(int64(60), int64(span.Seconds())/200)
	points := []db.ListenerSample{}
	peak, sum := 0, 0
	for _, sample := range samples {
		peak = max(peak, sample.Listeners)
		sum += sample.Listeners
		bucket := sample.At / step * step
		if n := len(points); n > 0 && points[n-1].At == bucket {
			points[n-1].Listeners = max(points[n-1].Listeners, sample.Listeners)
		} else {
			points = append(points, db.ListenerSample{At: bucket, Listeners: sample.Listeners})
		}
	}
	average := 0.0
	if len(samples) > 0 {
		average = float64(sum) / float64(len(samples))
	}
	c.JSON(http.StatusOK, gin.H{"points": points, "peak": peak, "average": average, "drop_offs": s.db().DropOffs(samples, 10)})
}

// --- Library health and bulk changes -----------------------------------------

func (s *Server) handleLibraryHealth(c *gin.Context) {
	health, err := s.db().LibraryHealth()
	if err != nil {
		serverError(c, err)
		return
	}
	c.JSON(http.StatusOK, health)
}

type selection struct {
	TrackIDs []int          `json:"track_ids"`
	Filter   *libraryFilter `json:"filter"`
}

func (s *Server) selected(sel selection) ([]int, error) {
	if sel.Filter == nil {
		return sel.TrackIDs, nil
	}
	ids, _, err := s.db().QueryTrackIDs(sel.Filter.model(), 1_000_000)
	return ids, err
}

func (s *Server) handleBulkEdit(c *gin.Context) {
	var req struct {
		selection
		Set db.TrackPatch `json:"set"`
	}
	if err := c.BindJSON(&req); err != nil {
		return
	}
	ids, err := s.selected(req.selection)
	if err != nil {
		serverError(c, err)
		return
	}
	n, err := s.db().PatchTracks(ids, req.Set)
	if err != nil {
		serverError(c, err)
		return
	}
	for _, id := range ids {
		if t, err := s.db().GetTrack(id); err == nil {
			s.engine().UpdateTrack(*t)
		}
	}
	c.JSON(http.StatusOK, gin.H{"updated": n})
}

func (s *Server) handleBulkDelete(c *gin.Context) {
	var req selection
	if err := c.BindJSON(&req); err != nil {
		return
	}
	ids, err := s.selected(req)
	if err != nil {
		serverError(c, err)
		return
	}
	deleted := []int{}
	for _, id := range ids {
		t, err := s.db().GetTrack(id)
		if err != nil {
			continue
		}
		_ = s.files().Delete(t.S3Key)
		deleted = append(deleted, id)
	}
	if err := s.db().DeleteTracks(deleted); err != nil {
		serverError(c, err)
		return
	}
	s.engine().ForgetTracks(deleted)
	c.JSON(http.StatusOK, gin.H{"deleted": len(deleted)})
}
