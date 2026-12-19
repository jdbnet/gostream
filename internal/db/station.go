package db

import (
	"database/sql"
	"errors"
	"sort"
	"strings"
	"time"
)

// --- History -----------------------------------------------------------------

type HistoryEntry struct {
	ID           int       `db:"id" json:"id"`
	TrackID      int       `db:"track_id" json:"track_id"`
	PlayedAt     time.Time `db:"played_at" json:"played_at"`
	WasJingle    bool      `db:"was_jingle" json:"was_jingle"`
	Title        string    `db:"title" json:"title"`
	Artist       string    `db:"artist" json:"artist"`
	Source       string    `db:"source" json:"source"`
	ArtworkS3Key string    `db:"artwork_s3_key" json:"artwork_s3_key"`
	Deleted      bool      `db:"deleted" json:"deleted"`
}

type HistoryFilter struct {
	Query    string
	Kind     string // "", "track" or "jingle"
	From, To *time.Time
	Limit    int
	Offset   int
}

func (db *DB) RecordPlay(id int, wasJingle bool) error {
	return db.RecordPlayFrom(id, wasJingle, "")
}

// RecordPlayFrom stores a play with a snapshot of its title, so history survives deleting the file.
func (db *DB) RecordPlayFrom(id int, wasJingle bool, source string) error {
	title, artist := "", ""
	if wasJingle {
		_ = db.Get(&title, `SELECT name FROM jingles WHERE id = ?`, id)
	} else {
		var t Track
		if err := db.Get(&t, `SELECT * FROM tracks WHERE id = ?`, id); err == nil {
			title, artist = t.Title, t.Artist
		}
	}
	_, err := db.Exec(`INSERT INTO play_history (track_id, was_jingle, title, artist, source) VALUES (?, ?, ?, ?, ?)`, id, wasJingle, title, artist, source)
	return err
}

const historyFrom = ` FROM play_history h
	LEFT JOIN tracks t ON COALESCE(h.was_jingle, 0) = 0 AND t.id = h.track_id
	LEFT JOIN jingles j ON COALESCE(h.was_jingle, 0) <> 0 AND j.id = h.track_id`

const historySelect = `SELECT h.id, COALESCE(h.track_id, 0) AS track_id, h.played_at, COALESCE(h.was_jingle, 0) AS was_jingle,
	COALESCE(t.title, j.name, NULLIF(h.title, ''), '') AS title,
	COALESCE(t.artist, NULLIF(h.artist, ''), '') AS artist,
	COALESCE(h.source, '') AS source,
	COALESCE(t.artwork_s3_key, '') AS artwork_s3_key,
	CASE WHEN t.id IS NULL AND j.id IS NULL THEN 1 ELSE 0 END AS deleted`

func (db *DB) History(f HistoryFilter) ([]HistoryEntry, int, error) {
	clauses, args := []string{"1=1"}, []interface{}{}
	if q := strings.TrimSpace(f.Query); q != "" {
		p := likePattern(q)
		clauses = append(clauses, "(COALESCE(t.title, j.name, h.title, '') LIKE ? ESCAPE '\\' OR COALESCE(t.artist, h.artist, '') LIKE ? ESCAPE '\\')")
		args = append(args, p, p)
	}
	switch f.Kind {
	case "track":
		clauses = append(clauses, "COALESCE(h.was_jingle, 0) = 0")
	case "jingle":
		clauses = append(clauses, "COALESCE(h.was_jingle, 0) <> 0")
	}
	for _, bound := range []struct {
		at *time.Time
		op string
	}{{f.From, ">="}, {f.To, "<="}} {
		if bound.at == nil {
			continue
		}
		if db.driver == "mysql" {
			clauses = append(clauses, "h.played_at "+bound.op+" ?")
			args = append(args, bound.at.Local().Format("2006-01-02 15:04:05"))
		} else {
			clauses = append(clauses, "datetime(h.played_at) "+bound.op+" datetime(?)")
			args = append(args, bound.at.UTC().Format(time.RFC3339))
		}
	}
	where := " WHERE " + strings.Join(clauses, " AND ")
	var total int
	if err := db.Get(&total, "SELECT COUNT(*)"+historyFrom+where, args...); err != nil {
		return nil, 0, err
	}
	limit := f.Limit
	if limit <= 0 {
		limit = 50
	}
	entries := []HistoryEntry{}
	err := db.Select(&entries, historySelect+historyFrom+where+" ORDER BY h.played_at DESC, h.id DESC LIMIT ? OFFSET ?", append(args, limit, max(f.Offset, 0))...)
	return entries, total, err
}

// --- Jingle groups -----------------------------------------------------------

type JingleGroup struct {
	ID        int    `db:"id" json:"id"`
	Name      string `db:"name" json:"name"`
	TopOfHour bool   `db:"top_of_hour" json:"top_of_hour"`
}

func (db *DB) JingleGroups() ([]JingleGroup, error) {
	rows := []JingleGroup{}
	err := db.Select(&rows, `SELECT id, name, top_of_hour FROM jingle_groups ORDER BY name`)
	return rows, err
}

func (db *DB) SaveJingleGroup(g *JingleGroup) error {
	if g.ID > 0 {
		_, err := db.Exec(`UPDATE jingle_groups SET name = ?, top_of_hour = ? WHERE id = ?`, g.Name, g.TopOfHour, g.ID)
		return err
	}
	res, err := db.Exec(`INSERT INTO jingle_groups (name, top_of_hour) VALUES (?, ?)`, g.Name, g.TopOfHour)
	if err != nil {
		return err
	}
	id, err := res.LastInsertId()
	g.ID = int(id)
	return err
}

func (db *DB) DeleteJingleGroup(id int) error {
	for _, stmt := range []string{
		`UPDATE jingles SET group_id = 0 WHERE group_id = ?`,
		`UPDATE playlists SET jingle_group_id = 0 WHERE jingle_group_id = ?`,
		`UPDATE timetable SET jingle_group_id = 0 WHERE jingle_group_id = ?`,
		`DELETE FROM jingle_groups WHERE id = ?`,
	} {
		if _, err := db.Exec(stmt, id); err != nil {
			return err
		}
	}
	return nil
}

func (db *DB) SetJingleGroup(jingleID, groupID int) error {
	_, err := db.Exec(`UPDATE jingles SET group_id = ? WHERE id = ?`, groupID, jingleID)
	return err
}

// --- Playlists and timetables ------------------------------------------------

// SetFallbackPlaylist marks one playlist as the dead-air fallback. Zero clears it.
func (db *DB) SetFallbackPlaylist(id int) error {
	if _, err := db.Exec(`UPDATE playlists SET is_fallback = 0`); err != nil {
		return err
	}
	if id <= 0 {
		return nil
	}
	_, err := db.Exec(`UPDATE playlists SET is_fallback = 1 WHERE id = ?`, id)
	return err
}

func (db *DB) FallbackPlaylist() (*Playlist, error) {
	var p Playlist
	err := db.Get(&p, `SELECT * FROM playlists WHERE is_fallback = 1 LIMIT 1`)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func (db *DB) TimetableEntries(timetableID int) ([]TimetableEntry, error) {
	entries := []TimetableEntry{}
	err := db.Select(&entries, `SELECT * FROM timetable WHERE timetable_id = ? ORDER BY day_of_week, start_minute, id`, timetableID)
	return entries, err
}

// ReplaceTimetableEntries saves a whole week at once.
func (db *DB) ReplaceTimetableEntries(timetableID int, entries []TimetableEntry) error {
	tx, err := db.Beginx()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var found int
	if err := tx.Get(&found, `SELECT COUNT(*) FROM timetables WHERE id = ?`, timetableID); err != nil {
		return err
	}
	if found == 0 {
		return sql.ErrNoRows
	}
	if _, err := tx.Exec(`DELETE FROM timetable WHERE timetable_id = ?`, timetableID); err != nil {
		return err
	}
	for _, e := range entries {
		if _, err := tx.Exec(`INSERT INTO timetable (playlist_id, day_of_week, start_minute, end_minute, timetable_id, jingle_group_id, jingle_interval) VALUES (?, ?, ?, ?, ?, ?, ?)`,
			e.PlaylistID, e.DayOfWeek, e.StartMinute, e.EndMinute, timetableID, e.JingleGroupID, e.JingleInterval); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// --- Listeners ---------------------------------------------------------------

type ListenerSample struct {
	At        int64 `db:"sampled_at" json:"at"` // unix seconds
	Listeners int   `db:"listeners" json:"listeners"`
	TrackID   int   `db:"track_id" json:"track_id"`
}

type TrackDropOff struct {
	TrackID int    `json:"track_id"`
	Title   string `json:"title"`
	Artist  string `json:"artist"`
	Lost    int    `json:"lost"`
}

func (db *DB) AddListenerSample(s ListenerSample) error {
	_, err := db.Exec(`INSERT INTO listener_samples (sampled_at, listeners, track_id) VALUES (?, ?, ?)`, s.At, s.Listeners, s.TrackID)
	return err
}

func (db *DB) PruneListenerSamples(before time.Time) error {
	_, err := db.Exec(`DELETE FROM listener_samples WHERE sampled_at < ?`, before.Unix())
	return err
}

func (db *DB) ListenerSamples(since time.Time) ([]ListenerSample, error) {
	rows := []ListenerSample{}
	err := db.Select(&rows, `SELECT sampled_at, listeners, track_id FROM listener_samples WHERE sampled_at >= ? ORDER BY sampled_at`, since.Unix())
	return rows, err
}

// DropOffs ranks the tracks that were playing when the audience shrank.
func (db *DB) DropOffs(samples []ListenerSample, limit int) []TrackDropOff {
	lost := map[int]int{}
	for i := 1; i < len(samples); i++ {
		// A gap means the station was off; a fall across it is not down to a track.
		if samples[i].At-samples[i-1].At > 180 {
			continue
		}
		if fall := samples[i-1].Listeners - samples[i].Listeners; fall > 0 && samples[i-1].TrackID > 0 {
			lost[samples[i-1].TrackID] += fall
		}
	}
	out := make([]TrackDropOff, 0, len(lost))
	for id, n := range lost {
		if t, err := db.GetTrack(id); err == nil {
			out = append(out, TrackDropOff{TrackID: id, Title: t.Title, Artist: t.Artist, Lost: n})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Lost > out[j].Lost })
	return out[:min(limit, len(out))]
}

// --- Library health and bulk edits -------------------------------------------

func (db *DB) LibraryHealth() (map[string]int, error) {
	out := map[string]int{}
	for issue, clause := range healthClauses {
		var n int
		if err := db.Get(&n, "SELECT COUNT(*) FROM tracks t WHERE "+clause); err != nil {
			return nil, err
		}
		out[issue] = n
	}
	return out, nil
}

// TrackPatch holds the tags a bulk edit changes; nil leaves a tag alone.
type TrackPatch struct {
	Artist      *string `json:"artist"`
	Album       *string `json:"album"`
	AlbumArtist *string `json:"album_artist"`
	Genre       *string `json:"genre"`
	Year        *int    `json:"year"`
}

func (db *DB) PatchTracks(ids []int, p TrackPatch) (int, error) {
	n := 0
	for _, id := range ids {
		t, err := db.GetTrack(id)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return n, err
		}
		for _, f := range []struct {
			dst *string
			src *string
		}{{&t.Artist, p.Artist}, {&t.Album, p.Album}, {&t.AlbumArtist, p.AlbumArtist}, {&t.Genre, p.Genre}} {
			if f.src != nil {
				*f.dst = strings.TrimSpace(*f.src)
			}
		}
		if p.Year != nil {
			t.Year = *p.Year
		}
		if err := db.UpdateTrackMetadata(t); err != nil {
			return n, err
		}
		n++
	}
	return n, nil
}
