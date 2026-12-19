import { CdkVirtualScrollViewport, ScrollingModule } from '@angular/cdk/scrolling';
import { Component, computed, effect, inject, input, linkedSignal, signal, untracked, viewChild, ElementRef } from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDown,
  lucideArrowUp,
  lucideCircleAlert,
  lucideListPlus,
  lucideListStart,
  lucidePencil,
  lucideSlidersHorizontal,
  lucideTrash2,
  lucideUpload,
  lucideX,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { Api, errorMessage } from '../../core/api';
import { formatDuration, plural } from '../../core/format';
import type { AlbumRow, ArtistRow, GenreRow, LibraryIssue, Selection, Track, TrackQuery } from '../../core/models';
import { AddToPlaylist } from '../../shared/add-to-playlist';
import { Artwork } from '../../shared/artwork';
import { BulkEdit } from '../../shared/bulk-edit';
import { Confirm } from '../../shared/confirm';
import { Empty, Search } from '../../shared/kit';
import { TrackEditor } from '../../shared/track-editor';
import { Uploader } from '../../shared/uploader';

type View = 'tracks' | 'artists' | 'albums' | 'genres' | 'health';

const PAGE = 100;

const ISSUES: { key: LibraryIssue; label: string; text: string }[] = [
  { key: 'duplicates', label: 'Duplicates', text: 'Same title and artist more than once' },
  { key: 'no_artwork', label: 'No artwork', text: 'Shown with a placeholder on air' },
  { key: 'no_artist', label: 'No artist', text: 'Artist separation cannot work on these' },
  { key: 'no_album', label: 'No album', text: 'Missing from the album view' },
  { key: 'no_genre', label: 'No genre', text: 'Smart playlists by genre skip these' },
  { key: 'no_year', label: 'No year', text: 'Smart playlists by year skip these' },
  { key: 'never_played', label: 'Never played', text: 'Not yet heard on air' },
];

const COLUMNS = [
  { key: 'title', label: 'Title', className: '' },
  { key: 'artist', label: 'Artist', className: 'hidden @2xl/main:block' },
  { key: 'album', label: 'Album', className: 'hidden @4xl/main:block' },
  { key: 'genre', label: 'Genre', className: 'hidden @6xl/main:block' },
  { key: 'year', label: 'Year', className: 'hidden @3xl/main:block text-end' },
  { key: 'duration', label: 'Time', className: 'text-end' },
];

const EMPTY_FILTERS = { yearMin: '', yearMax: '', durationMin: '', durationMax: '', addedFrom: '', addedTo: '' };

@Component({
  selector: 'app-library',
  imports: [
    ScrollingModule, NgIcon, HlmBadgeImports, HlmButtonImports, HlmCardImports, HlmInputImports, HlmSpinnerImports,
    HlmTabsImports, AddToPlaylist, Artwork, BulkEdit, Confirm, Empty, Search, TrackEditor, Uploader,
  ],
  providers: [
    provideIcons({
      lucideArrowDown, lucideArrowUp, lucideCircleAlert, lucideListPlus, lucideListStart, lucidePencil,
      lucideSlidersHorizontal, lucideTrash2, lucideUpload, lucideX,
    }),
  ],
  host: { '(document:keydown)': 'onKey($event)', class: 'flex flex-col gap-3' },
  templateUrl: './library.html',
})
export class Library {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly viewport = viewChild(CdkVirtualScrollViewport);
  private readonly searchBox = viewChild('searchBox', { read: ElementRef });

  // From the address bar.
  readonly view = input<View | undefined>();
  readonly artist = input<string>();
  readonly album = input<string>();
  readonly genre = input<string>();
  readonly issue = input<string>();
  readonly upload = input<string>();

  protected readonly formatDuration = formatDuration;
  protected readonly plural = plural;
  protected readonly columns = COLUMNS;
  protected readonly issues = ISSUES;

  protected readonly mode = computed<View>(() => this.view() ?? 'tracks');
  protected readonly q = signal('');
  protected readonly filters = signal(EMPTY_FILTERS);
  protected readonly showFilters = signal(false);
  protected readonly showUpload = linkedSignal(() => !!this.upload());
  protected readonly sort = signal('date_added');
  protected readonly dir = signal<'asc' | 'desc'>('desc');

  private readonly query = computed<TrackQuery>(() => {
    const f = this.filters();
    const number = (value: string) => (value.trim() === '' || !Number.isFinite(Number(value)) ? null : Math.trunc(Number(value)));
    return {
      q: this.q().trim(),
      artist: this.artist() ?? '',
      album: this.album() ?? '',
      genre: this.genre() ?? '',
      issue: this.issue() ?? '',
      year_min: number(f.yearMin),
      year_max: number(f.yearMax),
      duration_min: number(f.durationMin),
      duration_max: number(f.durationMax),
      added_from: f.addedFrom,
      added_to: f.addedTo,
      // Duplicates are only useful side by side.
      sort: this.issue() === 'duplicates' && this.sort() === 'date_added' ? 'title' : this.sort(),
      dir: this.issue() === 'duplicates' && this.sort() === 'date_added' ? 'asc' : this.dir(),
    };
  });

  protected readonly chips = computed(() => {
    const out: { key: string; label: string }[] = [];
    const f = this.filters();
    if (this.artist()) out.push({ key: 'artist', label: `Artist: ${this.artist()}` });
    if (this.album()) out.push({ key: 'album', label: `Album: ${this.album()}` });
    if (this.genre()) out.push({ key: 'genre', label: `Genre: ${this.genre()}` });
    const issue = ISSUES.find((i) => i.key === this.issue());
    if (issue) out.push({ key: 'issue', label: issue.label });
    if (f.yearMin || f.yearMax) out.push({ key: 'year', label: `Year ${f.yearMin || '…'} to ${f.yearMax || '…'}` });
    if (f.durationMin || f.durationMax) out.push({ key: 'duration', label: `${f.durationMin || '0'} to ${f.durationMax || 'any'} seconds` });
    if (f.addedFrom || f.addedTo) out.push({ key: 'added', label: `Added ${f.addedFrom || '…'} to ${f.addedTo || '…'}` });
    return out;
  });
  protected readonly filtered = computed(() => this.chips().length > 0 || !!this.q().trim());

  protected readonly tracks = signal<Track[]>([]);
  protected readonly artists = signal<ArtistRow[]>([]);
  protected readonly albums = signal<AlbumRow[]>([]);
  protected readonly genres = signal<GenreRow[]>([]);
  protected readonly health = signal<Record<string, number> | null>(null);
  protected readonly total = signal(0);
  protected readonly loading = signal(true);
  private generation = 0;

  protected readonly selected = signal<ReadonlySet<number>>(new Set());
  protected readonly allMatching = signal(false);
  protected readonly cursor = signal(-1);
  private anchor = 0;
  protected readonly selectedCount = computed(() => (this.allMatching() ? this.total() : this.selected().size));
  private readonly selection = computed<Selection>(() =>
    this.allMatching() ? { filter: this.query() } : { track_ids: [...this.selected()] },
  );

  protected readonly editing = signal<Track | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly addOpen = signal(false);
  protected readonly bulkOpen = signal(false);
  protected readonly deleteOpen = signal(false);
  protected readonly actionSelection = signal<Selection | null>(null);
  protected readonly actionCount = signal(0);

  protected readonly countText = computed(() => {
    const mode = this.mode();
    if (mode === 'health') return 'Things worth tidying up';
    return plural(this.total(), mode.slice(0, -1));
  });

  constructor() {
    effect((onCleanup) => {
      this.mode();
      this.query();
      const timer = setTimeout(() => void untracked(() => this.reload()), 200);
      onCleanup(() => clearTimeout(timer));
    });
  }

  protected async reload(): Promise<void> {
    ++this.generation;
    this.selected.set(new Set());
    this.allMatching.set(false);
    this.cursor.set(-1);
    this.anchor = 0;
    this.tracks.set([]);
    this.artists.set([]);
    this.albums.set([]);
    this.genres.set([]);
    this.total.set(0);
    this.loading.set(false);
    this.viewport()?.scrollToOffset(0);
    await this.loadMore();
  }

  protected async loadMore(): Promise<void> {
    if (this.loading()) return;
    const mode = this.mode();
    const offset = { tracks: this.tracks, artists: this.artists, albums: this.albums, genres: this.genres, health: null }[mode]?.().length ?? 0;
    if (offset > 0 && offset >= this.total()) return;
    const generation = this.generation;
    const current = () => generation === this.generation;
    const q = this.q().trim();
    this.loading.set(true);
    try {
      if (mode === 'health') {
        const health = await this.api.health();
        if (current()) this.health.set(health);
      } else if (mode === 'artists') {
        const data = await this.api.artists(q, offset);
        if (!current()) return;
        this.artists.update((rows) => [...rows, ...data.artists]);
        this.total.set(data.total);
      } else if (mode === 'albums') {
        const data = await this.api.albums(q, offset);
        if (!current()) return;
        this.albums.update((rows) => [...rows, ...data.albums]);
        this.total.set(data.total);
      } else if (mode === 'genres') {
        const data = await this.api.genres(q, offset);
        if (!current()) return;
        this.genres.update((rows) => [...rows, ...data.genres]);
        this.total.set(data.total);
      } else {
        const data = await this.api.tracks({ ...this.query(), limit: PAGE, offset });
        if (!current()) return;
        this.tracks.update((rows) => [...rows, ...(data.tracks ?? [])]);
        this.total.set(data.total);
      }
    } catch (err) {
      if (current()) toast.error(errorMessage(err));
    } finally {
      if (current()) this.loading.set(false);
    }
  }

  protected onScrolledIndex(index: number): void {
    if (index + 30 >= this.tracks().length) void this.loadMore();
  }

  protected setView(view: string): void {
    this.q.set('');
    void this.router.navigate(['/library'], { queryParams: view === 'tracks' ? {} : { view } });
  }

  protected browse(params: Record<string, string>): void {
    this.q.set('');
    void this.router.navigate(['/library'], { queryParams: params });
  }

  protected setFilter(key: keyof typeof EMPTY_FILTERS, value: string): void {
    this.filters.update((f) => ({ ...f, [key]: value }));
  }

  protected clearChip(key: string): void {
    if (key === 'year') this.filters.update((f) => ({ ...f, yearMin: '', yearMax: '' }));
    else if (key === 'duration') this.filters.update((f) => ({ ...f, durationMin: '', durationMax: '' }));
    else if (key === 'added') this.filters.update((f) => ({ ...f, addedFrom: '', addedTo: '' }));
    else void this.router.navigate(['/library'], { queryParams: { [key]: null }, queryParamsHandling: 'merge' });
  }

  protected toggleSort(key: string): void {
    if (this.sort() === key) this.dir.update((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      this.sort.set(key);
      this.dir.set('asc');
    }
  }

  protected isSelected(id: number): boolean {
    return this.allMatching() || this.selected().has(id);
  }

  protected onRow(index: number, event: MouseEvent): void {
    const track = this.tracks()[index];
    this.cursor.set(index);
    if (event.shiftKey) {
      const [start, end] = [Math.min(this.anchor, index), Math.max(this.anchor, index)];
      const next = new Set(this.selected());
      for (const row of this.tracks().slice(start, end + 1)) next.add(row.id);
      this.selected.set(next);
      this.allMatching.set(false);
    } else if (event.metaKey || event.ctrlKey) {
      this.toggle(index);
    } else {
      this.anchor = index;
      this.selected.set(new Set([track.id]));
      this.allMatching.set(false);
      this.edit(track);
    }
  }

  protected toggle(index: number): void {
    const track = this.tracks()[index];
    if (!track) return;
    // Unticking one row of "everything" leaves the other loaded rows ticked.
    const next = new Set(this.allMatching() ? this.tracks().map((t) => t.id) : this.selected());
    if (next.has(track.id)) next.delete(track.id);
    else next.add(track.id);
    this.selected.set(next);
    this.allMatching.set(false);
    this.anchor = index;
  }

  protected edit(track: Track): void {
    this.editing.set(track);
    this.editorOpen.set(true);
  }

  protected clearSelection(): void {
    this.selected.set(new Set());
    this.allMatching.set(false);
  }

  protected onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (this.mode() !== 'tracks' || event.defaultPrevented) return;
    // Leave keys alone while typing, in a dialog or menu, or on a button.
    if (target?.closest('input, textarea, select, button, a, [role="dialog"], [role="menu"]')) return;
    if (event.key === '/') {
      event.preventDefault();
      (this.searchBox()?.nativeElement as HTMLElement | undefined)?.querySelector('input')?.focus();
      return;
    }
    const tracks = this.tracks();
    if (!tracks.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const current = this.cursor();
      const next =
        current < 0
          ? event.key === 'ArrowDown'
            ? 0
            : tracks.length - 1
          : Math.max(0, Math.min(tracks.length - 1, current + (event.key === 'ArrowDown' ? 1 : -1)));
      this.cursor.set(next);
      this.viewport()?.scrollToIndex(Math.max(0, next - 3));
    } else if (event.key === ' ') {
      event.preventDefault();
      if (this.cursor() >= 0) this.toggle(this.cursor());
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const track = tracks[this.cursor()];
      if (track) this.edit(track);
    } else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      this.allMatching.set(true);
    } else if (event.key === 'Escape') {
      this.clearSelection();
    }
  }

  protected addSelected(everything = false): void {
    this.actionSelection.set(everything ? { filter: this.query() } : this.selection());
    this.actionCount.set(everything ? this.total() : this.selectedCount());
    this.addOpen.set(true);
  }

  protected editSelected(): void {
    this.actionSelection.set(this.selection());
    this.actionCount.set(this.selectedCount());
    this.bulkOpen.set(true);
  }

  protected deleteSelected(): void {
    this.actionSelection.set(this.selection());
    this.actionCount.set(this.selectedCount());
    this.deleteOpen.set(true);
  }

  protected async confirmDelete(): Promise<void> {
    const selection = this.actionSelection();
    if (!selection) return;
    try {
      const result = await this.api.bulkDelete(selection);
      toast.success(`Deleted ${plural(result.deleted, 'track')}`);
      await this.reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async playNext(): Promise<void> {
    // Queued last-first at the front, so they play in the order shown.
    const ids = this.tracks().filter((t) => this.isSelected(t.id)).map((t) => t.id).slice(0, 20);
    try {
      for (const id of ids) await this.api.queueTrack(id);
      toast.success(`${plural(ids.length, 'track')} queued`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected onSaved(updated: Track): void {
    this.tracks.update((rows) => rows.map((t) => (t.id === updated.id ? { ...t, ...updated } : t)));
    this.editing.set(updated);
  }

  protected onDeleted(id: number): void {
    this.tracks.update((rows) => rows.filter((t) => t.id !== id));
    this.total.update((n) => Math.max(0, n - 1));
    this.selected.update((set) => new Set([...set].filter((x) => x !== id)));
  }

  protected readonly trackBy = (_: number, track: Track) => track.id;
}
