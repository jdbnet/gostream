import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideArrowDown,
  lucideArrowUp,
  lucideCalendarDays,
  lucideGripVertical,
  lucideHeadphones,
  lucideListPlus,
  lucideListStart,
  lucidePencil,
  lucidePlay,
  lucideRadio,
  lucideSkipForward,
  lucideTrash2,
  lucideTrendingUp,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { Api, errorMessage } from '../../core/api';
import { formatDuration, formatSpan, formatTime, plural } from '../../core/format';
import { Live } from '../../core/live';
import type { HistoryEntry, ItemSource, ListenerReport, OnAirReason, QueueItem, Selection, Track } from '../../core/models';
import { AddToPlaylist } from '../../shared/add-to-playlist';
import { Artwork } from '../../shared/artwork';
import { Empty, RowAction, RowMenu, Sparkline, StatCard, Status } from '../../shared/kit';
import { TrackEditor } from '../../shared/track-editor';

const SOURCES: Record<ItemSource, string> = {
  auto: '',
  request: 'Queued by you',
  listener: 'Listener request',
  jingle: 'Jingle',
  ident: 'Top of the hour',
};

const REASONS: Record<OnAirReason, string> = {
  pinned: 'Pinned playlist',
  timetable: 'From the timetable',
  fallback: 'Fallback playlist',
  none: 'Nothing scheduled',
};

@Component({
  selector: 'app-on-air',
  imports: [
    RouterLink, NgIcon, CdkDropList, CdkDrag, CdkDragHandle, HlmAlertImports, HlmBadgeImports, HlmButtonImports,
    HlmCardImports, HlmProgressImports, HlmSkeletonImports, AddToPlaylist, Artwork, Empty, RowMenu, Sparkline,
    StatCard, Status, TrackEditor,
  ],
  providers: [
    provideIcons({
      lucideArrowDown, lucideArrowUp, lucideCalendarDays, lucideGripVertical, lucideHeadphones, lucideListPlus,
      lucideListStart, lucidePencil, lucidePlay, lucideRadio, lucideSkipForward, lucideTrash2, lucideTrendingUp,
    }),
  ],
  host: { class: 'flex flex-col gap-4 lg:gap-6' },
  templateUrl: './on-air.html',
})
export class OnAir {
  private readonly api = inject(Api);
  protected readonly live = inject(Live);
  protected readonly formatDuration = formatDuration;
  protected readonly formatTime = formatTime;

  protected readonly status = this.live.status;
  protected readonly current = computed(() => this.status()?.current ?? null);
  /** Follows the server, but can be reordered at once while a move is being saved. */
  protected readonly queue = linkedSignal(() => this.status()?.queue ?? []);

  protected readonly progress = computed(() => {
    const total = this.current()?.duration_seconds ?? 0;
    return total ? Math.min(100, (this.live.elapsed() / total) * 100) : 0;
  });
  protected readonly remaining = computed(() => Math.max(0, (this.current()?.duration_seconds ?? 0) - this.live.elapsed()));
  /** When each queued item is expected to start. */
  protected readonly startTimes = computed(() => {
    const current = this.current();
    let at = current ? Date.parse(current.started_at) + current.duration_seconds * 1000 : 0;
    return this.queue().map((item) => {
      const start = at ? formatTime(at) : '';
      const length = item.track?.duration_seconds ?? item.jingle?.duration_seconds ?? 0;
      at = at && length ? at + length * 1000 : 0;
      return start;
    });
  });
  protected readonly queueLength = computed(() => {
    const seconds = this.queue().reduce((sum, i) => sum + (i.track?.duration_seconds ?? i.jingle?.duration_seconds ?? 0), 0);
    return `${plural(this.queue().length, 'item')}, about ${formatSpan(seconds)}`;
  });

  protected readonly reason = computed(() => REASONS[this.status()?.on_air.reason ?? 'none']);
  protected readonly nextChange = computed(() => {
    const next = this.status()?.next_change;
    if (!next) return { value: 'None', headline: 'No changes coming', detail: 'The timetable stays as it is' };
    const when = new Date(next.at);
    const today = when.toDateString() === new Date(this.live.serverNow()).toDateString();
    return {
      value: formatTime(when),
      headline: next.playlist_name ? `Then ${next.playlist_name}` : 'Then silence',
      detail: `${today ? 'Today' : when.toLocaleDateString(undefined, { weekday: 'long' })} · ${REASONS[next.reason]}`,
    };
  });

  private readonly recentLog = signal<HistoryEntry[] | null>(null);
  /** History includes the track on air; the list underneath should not. */
  protected readonly recent = computed(() => {
    const entries = this.recentLog();
    if (!entries) return null;
    return this.withoutCurrent(entries).slice(0, 8);
  });
  protected readonly audience = signal<ListenerReport | null>(null);
  protected readonly audienceValues = computed(() => this.audience()?.points.map((p) => p.listeners) ?? []);
  protected readonly audienceLabels = computed(() => this.audience()?.points.map((p) => formatTime(p.at * 1000)) ?? []);
  protected readonly average = computed(() => (this.audience()?.average ?? 0).toFixed(1));

  protected readonly editing = signal<Track | null>(null);
  protected readonly editorOpen = signal(false);
  protected readonly adding = signal<Selection | null>(null);
  protected readonly addOpen = signal(false);
  protected readonly skipping = signal(false);

  private readonly currentUid = computed(() => this.current()?.uid ?? 0);
  private recentGeneration = 0;

  constructor() {
    effect(() => {
      this.currentUid();
      untracked(() => void this.refresh());
    });
  }

  private withoutCurrent(entries: HistoryEntry[]): HistoryEntry[] {
    const current = this.current();
    const first = entries[0];
    if (!current || !first) return entries;
    const same =
      current.kind === 'jingle'
        ? first.was_jingle && first.track_id === current.jingle?.id
        : !first.was_jingle && first.track_id === current.track?.id;
    return same ? entries.slice(1) : entries;
  }

  private async refresh(): Promise<void> {
    const generation = ++this.recentGeneration;
    try {
      const [history, audience] = await Promise.all([this.api.history({ limit: 10 }), this.api.listeners(6)]);
      if (generation !== this.recentGeneration) return;
      this.recentLog.set(history.entries);
      this.audience.set(audience);
    } catch (err) {
      if (generation === this.recentGeneration) toast.error(errorMessage(err));
    }
  }

  protected title(item: QueueItem): string {
    return item.track?.title ?? item.jingle?.name ?? '';
  }

  protected subtitle(item: QueueItem): string {
    return item.track ? [item.track.artist, item.track.album].filter(Boolean).join(' · ') : 'Jingle';
  }

  protected sourceLabel(source: ItemSource): string {
    return SOURCES[source];
  }

  protected menu(item: QueueItem, index: number): RowAction[] {
    return [
      { label: 'Play now', icon: 'lucidePlay', run: () => void this.act(() => this.api.playQueued(item.uid)) },
      { label: 'Play next', icon: 'lucideListStart', disabled: index === 0, run: () => this.move(index, 0) },
      { label: 'Move up', icon: 'lucideArrowUp', disabled: index === 0, run: () => this.move(index, index - 1) },
      { label: 'Move down', icon: 'lucideArrowDown', disabled: index === this.queue().length - 1, run: () => this.move(index, index + 1) },
      { label: 'Remove', icon: 'lucideTrash2', destructive: true, run: () => void this.act(() => this.api.removeQueued(item.uid)) },
    ];
  }

  protected drop(event: CdkDragDrop<unknown>): void {
    this.move(event.previousIndex, event.currentIndex);
  }

  private move(from: number, to: number): void {
    if (from === to) return;
    const queue = [...this.queue()];
    const item = queue[from];
    moveItemInArray(queue, from, to);
    this.queue.set(queue);
    void this.act(() => this.api.moveQueued(item.uid, to));
  }

  protected async skip(): Promise<void> {
    this.skipping.set(true);
    await this.act(() => this.api.skip());
    this.skipping.set(false);
  }

  protected edit(track: Track): void {
    this.editing.set(track);
    this.editorOpen.set(true);
  }

  protected addToPlaylist(track: Track): void {
    this.adding.set({ track_ids: [track.id] });
    this.addOpen.set(true);
  }

  private async act(work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (err) {
      toast.error(errorMessage(err));
      // Put the list back to what the server says.
      this.queue.set(this.status()?.queue ?? []);
    }
  }
}
