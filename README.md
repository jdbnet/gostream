# GoStream

GoStream is a self-contained internet radio server written in Go. It streams MP3 audio from a built-in `/stream` mount, can also send that audio to Icecast, keeps the library in SQLite or MariaDB, and serves an embedded Angular interface for running the station.

<p align="center">
  <img src="img/now-playing.png" alt="GoStream now playing dashboard with Cruel Summer on air" width="920" height="575" fetchpriority="high">
</p>

<p align="center">
  <strong>Library, playlists, jingles, and a weekly timetable, streaming around the clock.</strong>
</p>

## Gallery

The shots below are from a live station: current pop tracks, extracted cover art, a full-week timetable, and listeners on the stream.

### On air

<table>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/now-playing.png" alt="Now playing dashboard in dark theme" width="720" height="450" loading="lazy">
        <figcaption><strong>Now playing.</strong> Artwork, progress, skip, listener chart, queue, and recently played.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/command-palette.png" alt="Command palette searching for Dua Lipa tracks" width="720" height="450" loading="lazy">
        <figcaption><strong>Command palette.</strong> Ctrl+K jumps to a page, runs an action, or finds a track.</figcaption>
      </figure>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/history.png" alt="History play log of recent tracks and jingles" width="720" height="450" loading="lazy">
        <figcaption><strong>Play log.</strong> Search, filter, and export what went out on air.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/history-reports.png" alt="History reports with plays per day and top tracks" width="720" height="450" loading="lazy">
        <figcaption><strong>Reports.</strong> Plays per day, top tracks, and top artists.</figcaption>
      </figure>
    </td>
  </tr>
</table>

### Library and playlists

<table>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/library.png" alt="Track library with cover art, artist, album, and year" width="720" height="450" loading="lazy">
        <figcaption><strong>Tracks.</strong> Search, filter, and browse a virtualised library.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/albums.png" alt="Album grid with extracted cover artwork" width="720" height="450" loading="lazy">
        <figcaption><strong>Albums.</strong> Cover art pulled from the files during scan.</figcaption>
      </figure>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/playlists.png" alt="Playlist cards for Chart Hits, Late Night, and Dancefloor" width="720" height="450" loading="lazy">
        <figcaption><strong>Playlists.</strong> Manual lists, smart rules, and mosaic artwork.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/playlist-detail.png" alt="Chart Hits playlist with weighted rotation settings" width="720" height="450" loading="lazy">
        <figcaption><strong>Chart Hits.</strong> Weighted rotation, artist separation, and jingle spacing.</figcaption>
      </figure>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/jingles.png" alt="Jingle library with Station IDs group" width="720" height="450" loading="lazy">
        <figcaption><strong>Jingles.</strong> Station IDs, groups, and top-of-hour playback.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/timetable.png" alt="Weekly timetable with Late Night, Chart Hits, and Dancefloor blocks" width="720" height="450" loading="lazy">
        <figcaption><strong>Timetable.</strong> Drag blocks across the week. The live schedule follows the clock.</figcaption>
      </figure>
    </td>
  </tr>
</table>

### Listen, sign in, and settings

<table>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/listen.png" alt="Public listen page with Cruel Summer artwork" width="720" height="450" loading="lazy">
        <figcaption><strong>Public player.</strong> Anyone can open <code>/listen</code>, hear the stream, and request a song.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/login.png" alt="GoStream sign-in page" width="720" height="450" loading="lazy">
        <figcaption><strong>Sign in.</strong> Station control stays behind an account.</figcaption>
      </figure>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/settings.png" alt="Station settings for timezone, public player, and song requests" width="720" height="450" loading="lazy">
        <figcaption><strong>Station settings.</strong> Time zone, public player, requests, and station name.</figcaption>
      </figure>
    </td>
    <td width="50%" valign="top">
      <figure>
        <img src="img/settings-streaming.png" alt="Streaming settings" width="720" height="450" loading="lazy">
        <figcaption><strong>Streaming.</strong> Built-in listen URL, bitrate, optional Icecast, and jingle cadence.</figcaption>
      </figure>
    </td>
  </tr>
</table>

### Light theme and mobile

<table>
  <tr>
    <td width="50%" valign="top">
      <figure>
        <img src="img/now-playing-light.png" alt="Now playing dashboard in light theme" width="720" height="450" loading="lazy">
        <figcaption><strong>Light theme.</strong> The same dashboard, switched from the header.</figcaption>
      </figure>
    </td>
    <td width="25%" valign="top">
      <figure>
        <img src="img/now-playing-mobile.png" alt="Now playing on a phone-sized screen" width="280" height="606" loading="lazy">
        <figcaption><strong>Now playing on mobile.</strong></figcaption>
      </figure>
    </td>
    <td width="25%" valign="top">
      <figure>
        <img src="img/listen-mobile.png" alt="Public player on a phone-sized screen" width="280" height="606" loading="lazy">
        <figcaption><strong>Public player on mobile.</strong></figcaption>
      </figure>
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
- **Auto-Normalisation**: Uses `ffmpeg` during upload to normalize writable tracks to 128kbps CBR.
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

- `database.driver`: `sqlite` or `mariadb`.
- `storage.type`: `local` or `s3`.
- `storage.tracks_path`, `storage.jingles_path`, `storage.artwork_path`.
- `storage.auto_scan_on_startup`: scan the local library when the process starts.
- `storage.transcode_readonly_cache` and `storage.transcode_cache_path`: optional cache for read-only files.
- `stream.listen_url`: address listeners use. Empty means `/stream` on this server.
- `icecast.enabled`: also send the stream to Icecast. New installs leave this off. Older configs that never had the field keep Icecast on.
- `icecast.bitrate` and `icecast.sample_rate`: stream format. Writable uploads are still normalised to 128 kbps. The read-only cache uses these values.
- Playlist `playback_mode`: `order`, `shuffle` (default, including playlists created before this setting), or `weighted`.
- Weighted rotation uses `artist_separation` (default 5 tracks) and `track_repeat_hours` (default 4).

**Refresh metadata** in Settings re-reads tags for tracks that are already in the database. The next scan does the same for files whose size or modification time changed.

## Development

- Frontend: `cd frontend && npm install && npm start` (proxies `/api` and `/stream` to `http://127.0.0.1:8080`)
- Backend: `go build && ./gostream` (build the frontend to `frontend/dist` first so Go can embed it).
