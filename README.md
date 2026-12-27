<div align="center">
  <img src="frontend/public/favicon.svg" alt="GoStream" width="128" />

  # GoStream

  A self-contained internet radio server written in Go.

</div>

---

It streams MP3 audio from a built-in `/stream` mount, can also send that audio to Icecast, keeps the library in SQLite or MariaDB, and serves an embedded Angular interface for running the station.

<p align="center">
  <img src="img/screenshots/tour.webp" alt="A tour of GoStream: now playing, library, albums, a playlist, the timetable and the public player" />
</p>

## Screenshots

Click any screenshot to see it full size. All data shown is made up.

<table>
  <tr>
    <td width="50%" align="center">
      <a href="img/screenshots/now-playing.png"><img src="img/screenshots/now-playing.png" alt="Now playing" /></a>
      <br /><sub>Now playing</sub>
    </td>
    <td width="50%" align="center">
      <a href="img/screenshots/library.png"><img src="img/screenshots/library.png" alt="Library" /></a>
      <br /><sub>Library</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="img/screenshots/albums.png"><img src="img/screenshots/albums.png" alt="Albums" /></a>
      <br /><sub>Albums</sub>
    </td>
    <td width="50%" align="center">
      <a href="img/screenshots/playlist.png"><img src="img/screenshots/playlist.png" alt="Playlist rotation" /></a>
      <br /><sub>Playlist rotation</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <a href="img/screenshots/timetable.png"><img src="img/screenshots/timetable.png" alt="Timetable" /></a>
      <br /><sub>Timetable</sub>
    </td>
    <td width="50%" align="center">
      <a href="img/screenshots/listen.png"><img src="img/screenshots/listen.png" alt="Public player" /></a>
      <br /><sub>Public player</sub>
    </td>
  </tr>
</table>

## Features

- **Built-in stream**: Serves a public MP3 mount at `/stream` on the same port as the web UI. VLC, Music Assistant, and the in-app player can all open it.
- **Optional Icecast**: Can also send the same audio to Icecast when that is switched on.
- **Gapless Streaming**: Direct MP3 frame extraction and stitching without re-encoding.
- **ICY Metadata**: Injects track metadata into the stream for now-playing info.
- **Library**: Search, filter, and browse by artist, album, and genre. The track list is virtualised so large libraries stay usable.
- **Playlists**: Manual playlists with drag-and-drop order, plus smart playlists that follow rules (artist, album, genre, year, duration, recently added).
- **Station playback**: Each playlist can play in order, shuffle, or weighted rotation (avoid the same artist for a few tracks, and avoid repeating a track for a set number of hours).
- **Jingle Engine**: Automatically inserts jingles after a set number of tracks.
- **Web UI**: Embedded Angular interface, with sign-in, a live dashboard, and a public player page.
- **Timetable**: Schedule playlists across the week, with more than one saved timetable.
- **Song requests**: Listeners can search the library and request a track from the public player.
- **History**: Play log with CSV export, play reports and listener figures.
- **Accounts**: Several users, optional two-factor sign-in and OpenID Connect single sign-on.
- **Auto-Normalisation**: Uses `ffmpeg` to rewrite writable tracks to 128kbps CBR, on upload and during library scans. Use a read-only library to leave files untouched.
- **Flexible Storage**: Local filesystem (including a read-only music folder), or S3-compatible object storage.
- **Flexible Database**: SQLite (default) or MariaDB. Existing databases are migrated on startup.

## Quick Start (Docker)

1. Clone the repository.
2. Run `docker compose up -d`.
3. The web UI will be available at `http://localhost:8080`.

The default stack uses SQLite and local storage (no separate database container). Published images are available at `ghcr.io/jdbnet/gostream:latest`.

### First-time Setup

1. Open the Web UI and create the first account.
2. Open **Playlists**, create a playlist, and add tracks. Pin it, or put it on the timetable.
3. The stream begins automatically at `/stream`.

The public player is at `/listen` once it is switched on in Settings. Point other players at `http://localhost:8080/stream`. Icecast is optional and can be switched on in Settings.

You can drop MP3 files into the tracks folder under the data volume (`~/.local/share/gostream/media/tracks/` on the host, or the mounted media path in Docker). They are imported on startup when `storage.auto_scan_on_startup` is true, or from **Scan Library** in Settings.

### Read-only library

Point `storage.tracks_path` at a mounted folder, such as an SMB share of MP3 files. GoStream scans that folder, stores tags in the database, and streams the files in place. Keep `storage.artwork_path` on a writable disk so cover art can be saved. Uploads stay disabled while the tracks folder is read-only.

If the library mixes bitrates or sample rates, set `storage.transcode_readonly_cache` to `true`. GoStream then writes a cache of files that do not match `icecast.bitrate` and `icecast.sample_rate`. This is off by default. `storage.transcode_cache_path` overrides the cache directory (otherwise `~/.local/share/gostream/media/cache`).

A scan only removes missing tracks after it can read the whole folder. If the mount is unavailable, the library is left as it is.

### MariaDB + S3 (optional)

```bash
docker compose -f docker-compose.yaml -f docker-compose.mariadb.yaml up -d
```

Then configure MariaDB and S3 credentials in Settings.

## Configuration

The config file is `~/.config/gostream/config.yaml`. New fields are optional.

- `server.port` (default 8080) and `server.timezone` (default `Europe/London`; the `GOSTREAM_TIMEZONE` environment variable overrides it).
- `database.driver`: `sqlite` or `mariadb`.
- `storage.type`: `local` or `s3`.
- `storage.tracks_path`, `storage.jingles_path`, `storage.artwork_path`.
- `storage.auto_scan_on_startup`: scan the local library when the process starts.
- `storage.transcode_readonly_cache` and `storage.transcode_cache_path`: optional cache for read-only files.
- `stream.listen_url`: address listeners use. Empty means `/stream` on this server.
- `public.enabled`, `public.requests` and `public.station_name`: the public player, song requests and the station name.
- `sso.enabled`, `sso.issuer`, `sso.client_id` and `sso.client_secret`: OpenID Connect sign-in. The redirect URI is `https://your-server/sso/callback`.
- `icecast.enabled`: also send the stream to Icecast. New installs leave this off. Older configs that never had the field keep Icecast on.
- `icecast.bitrate` and `icecast.sample_rate`: stream format. Writable uploads are still normalised to 128 kbps. The read-only cache uses these values.
- Playlist `playback_mode`: `order`, `shuffle` (default, including playlists created before this setting), or `weighted`.
- Weighted rotation uses `artist_separation` (default 5 tracks) and `track_repeat_hours` (default 4).

### Reset a password

```bash
docker compose exec -u gostream gostream ./gostream reset-password you@example.com
```

This prints a new password and turns off two-factor sign-in for that account.

**Refresh metadata** in Settings re-reads tags for tracks that are already in the database. The next scan does the same for files whose size or modification time changed.

## Development

- Frontend: `cd frontend && npm install && npm start` (proxies `/api` and `/stream` to `http://127.0.0.1:8080`)
- Backend: `go build && ./gostream` (build the frontend to `frontend/dist` first so Go can embed it).
