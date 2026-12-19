import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type {
  AlbumRow, ArtistRow, Config, GenreRow, HistoryEntry, Jingle, JingleGroup, ListenerReport, Me, Playlist, PlaylistPage,
  PublicStation, PublicTrack, Report, ScanProgress, Selection, SmartRules, Timetable, TimetableEntry, Track, TrackQuery, User,
} from './models';

export function errorMessage(err: unknown): string {
  if (err instanceof HttpErrorResponse) {
    const body: unknown = err.error;
    if (body && typeof body === 'object' && 'error' in body) {
      const message = (body as { error?: unknown }).error;
      if (typeof message === 'string' && message.trim()) return message;
    }
    return err.status === 0 ? 'The server is not responding' : err.statusText || 'Request failed';
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Request failed';
}

export function artworkUrl(key: string): string {
  return `/api/artwork?key=${encodeURIComponent(key)}`;
}

/** Drops empty values so they are not sent as filters. */
function params(values: object): HttpParams {
  let out = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') out = out.set(key, String(value));
  }
  return out;
}

@Service()
export class Api {
  private readonly http = inject(HttpClient);

  private get<T>(url: string, query: object = {}) {
    return firstValueFrom(this.http.get<T>(url, { params: params(query) }));
  }
  private post<T = unknown>(url: string, body: unknown = {}) {
    return firstValueFrom(this.http.post<T>(url, body));
  }
  private put<T = unknown>(url: string, body: unknown = {}) {
    return firstValueFrom(this.http.put<T>(url, body));
  }
  private delete<T = unknown>(url: string, body?: unknown) {
    return firstValueFrom(this.http.delete<T>(url, { body }));
  }

  // Accounts
  me = () => this.get<Me>('/api/auth/me');
  setup = (body: { name: string; email: string; password: string }) => this.post('/api/auth/setup', body);
  login = (email: string, password: string) => this.post<{ ok?: boolean; requires_2fa?: boolean }>('/api/auth/login', { email, password });
  verify2fa = (code: string) => this.post('/api/auth/verify-2fa', { code });
  logout = () => this.post('/api/auth/logout');
  ssoLogin = () => this.get<{ url: string }>('/api/auth/sso/login');
  ssoCallback = (code: string, state: string) => this.post('/api/auth/sso/callback', { code, state });
  changePassword = (current: string, next: string) => this.post('/api/account/password', { current, new: next });
  begin2fa = () => this.post<{ secret: string; qr: string }>('/api/account/2fa/setup');
  enable2fa = (code: string) => this.post<{ backup_codes: string[] }>('/api/account/2fa/enable', { code });
  disable2fa = (password: string) => this.post('/api/account/2fa/disable', { password });
  users = () => this.get<User[]>('/api/users');
  createUser = (body: { name: string; email: string; password: string }) => this.post<User>('/api/users', body);
  deleteUser = (id: number) => this.delete(`/api/users/${id}`);
  setUserPassword = (id: number, password: string) => this.post(`/api/users/${id}/password`, { password });

  // On air
  skip = () => this.post('/api/stream/skip');
  queueTrack = (trackId: number, playNow = false) => this.post('/api/queue', { track_id: trackId, play_now: playNow });
  queueJingle = (jingleId: number, playNow = false) => this.post('/api/queue', { jingle_id: jingleId, play_now: playNow });
  moveQueued = (uid: number, index: number) => this.put(`/api/queue/${uid}`, { index });
  removeQueued = (uid: number) => this.delete(`/api/queue/${uid}`);
  playQueued = (uid: number) => this.post(`/api/queue/${uid}/play`);

  // Library
  tracks = (query: TrackQuery) => this.get<{ tracks: Track[]; total: number }>('/api/library/tracks', query);
  artists = (q = '', offset = 0) => this.get<{ artists: ArtistRow[]; total: number }>('/api/library/artists', { q, limit: 100, offset });
  albums = (q = '', offset = 0) => this.get<{ albums: AlbumRow[]; total: number }>('/api/library/albums', { q, limit: 100, offset });
  genres = (q = '', offset = 0) => this.get<{ genres: GenreRow[]; total: number }>('/api/library/genres', { q, limit: 200, offset });
  health = () => this.get<Record<string, number>>('/api/library/health');
  updateTrack = (id: number, body: Partial<Track>) => this.put<Track>(`/api/tracks/${id}`, body);
  deleteTrack = (id: number) => this.delete(`/api/tracks/${id}`);
  bulkEdit = (selection: Selection, set: object) => this.post<{ updated: number }>('/api/library/tracks/bulk-edit', { ...selection, set });
  bulkDelete = (selection: Selection) => this.post<{ deleted: number }>('/api/library/tracks/bulk-delete', selection);
  replaceArtwork(id: number, file: File) {
    const body = new FormData();
    body.append('file', file);
    return this.post<Track>(`/api/tracks/${id}/artwork`, body);
  }

  // Playlists
  playlists = () => this.get<Playlist[]>('/api/playlists');
  createPlaylist = (body: Partial<Playlist> & { name: string }) => this.post<Playlist>('/api/playlists', body);
  updatePlaylist = (id: number, body: Partial<Playlist>) => this.put(`/api/playlists/${id}`, body);
  deletePlaylist = (id: number) => this.delete(`/api/playlists/${id}`);
  playlistTracks = (id: number, q = '', offset = 0, limit = 500) => this.get<PlaylistPage>(`/api/playlists/${id}/tracks`, { q, offset, limit });
  addToPlaylist = (id: number, selection: Selection) => this.post<{ added: number }>(`/api/playlists/${id}/tracks/bulk`, selection);
  removeFromPlaylist = (id: number, trackIds: number[]) => this.delete(`/api/playlists/${id}/tracks`, { track_ids: trackIds });
  movePlaylistTrack = (id: number, trackId: number, toIndex: number) => this.put(`/api/playlists/${id}/tracks/order`, { track_id: trackId, to_index: toIndex });
  previewRules = (rules: SmartRules) => this.post<{ total: number; total_duration: number; tracks: Track[] }>('/api/playlists/preview', rules);

  // Jingles
  jingles = () => this.get<Jingle[]>('/api/jingles');
  updateJingle = (id: number, body: { name?: string; group_id?: number }) => this.put(`/api/jingles/${id}`, body);
  deleteJingle = (id: number) => this.delete(`/api/jingles/${id}`);
  jingleGroups = () => this.get<JingleGroup[]>('/api/jingle-groups');
  saveJingleGroup = (group: Partial<JingleGroup>) =>
    group.id ? this.put(`/api/jingle-groups/${group.id}`, group) : this.post('/api/jingle-groups', group);
  deleteJingleGroup = (id: number) => this.delete(`/api/jingle-groups/${id}`);

  // Timetable
  timetables = () => this.get<Timetable[]>('/api/timetables');
  createTimetable = (name: string, copyFrom = 0) => this.post<Timetable>('/api/timetables', { name, copy_from: copyFrom });
  renameTimetable = (id: number, name: string) => this.put(`/api/timetables/${id}`, { name });
  activateTimetable = (id: number) => this.post(`/api/timetables/${id}/activate`);
  deleteTimetable = (id: number) => this.delete(`/api/timetables/${id}`);
  timetableEntries = (id: number) => this.get<TimetableEntry[]>(`/api/timetables/${id}/entries`);
  saveTimetableEntries = (id: number, entries: TimetableEntry[]) => this.put<TimetableEntry[]>(`/api/timetables/${id}/entries`, { entries });

  // History
  history = (query: { q?: string; kind?: string; from?: string; to?: string; limit?: number; offset?: number }) =>
    this.get<{ entries: HistoryEntry[]; total: number }>('/api/history', query);
  historyCsvUrl = (query: object) => `/api/history.csv?${params(query).toString()}`;
  report = (days: number) => this.get<Report>('/api/reports', { days });
  listeners = (hours: number) => this.get<ListenerReport>('/api/listeners', { hours });

  // Settings
  config = () => this.get<Config>('/api/config');
  saveConfig = (config: Config) => this.post<{ status: string; problems: string[] }>('/api/config', config);
  scanStatus = () => this.get<ScanProgress>('/api/storage/scan');
  startScan = () => this.startJob('/api/storage/scan');
  startRefresh = () => this.startJob('/api/storage/refresh');
  private async startJob(url: string): Promise<ScanProgress> {
    try {
      return await this.post<ScanProgress>(url);
    } catch (err) {
      // 409 means a job is already running; its progress is the body.
      if (err instanceof HttpErrorResponse && err.status === 409) return err.error as ScanProgress;
      throw err;
    }
  }

  // Public player
  publicStation = () => this.get<PublicStation>('/api/public/station');
  publicSearch = (q: string) => this.get<PublicTrack[]>('/api/public/search', { q });
  publicRequest = (trackId: number) => this.post('/api/public/request', { track_id: trackId });
}
