package storage

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"gostream/internal/db"
	"gostream/internal/upload"
)

type TrackImportOptions struct {
	Title      string
	Artist     string
	StorageKey string
	PlaylistID int
}

func ProcessTrack(database *db.DB, backend Backend, srcPath string, opts TrackImportOptions) (*db.Track, error) {
	if !tracksWritable(backend) {
		return nil, fmt.Errorf("tracks path is not writable")
	}

	tmpDir, err := os.MkdirTemp("", "gostream_import")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmpDir)

	outPath := filepath.Join(tmpDir, "output.mp3")

	title := opts.Title
	artist := opts.Artist
	var meta upload.Metadata
	if probed, metaErr := upload.ExtractMetadata(srcPath); metaErr == nil {
		meta = probed
		if title == "" && meta.Title != "" {
			title = meta.Title
		}
		if artist == "" && meta.Artist != "" {
			artist = meta.Artist
		}
	}

	if title == "" {
		title = filepath.Base(srcPath)
		ext := filepath.Ext(title)
		if ext != "" {
			title = title[:len(title)-len(ext)]
		}
	}

	if existingTrack, err := database.GetTrackByTitleAndArtist(title, artist); err == nil && existingTrack != nil {
		if opts.PlaylistID > 0 {
			tracks, _ := database.GetPlaylistTracks(opts.PlaylistID)
			_ = database.AddTrackToPlaylist(opts.PlaylistID, existingTrack.ID, len(tracks))
		}
		return existingTrack, nil
	}

	if err := upload.NormalizeAudio(srcPath, outPath); err != nil {
		return nil, fmt.Errorf("ffmpeg failed: %w", err)
	}

	stat, err := os.Stat(outPath)
	if err != nil {
		return nil, err
	}

	storageKey := opts.StorageKey
	if storageKey == "" {
		storageKey = fmt.Sprintf("tracks/%d_%s", time.Now().UnixNano(), filepath.Base(outPath))
	}

	outFile, err := os.Open(outPath)
	if err != nil {
		return nil, err
	}
	defer outFile.Close()

	if err := backend.Upload(storageKey, outFile, "audio/mpeg"); err != nil {
		return nil, err
	}

	artworkPath := filepath.Join(tmpDir, "artwork.jpg")
	var artworkKey string
	if err := upload.ExtractArtwork(srcPath, artworkPath); err == nil {
		if artStat, err := os.Stat(artworkPath); err == nil && artStat.Size() > 0 {
			if artFile, err := os.Open(artworkPath); err == nil {
				key := fmt.Sprintf("artworks/%d_%s.jpg", time.Now().UnixNano(), filepath.Base(outPath))
				if err := backend.Upload(key, artFile, "image/jpeg"); err == nil {
					artworkKey = key
				}
				artFile.Close()
			}
		}
	}

	t := trackFromMeta(title, artist, meta, stat, storageKey, artworkKey)
	if err := database.InsertTrack(t); err != nil {
		return nil, err
	}

	if opts.PlaylistID > 0 {
		tracks, _ := database.GetPlaylistTracks(opts.PlaylistID)
		_ = database.AddTrackToPlaylist(opts.PlaylistID, t.ID, len(tracks))
	}

	return t, nil
}

func RegisterTrackFromFile(database *db.DB, backend Backend, srcPath, storageKey string) (*db.Track, error) {
	title := ""
	artist := ""
	var meta upload.Metadata
	if probed, metaErr := upload.ExtractMetadata(srcPath); metaErr == nil {
		meta = probed
		title = meta.Title
		artist = meta.Artist
	}

	if title == "" {
		title = filepath.Base(srcPath)
		ext := filepath.Ext(title)
		if ext != "" {
			title = title[:len(title)-len(ext)]
		}
	}

	if existingTrack, err := database.GetTrackByTitleAndArtist(title, artist); err == nil && existingTrack != nil {
		return existingTrack, nil
	}

	stat, err := os.Stat(srcPath)
	if err != nil {
		return nil, err
	}

	var artworkKey string
	if backend.Writable() || localArtworkWritable(backend) {
		tmpDir, err := os.MkdirTemp("", "gostream_artwork")
		if err == nil {
			defer os.RemoveAll(tmpDir)
			artworkPath := filepath.Join(tmpDir, "artwork.jpg")
			if err := upload.ExtractArtwork(srcPath, artworkPath); err == nil {
				if artStat, err := os.Stat(artworkPath); err == nil && artStat.Size() > 0 {
					if artFile, err := os.Open(artworkPath); err == nil {
						key := fmt.Sprintf("artworks/%d_%s.jpg", time.Now().UnixNano(), filepath.Base(srcPath))
						if err := backend.Upload(key, artFile, "image/jpeg"); err == nil {
							artworkKey = key
						}
						artFile.Close()
					}
				}
			}
		}
	}

	t := trackFromMeta(title, artist, meta, stat, storageKey, artworkKey)
	if err := database.InsertTrack(t); err != nil {
		return nil, err
	}

	return t, nil
}

func trackFromMeta(title, artist string, meta upload.Metadata, stat os.FileInfo, storageKey, artworkKey string) *db.Track {
	mtime := stat.ModTime()
	return &db.Track{
		Title:           title,
		Artist:          artist,
		Album:           meta.Album,
		AlbumArtist:     meta.AlbumArtist,
		Genre:           meta.Genre,
		Year:            meta.Year,
		TrackNumber:     meta.TrackNumber,
		DiscNumber:      meta.DiscNumber,
		DurationSeconds: meta.DurationSeconds,
		Bitrate:         meta.Bitrate,
		SampleRate:      meta.SampleRate,
		FileSizeBytes:   stat.Size(),
		FileMtime:       &mtime,
		S3Key:           storageKey,
		ArtworkS3Key:    artworkKey,
	}
}

func localArtworkWritable(backend Backend) bool {
	local, ok := backend.(*LocalBackend)
	if !ok || local.ArtworkPath() == "" {
		return false
	}
	return dirWritable(local.ArtworkPath())
}

func tracksWritable(backend Backend) bool {
	local, ok := backend.(*LocalBackend)
	if !ok {
		return backend.Writable()
	}
	return local.TracksWritable()
}

func jinglesWritable(backend Backend) bool {
	local, ok := backend.(*LocalBackend)
	if !ok {
		return backend.Writable()
	}
	return local.JinglesWritable()
}

func RegisterJingleFromFile(database *db.DB, srcPath, storageKey, name string) (*db.Jingle, error) {
	if name == "" {
		name = filepath.Base(srcPath)
		ext := filepath.Ext(name)
		if ext != "" {
			name = name[:len(name)-len(ext)]
		}
	}

	j := &db.Jingle{
		Name:            name,
		S3Key:           storageKey,
		DurationSeconds: probedSeconds(srcPath),
	}
	if err := database.InsertJingle(j); err != nil {
		return nil, err
	}

	return j, nil
}

func ProcessJingle(database *db.DB, backend Backend, srcPath, storageKey, name string) (*db.Jingle, error) {
	if !jinglesWritable(backend) {
		return nil, fmt.Errorf("jingles path is not writable")
	}

	tmpDir, err := os.MkdirTemp("", "gostream_jingle_import")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmpDir)

	outPath := filepath.Join(tmpDir, "output.mp3")

	if name == "" {
		name = filepath.Base(srcPath)
		ext := filepath.Ext(name)
		if ext != "" {
			name = name[:len(name)-len(ext)]
		}
	}

	if err := upload.NormalizeAudio(srcPath, outPath); err != nil {
		return nil, fmt.Errorf("ffmpeg failed: %w", err)
	}

	if storageKey == "" {
		storageKey = fmt.Sprintf("jingles/%d_%s", time.Now().UnixNano(), filepath.Base(outPath))
	}

	outFile, err := os.Open(outPath)
	if err != nil {
		return nil, err
	}
	defer outFile.Close()

	if err := backend.Upload(storageKey, outFile, "audio/mpeg"); err != nil {
		return nil, err
	}

	j := &db.Jingle{
		Name:            name,
		S3Key:           storageKey,
		DurationSeconds: probedSeconds(outPath),
	}
	if err := database.InsertJingle(j); err != nil {
		return nil, err
	}

	return j, nil
}

func probedSeconds(path string) int {
	meta, err := upload.ExtractMetadata(path)
	if err != nil {
		return 0
	}
	return meta.DurationSeconds
}
