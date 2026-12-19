export interface Track {
  id: number;
  title: string;
  artist: string;
  album: string;
  album_artist: string;
  genre: string;
  year: number;
  track_number: number;
  disc_number: number;
  duration_seconds: number;
  bitrate: number;
  sample_rate: number;
  artwork_s3_key: string;
  date_added: string;
  play_count: number;
}

export interface Jingle {
  id: number;
  name: string;
  uploaded_at: string;
  group_id: number;
  duration_seconds: number;
}

export interface JingleGroup {
  id: number;
  name: string;
  top_of_hour: boolean;
}

export type PlaybackMode = 'order' | 'shuffle' | 'weighted';

export interface Playlist {
  id: number;
  name: string;
  is_active: boolean;
  is_fallback: boolean;
  kind: 'manual' | 'smart';
  rules: string;
  playback_mode: PlaybackMode;
  artist_separation: number;
  track_repeat_hours: number;
  jingle_group_id: number;
  jingle_interval: number;
  track_count: number;
  total_duration: number;
  created_at: string;
}

export interface PlaylistPage {
  tracks: Track[];
  total: number;
  total_duration: number;
  artwork: string[] | null;
}

export interface SmartRules {
  artist_in: string[];
  album_in: string[];
  genre_in: string[];
  year_min: number | null;
  year_max: number | null;
  duration_min: number | null;
  duration_max: number | null;
  added_within_days: number | null;
}

export function parseRules(raw: string): SmartRules {
  const empty: SmartRules = {
    artist_in: [], album_in: [], genre_in: [],
    year_min: null, year_max: null, duration_min: null, duration_max: null, added_within_days: null,
  };
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<SmartRules>) : {};
    return {
      ...empty,
      ...parsed,
      artist_in: parsed.artist_in ?? [],
      album_in: parsed.album_in ?? [],
      genre_in: parsed.genre_in ?? [],
    };
  } catch {
    return empty;
  }
}

export type LibraryIssue = 'duplicates' | 'no_artwork' | 'no_artist' | 'no_album' | 'no_genre' | 'no_year' | 'never_played';

export interface TrackQuery {
  q?: string;
  artist?: string;
  album?: string;
  genre?: string;
  issue?: string;
  year_min?: number | null;
  year_max?: number | null;
  duration_min?: number | null;
  duration_max?: number | null;
  added_from?: string;
  added_to?: string;
  sort?: string;
  dir?: 'asc' | 'desc';
  limit?: number;
  offset?: number;
}

/** The tracks an action applies to: picked ids, or everything matching a filter. */
export type Selection = { track_ids: number[] } | { filter: TrackQuery };

export interface ArtistRow { name: string; track_count: number }
export interface AlbumRow { album: string; album_artist: string; year: number; track_count: number; artwork_s3_key: string }
export interface GenreRow { name: string; track_count: number }

export type ItemSource = 'auto' | 'request' | 'listener' | 'jingle' | 'ident';

export interface QueueItem {
  uid: number;
  kind: 'track' | 'jingle';
  source: ItemSource;
  track?: Track;
  jingle?: Jingle;
}

export interface Playing extends QueueItem {
  started_at: string;
  duration_seconds: number;
}

export type OnAirReason = 'pinned' | 'timetable' | 'fallback' | 'none';

export interface Status {
  is_connected: boolean;
  is_reconnecting: boolean;
  current: Playing | null;
  queue: QueueItem[];
  on_air: { playlist_id: number; playlist_name: string; reason: OnAirReason };
  next_change: { at: string; playlist_id: number; playlist_name: string; reason: OnAirReason } | null;
  listeners: number | null;
  listener_peak: number;
  listen_url: string;
  server_time: string;
}

export interface Timetable { id: number; name: string; is_active: boolean }

export interface TimetableEntry {
  id: number;
  playlist_id: number;
  day_of_week: number;
  start_minute: number;
  end_minute: number;
  jingle_group_id: number;
  jingle_interval: number;
}

export interface HistoryEntry {
  id: number;
  track_id: number;
  played_at: string;
  was_jingle: boolean;
  title: string;
  artist: string;
  source: ItemSource | '';
  artwork_s3_key: string;
  deleted: boolean;
}

export interface Ranked { title: string; artist: string; plays: number }

export interface Report {
  plays: number;
  unique_tracks: number;
  unique_artists: number;
  requests: number;
  top_tracks: Ranked[];
  top_artists: Ranked[];
  per_day: { date: string; plays: number }[];
}

export interface ListenerReport {
  points: { at: number; listeners: number }[];
  peak: number;
  average: number;
  drop_offs: { track_id: number; title: string; artist: string; lost: number }[];
}

export interface ScanProgress {
  running: boolean;
  phase: string;
  seen: number;
  total: number;
  imported: number;
  updated: number;
  removed: number;
  skipped: number;
  errors?: string[];
}

export interface Config {
  server: { port: number; timezone: string };
  database: { driver: string; path: string; host: string; port: number; name: string; user: string; password: string };
  storage: {
    type: string; local_path: string; tracks_path: string; jingles_path: string; artwork_path: string;
    auto_scan_on_startup: boolean; transcode_readonly_cache: boolean; transcode_cache_path: string;
    s3: { endpoint: string; bucket: string; region: string; access_key: string; secret_key: string; path_style: boolean };
  };
  icecast: {
    enabled: boolean; protocol: string; host: string; port: number; mount: string; password: string; admin_password: string;
    bitrate: number; sample_rate: number; channels: number;
  };
  stream: { jingle_interval: number; reconnect_delay_seconds: number; buffer_seconds: number; listen_url: string };
  public: { enabled: boolean; requests: boolean; station_name: string };
  sso: { enabled: boolean; issuer: string; client_id: string; client_secret: string };
}

export interface User {
  id: number;
  name: string;
  email: string;
  created_at: string;
  two_factor: boolean;
}

export interface Me {
  logged_in: boolean;
  setup_required: boolean;
  sso_enabled: boolean;
  user: User | null;
  station_name: string;
}

export interface PublicTrack { id?: number; title: string; artist: string; album?: string; artwork?: string; played_at?: string }

export interface PublicStation {
  enabled: boolean;
  requests?: boolean;
  name?: string;
  listen_url?: string;
  on_air?: boolean;
  server_time?: string;
  recent?: PublicTrack[];
  now?: (PublicTrack & { started_at: string; duration_seconds: number }) | null;
}
