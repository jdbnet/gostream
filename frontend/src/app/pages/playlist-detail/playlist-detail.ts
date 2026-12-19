import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { Component, computed, effect, inject, input, numberAttribute, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDown,
  lucideArrowUp,
  lucideGripVertical,
  lucideLifeBuoy,
  lucideListStart,
  lucidePencil,
  lucidePin,
  lucidePinOff,
  lucideTrash2,
  lucideUpload,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { Api, errorMessage } from '../../core/api';
import { formatDuration, formatSpan, plural } from '../../core/format';
import { JingleGroup, Playlist, PlaybackMode, SmartRules, Track, parseRules } from '../../core/models';
import { PageTitle } from '../../core/page';
import { Artwork } from '../../shared/artwork';
import { Empty, RowAction, RowMenu, Search } from '../../shared/kit';
import { MultiPicker, PickerOption } from '../../shared/multi-picker';
import { TrackEditor } from '../../shared/track-editor';
import { Uploader } from '../../shared/uploader';

const MODES: Record<PlaybackMode, string> = { order: 'In order', shuffle: 'Shuffle', weighted: 'Weighted rotation' };

interface Settings {
  playback_mode: PlaybackMode;
  artist_separation: number;
  track_repeat_hours: number;
  jingle_group_id: number;
  jingle_interval: number;
}

type NumberRule = 'year_min' | 'year_max' | 'duration_min' | 'duration_max' | 'added_within_days';

@Component({
  selector: 'app-playlist-detail',
  imports: [
    RouterLink, NgIcon, CdkDropList, CdkDrag, CdkDragHandle, HlmBadgeImports, HlmButtonImports, HlmCardImports,
    HlmCheckboxImports, HlmInputImports, HlmSelectImports, HlmSpinnerImports, Artwork, Empty, MultiPicker, RowMenu,
    Search, TrackEditor, Uploader,
  ],
  providers: [
    provideIcons({
      lucideArrowDown, lucideArrowUp, lucideGripVertical, lucideLifeBuoy, lucideListStart, lucidePencil, lucidePin,
      lucidePinOff, lucideTrash2, lucideUpload,
    }),
  ],
  host: { class: 'flex flex-col gap-4 lg:gap-6' },
  templateUrl: './playlist-detail.html',
})
export class PlaylistDetail {
  private readonly api = inject(Api);
  private readonly page = inject(PageTitle);

  readonly id = input.required({ transform: numberAttribute });

  protected readonly formatDuration = formatDuration;
  protected readonly formatSpan = formatSpan;
  protected readonly plural = plural;
  protected readonly modes = MODES;
  protected readonly modeLabel = (mode: PlaybackMode) => MODES[mode];

  protected readonly playlist = signal<Playlist | null>(null);
  protected readonly missing = signal(false);
  protected readonly tracks = signal<Track[]>([]);
  protected readonly total = signal(0);
  protected readonly duration = signal(0);
  protected readonly artwork = signal<string[]>([]);
  protected readonly loading = signal(true);
  protected readonly q = signal('');
  protected readonly selected = signal<ReadonlySet<number>>(new Set());
  private anchor = 0;
  private generation = 0;

  protected readonly empty: ReadonlySet<number> = new Set();
  protected readonly smart = computed(() => this.playlist()?.kind === 'smart');
  protected readonly canReorder = computed(() => !this.smart() && !this.q().trim());

  protected readonly settings = signal<Settings>({ playback_mode: 'shuffle', artist_separation: 0, track_repeat_hours: 0, jingle_group_id: 0, jingle_interval: -1 });
  protected readonly rules = signal<SmartRules>(parseRules(''));
  protected readonly dirty = signal(false);
  protected readonly saving = signal(false);
  protected readonly preview = signal<{ total: number; total_duration: number } | null>(null);

  protected readonly groups = signal<JingleGroup[]>([]);
  protected readonly groupLabel = (id: number) => this.groups().find((g) => g.id === id)?.name ?? 'All jingles';

  protected readonly editing = signal<Track | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly showUpload = signal(false);
  protected readonly uploadFields = computed(() => ({ playlist_id: String(this.id()) }));

  protected readonly searchArtists = async (q: string): Promise<PickerOption[]> =>
    (await this.api.artists(q)).artists.map((a) => ({ name: a.name, count: a.track_count }));
  protected readonly searchAlbums = async (q: string): Promise<PickerOption[]> => {
    const counts = new Map<string, number>();
    for (const a of (await this.api.albums(q)).albums) counts.set(a.album, (counts.get(a.album) ?? 0) + a.track_count);
    return [...counts].map(([name, count]) => ({ name, count }));
  };
  protected readonly searchGenres = async (q: string): Promise<PickerOption[]> =>
    (await this.api.genres(q)).genres.map((g) => ({ name: g.name, count: g.track_count }));

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.loadPlaylist());
    });
    effect((onCleanup) => {
      this.id();
      this.q();
      const timer = setTimeout(() => untracked(() => void this.loadTracks()), 200);
      onCleanup(() => clearTimeout(timer));
    });
    // Live preview of what the rules would match.
    effect((onCleanup) => {
      const rules = this.rules();
      if (!this.smart()) return;
      let stale = false;
      const timer = setTimeout(async () => {
        try {
          const result = await this.api.previewRules(rules);
          if (!stale) this.preview.set(result);
        } catch (err) {
          toast.error(errorMessage(err));
        }
      }, 300);
      onCleanup(() => {
        stale = true;
        clearTimeout(timer);
      });
    });
  }

  ngOnDestroy(): void {
    this.page.detail.set('');
  }

  private async loadPlaylist(): Promise<void> {
    try {
      const [playlists, groups] = await Promise.all([this.api.playlists(), this.api.jingleGroups()]);
      this.groups.set(groups);
      const playlist = playlists.find((p) => p.id === this.id()) ?? null;
      this.playlist.set(playlist);
      this.missing.set(!playlist);
      if (!playlist) return;
      this.page.detail.set(playlist.name);
      this.settings.set({
        playback_mode: playlist.playback_mode,
        artist_separation: playlist.artist_separation,
        track_repeat_hours: playlist.track_repeat_hours,
        jingle_group_id: playlist.jingle_group_id,
        jingle_interval: playlist.jingle_interval,
      });
      this.rules.set(parseRules(playlist.rules));
      this.dirty.set(false);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async loadTracks(more = false): Promise<void> {
    const generation = more ? this.generation : ++this.generation;
    this.loading.set(true);
    try {
      const data = await this.api.playlistTracks(this.id(), this.q().trim(), more ? this.tracks().length : 0);
      if (generation !== this.generation) return;
      this.tracks.update((rows) => (more ? [...rows, ...(data.tracks ?? [])] : (data.tracks ?? [])));
      this.total.set(data.total);
      this.duration.set(data.total_duration);
      this.artwork.set(data.artwork ?? []);
      if (!more) this.selected.set(new Set());
    } catch (err) {
      if (generation === this.generation) toast.error(errorMessage(err));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  protected set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.settings.update((s) => ({ ...s, [key]: value }));
    this.dirty.set(true);
  }

  protected count(value: string, fallback = 0): number {
    const n = Number(value);
    return value.trim() === '' || !Number.isFinite(n) ? fallback : Math.max(0, Math.trunc(n));
  }

  protected setList(key: 'artist_in' | 'album_in' | 'genre_in', values: string[]): void {
    this.rules.update((r) => ({ ...r, [key]: values }));
    this.dirty.set(true);
  }

  protected setNumber(key: NumberRule, value: string): void {
    const n = value.trim() === '' || !Number.isFinite(Number(value)) ? null : Math.max(0, Math.trunc(Number(value)));
    this.rules.update((r) => ({ ...r, [key]: n }));
    this.dirty.set(true);
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    try {
      await this.api.updatePlaylist(this.id(), {
        ...this.settings(),
        ...(this.smart() ? { rules: JSON.stringify(this.rules()) } : {}),
      });
      toast.success('Playlist saved');
      await Promise.all([this.loadPlaylist(), this.loadTracks()]);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async toggleFlag(key: 'is_active' | 'is_fallback'): Promise<void> {
    const playlist = this.playlist();
    if (!playlist) return;
    try {
      await this.api.updatePlaylist(playlist.id, { [key]: !playlist[key] });
      // Keep unsaved settings and rules on screen.
      this.playlist.set({ ...playlist, [key]: !playlist[key] });
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected select(index: number, event: MouseEvent | { shiftKey?: boolean }): void {
    const id = this.tracks()[index].id;
    const next = new Set(this.selected());
    if (event.shiftKey) {
      const [start, end] = [Math.min(this.anchor, index), Math.max(this.anchor, index)];
      for (const row of this.tracks().slice(start, end + 1)) next.add(row.id);
    } else {
      if (next.has(id)) next.delete(id);
      else next.add(id);
      this.anchor = index;
    }
    this.selected.set(next);
  }

  protected menu(track: Track, index: number): RowAction[] {
    const actions: RowAction[] = [
      { label: 'Play next', icon: 'lucideListStart', run: () => void this.queue(track) },
      { label: 'Edit tags', icon: 'lucidePencil', run: () => (this.editing.set(track), this.editorOpen.set(true)) },
    ];
    if (this.canReorder()) {
      actions.push(
        { label: 'Move up', icon: 'lucideArrowUp', disabled: index === 0, run: () => void this.move(index, index - 1) },
        { label: 'Move down', icon: 'lucideArrowDown', disabled: index >= this.tracks().length - 1, run: () => void this.move(index, index + 1) },
      );
    }
    if (!this.smart()) {
      actions.push({ label: 'Remove from playlist', icon: 'lucideTrash2', destructive: true, run: () => void this.remove([track.id]) });
    }
    return actions;
  }

  protected drop(event: CdkDragDrop<unknown>): void {
    void this.move(event.previousIndex, event.currentIndex);
  }

  private async move(from: number, to: number): Promise<void> {
    if (from === to || !this.canReorder()) return;
    const rows = [...this.tracks()];
    const track = rows[from];
    moveItemInArray(rows, from, to);
    this.tracks.set(rows);
    try {
      await this.api.movePlaylistTrack(this.id(), track.id, to);
    } catch (err) {
      toast.error(errorMessage(err));
      await this.loadTracks();
    }
  }

  protected async remove(ids: number[] = [...this.selected()]): Promise<void> {
    try {
      await this.api.removeFromPlaylist(this.id(), ids);
      toast.success(`Removed ${plural(ids.length, 'track')}`);
      await this.loadTracks();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  private async queue(track: Track): Promise<void> {
    try {
      await this.api.queueTrack(track.id);
      toast.success(`“${track.title}” will play next`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
}
