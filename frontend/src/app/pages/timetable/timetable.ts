import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCircleAlert,
  lucideCopy,
  lucidePencil,
  lucidePlus,
  lucideRadio,
  lucideTrash2,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { Api, errorMessage } from '../../core/api';
import { clockTime, plural } from '../../core/format';
import type { JingleGroup, Playlist, Timetable as Schedule, TimetableEntry } from '../../core/models';
import { Confirm } from '../../shared/confirm';
import { RowAction, RowMenu } from '../../shared/kit';
import { NameDialog } from '../../shared/name-dialog';
import { Block, DAY, DAY_NAMES, STEP, WEEK, gaps, layoutDay, snap } from './schedule';

interface Drag {
  mode: 'create' | 'move' | 'start' | 'end';
  pointer: number;
  index: number;
  /** For a move, where in the block it was grabbed; for a create, the anchor minute. */
  offset: number;
  original: TimetableEntry;
  draft: TimetableEntry;
  moved: boolean;
}

interface EditorState {
  index: number;
  playlist_id: number;
  day_of_week: number;
  start: string;
  end: string;
  jingle_group_id: number;
  jingle_interval: number;
  id: number;
}

const toMinutes = (value: string) => {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
};

@Component({
  selector: 'app-timetable',
  imports: [
    NgIcon, HlmAlertImports, HlmBadgeImports, HlmButtonImports, HlmCheckboxImports, HlmDialogImports, HlmInputImports,
    HlmSelectImports, HlmSkeletonImports, Confirm, NameDialog, RowMenu,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideCopy, lucidePencil, lucidePlus, lucideRadio, lucideTrash2 })],
  host: {
    class: 'flex flex-col gap-4',
    '(document:pointermove)': 'onPointerMove($event)',
    '(document:pointerup)': 'onPointerUp($event)',
    '(document:pointercancel)': 'drag.set(null)',
    '(document:keydown.escape)': 'drag.set(null)',
  },
  templateUrl: './timetable.html',
})
export class Timetable {
  private readonly api = inject(Api);

  protected readonly clock = clockTime;
  protected readonly plural = plural;
  protected readonly dayNames = DAY_NAMES;
  protected readonly week = WEEK;
  protected readonly hours = Array.from({ length: 24 }, (_, i) => i);

  protected readonly schedules = signal<Schedule[] | null>(null);
  protected readonly viewing = signal(0);
  protected readonly current = computed(() => this.schedules()?.find((s) => s.id === this.viewing()) ?? null);
  protected readonly entries = signal<TimetableEntry[]>([]);
  protected readonly playlists = signal<Playlist[]>([]);
  protected readonly groups = signal<JingleGroup[]>([]);
  private readonly timezone = signal('');
  private readonly clockTick = signal(Date.now());

  protected readonly scheduleLabel = (id: number) => this.schedules()?.find((s) => s.id === id)?.name ?? '';
  protected readonly playlistLabel = (id: number) => this.playlists().find((p) => p.id === id)?.name ?? 'Choose a playlist';
  protected readonly groupLabel = (id: number) => (id ? (this.groups().find((g) => g.id === id)?.name ?? '') : 'Playlist default');
  protected readonly dayLabel = (day: number) => DAY_NAMES[day];

  /** Weekday and minute of "now" in the server's time zone. */
  protected readonly now = computed(() => {
    const date = new Date(this.clockTick());
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: this.timezone() || undefined, weekday: 'long', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
      }).formatToParts(date);
      const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
      return { day: DAY_NAMES.indexOf(value('weekday')), minute: Number(value('hour')) * 60 + Number(value('minute')) };
    } catch {
      return { day: date.getDay(), minute: date.getHours() * 60 + date.getMinutes() };
    }
  });

  // Narrow screens show one day at a time.
  private readonly narrowQuery = matchMedia('(width < 56rem)');
  protected readonly narrow = signal(this.narrowQuery.matches);
  protected readonly day = signal(new Date().getDay());
  protected readonly shownDays = computed(() => (this.narrow() ? [this.day()] : WEEK));

  protected readonly drag = signal<Drag | null>(null);
  /** The entries as drawn, including a block being dragged. */
  private readonly drawn = computed(() => {
    const drag = this.drag();
    const entries = this.entries();
    if (!drag) return entries;
    if (drag.mode === 'create') return [...entries, drag.draft];
    return entries.map((e, i) => (i === drag.index ? drag.draft : e));
  });
  protected readonly columns = computed(() => {
    const entries = this.drawn();
    return this.shownDays().map((day) => {
      const blocks = layoutDay(entries, day);
      return { day, blocks, gaps: gaps(blocks) };
    });
  });
  protected readonly warnings = computed(() => {
    const out: string[] = [];
    const entries = this.entries();
    if (!entries.length) return out;
    let uncovered = 0;
    const overlapping = new Set<string>();
    for (const day of WEEK) {
      const blocks = layoutDay(entries, day);
      uncovered += gaps(blocks).reduce((sum, g) => sum + g.end - g.start, 0);
      if (blocks.some((b) => b.lanes > 1)) overlapping.add(DAY_NAMES[day]);
    }
    if (overlapping.size) out.push(`Blocks overlap on ${[...overlapping].join(', ')}. The one that starts first wins.`);
    if (uncovered) {
      const fallback = this.playlists().find((p) => p.is_fallback);
      const hours = Math.round((uncovered / 60) * 10) / 10;
      out.push(`${hours} hours a week have nothing scheduled. ${fallback ? `“${fallback.name}” fills them.` : 'The station is silent then, so consider setting a fallback playlist.'}`);
    }
    return out;
  });
  protected readonly pinned = computed(() => this.playlists().find((p) => p.is_active) ?? null);

  protected readonly editorOpen = signal(false);
  protected readonly edit = signal<EditorState>({ index: -1, id: 0, playlist_id: 0, day_of_week: 1, start: '09:00', end: '10:00', jingle_group_id: 0, jingle_interval: -1 });
  protected readonly editError = computed(() => {
    const e = this.edit();
    if (!e.playlist_id) return 'Choose a playlist.';
    if (!e.start || !e.end) return 'Set a start and end time.';
    if (toMinutes(e.start) >= (toMinutes(e.end) || DAY)) return 'The end must be after the start. Use 00:00 to end at midnight.';
    return '';
  });

  protected readonly copyOpen = signal(false);
  protected readonly copyFrom = signal(1);
  protected readonly copyTo = signal<ReadonlySet<number>>(new Set());

  protected readonly nameOpen = signal(false);
  protected readonly nameAction = signal<'new' | 'duplicate' | 'rename'>('new');
  protected readonly nameValue = computed(() => {
    const name = this.current()?.name ?? '';
    return { new: '', duplicate: `${name} copy`, rename: name }[this.nameAction()];
  });
  protected readonly deleteOpen = signal(false);

  private saveChain: Promise<void> = Promise.resolve();
  private version = 0;

  constructor() {
    const timer = setInterval(() => this.clockTick.set(Date.now()), 30_000);
    const resize = () => this.narrow.set(this.narrowQuery.matches);
    this.narrowQuery.addEventListener('change', resize);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(timer);
      this.narrowQuery.removeEventListener('change', resize);
    });
    void this.load();
  }

  private async load(select?: number): Promise<void> {
    try {
      const [schedules, playlists, groups, config] = await Promise.all([
        this.api.timetables(), this.api.playlists(), this.api.jingleGroups(), this.api.config(),
      ]);
      this.timezone.set(config.server.timezone);
      this.day.set(this.now().day);
      this.playlists.set(playlists);
      this.groups.set(groups);
      this.schedules.set(schedules);
      const wanted = select ?? this.viewing();
      const next = schedules.find((s) => s.id === wanted) ?? schedules.find((s) => s.is_active) ?? schedules[0];
      if (next) await this.show(next.id);
    } catch (err) {
      toast.error(errorMessage(err));
      this.schedules.update((s) => s ?? []);
    }
  }

  protected async show(id: number): Promise<void> {
    await this.saveChain;
    this.viewing.set(id);
    this.entries.set([]);
    try {
      const entries = await this.api.timetableEntries(id);
      if (this.viewing() === id) this.entries.set(entries ?? []);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  /** Applies a change at once and saves it. Saves run one after another so an older one cannot win. */
  private commit(entries: TimetableEntry[]): void {
    const id = this.viewing();
    const version = ++this.version;
    this.entries.set(entries);
    this.saveChain = this.saveChain.then(async () => {
      try {
        const saved = await this.api.saveTimetableEntries(id, entries);
        if (version === this.version && this.viewing() === id) this.entries.set(saved ?? []);
      } catch (err) {
        toast.error(errorMessage(err));
        if (version === this.version) this.entries.set((await this.api.timetableEntries(id).catch(() => [])) ?? []);
      }
    });
  }

  protected colour(playlistId: number): string {
    return `var(--chart-${(playlistId % 5) + 1})`;
  }

  // --- Pointer ---------------------------------------------------------------

  private minuteAt(column: Element, clientY: number): number {
    const box = column.getBoundingClientRect();
    return Math.max(0, Math.min(DAY, ((clientY - box.top) / box.height) * DAY));
  }

  protected startCreate(event: PointerEvent, day: number): void {
    if (event.button !== 0 || event.target !== event.currentTarget) return;
    const minute = Math.min(DAY - STEP, Math.floor(this.minuteAt(event.currentTarget as Element, event.clientY) / STEP) * STEP);
    const draft: TimetableEntry = {
      id: 0, playlist_id: 0, day_of_week: day, start_minute: minute, end_minute: Math.min(DAY, minute + 60), jingle_group_id: 0, jingle_interval: -1,
    };
    // A finger scrolls the grid, so a tap just opens a one-hour block.
    if (event.pointerType === 'touch') return;
    event.preventDefault();
    this.drag.set({ mode: 'create', pointer: event.pointerId, index: this.entries().length, offset: minute, original: draft, draft, moved: false });
  }

  protected tapCreate(event: MouseEvent, day: number): void {
    if (event.target !== event.currentTarget || (event as PointerEvent).pointerType !== 'touch') return;
    const start = Math.min(DAY - 60, Math.floor(this.minuteAt(event.currentTarget as Element, event.clientY) / 60) * 60);
    this.openEditor(-1, { day_of_week: day, start_minute: start, end_minute: start + 60 });
  }

  protected startDrag(event: PointerEvent, block: Block, mode: 'move' | 'start' | 'end'): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const column = (event.currentTarget as Element).closest('[data-day]')!;
    this.drag.set({
      mode, pointer: event.pointerId, index: block.index, original: block.entry, draft: block.entry, moved: false,
      offset: this.minuteAt(column, event.clientY) - block.entry.start_minute,
    });
  }

  protected onPointerMove(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag || drag.pointer !== event.pointerId) return;
    const under = document.elementFromPoint(event.clientX, event.clientY)?.closest('[data-day]');
    const column = under ?? document.querySelector(`[data-day="${drag.draft.day_of_week}"]`);
    if (!column) return;
    const minute = this.minuteAt(column, event.clientY);
    const o = drag.original;
    const draft = { ...drag.draft };
    if (drag.mode === 'move') {
      const length = o.end_minute - o.start_minute;
      draft.start_minute = Math.max(0, Math.min(DAY - length, snap(minute - drag.offset)));
      draft.end_minute = draft.start_minute + length;
      draft.day_of_week = Number(column.getAttribute('data-day'));
    } else if (drag.mode === 'start') {
      draft.start_minute = Math.max(0, Math.min(o.end_minute - STEP, snap(minute)));
    } else if (drag.mode === 'end') {
      draft.end_minute = Math.min(DAY, Math.max(o.start_minute + STEP, snap(minute)));
    } else {
      draft.start_minute = Math.min(drag.offset, Math.floor(minute / STEP) * STEP);
      draft.end_minute = Math.max(drag.offset + STEP, Math.ceil(minute / STEP) * STEP);
    }
    const moved = drag.moved || draft.start_minute !== o.start_minute || draft.end_minute !== o.end_minute || draft.day_of_week !== o.day_of_week;
    this.drag.set({ ...drag, draft, moved });
  }

  protected onPointerUp(event: PointerEvent): void {
    const drag = this.drag();
    if (!drag || drag.pointer !== event.pointerId) return;
    this.drag.set(null);
    if (drag.mode === 'create') {
      // A plain click makes an hour; a drag makes what was drawn.
      this.openEditor(-1, drag.draft);
    } else if (drag.moved) {
      this.commit(this.entries().map((e, i) => (i === drag.index ? drag.draft : e)));
    } else {
      this.openEditor(drag.index);
    }
  }

  // --- Keyboard --------------------------------------------------------------

  protected onBlockKey(event: KeyboardEvent, block: Block): void {
    const e = { ...block.entry };
    const length = e.end_minute - e.start_minute;
    if (event.key === 'Enter' || event.key === ' ') {
      this.openEditor(block.index);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      this.commit(this.entries().filter((_, i) => i !== block.index));
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const by = event.key === 'ArrowUp' ? -STEP : STEP;
      if (event.shiftKey) e.end_minute = Math.min(DAY, Math.max(e.start_minute + STEP, e.end_minute + by));
      else {
        e.start_minute = Math.max(0, Math.min(DAY - length, e.start_minute + by));
        e.end_minute = e.start_minute + length;
      }
      this.commitAndFocus(block.index, e);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const at = WEEK.indexOf(e.day_of_week) + (event.key === 'ArrowLeft' ? -1 : 1);
      if (at >= 0 && at < 7) {
        e.day_of_week = WEEK[at];
        if (this.narrow()) this.day.set(e.day_of_week);
        this.commitAndFocus(block.index, e);
      }
    } else return;
    event.preventDefault();
  }

  private commitAndFocus(index: number, entry: TimetableEntry): void {
    this.commit(this.entries().map((e, i) => (i === index ? entry : e)));
    // Saving replaces the rows, so find the block again by what it is.
    void this.saveChain.then(() =>
      setTimeout(() =>
        document.querySelector<HTMLElement>(`[data-block="${entry.day_of_week}-${entry.start_minute}-${entry.playlist_id}"]`)?.focus(),
      ),
    );
  }

  // --- Editor ----------------------------------------------------------------

  protected openEditor(index: number, draft?: Partial<TimetableEntry>): void {
    if (!this.playlists().length) {
      toast.error('Make a playlist first');
      return;
    }
    const day = this.narrow() ? this.day() : 1;
    const e = { id: 0, playlist_id: 0, day_of_week: day, start_minute: 540, end_minute: 600, jingle_group_id: 0, jingle_interval: -1, ...(index >= 0 ? this.entries()[index] : draft) };
    this.edit.set({
      index, id: e.id, playlist_id: e.playlist_id, day_of_week: e.day_of_week,
      start: clockTime(e.start_minute), end: clockTime(e.end_minute % DAY),
      jingle_group_id: e.jingle_group_id, jingle_interval: e.jingle_interval,
    });
    this.editorOpen.set(true);
  }

  protected patch(changes: Partial<EditorState>): void {
    this.edit.update((e) => ({ ...e, ...changes }));
  }

  protected interval(value: string): void {
    const n = Number(value);
    this.patch({ jingle_interval: value.trim() === '' || !Number.isFinite(n) ? -1 : Math.max(0, Math.trunc(n)) });
  }

  protected saveBlock(event: Event): void {
    event.preventDefault();
    if (this.editError()) return;
    const e = this.edit();
    const entry: TimetableEntry = {
      id: e.id, playlist_id: e.playlist_id, day_of_week: e.day_of_week,
      start_minute: toMinutes(e.start), end_minute: toMinutes(e.end) || DAY,
      jingle_group_id: e.jingle_group_id, jingle_interval: e.jingle_interval,
    };
    this.commit(e.index >= 0 ? this.entries().map((old, i) => (i === e.index ? entry : old)) : [...this.entries(), entry]);
    this.editorOpen.set(false);
  }

  protected removeBlock(): void {
    const index = this.edit().index;
    this.commit(this.entries().filter((_, i) => i !== index));
    this.editorOpen.set(false);
  }

  // --- Copy day --------------------------------------------------------------

  protected openCopy(): void {
    this.copyFrom.set(this.narrow() ? this.day() : 1);
    this.copyTo.set(new Set());
    this.copyOpen.set(true);
  }

  protected toggleCopy(day: number, on: boolean): void {
    this.copyTo.update((set) => {
      const next = new Set(set);
      if (on) next.add(day);
      else next.delete(day);
      return next;
    });
  }

  protected copyDay(): void {
    const from = this.copyFrom();
    const targets = [...this.copyTo()].filter((d) => d !== from);
    const source = this.entries().filter((e) => e.day_of_week === from);
    this.commit([
      ...this.entries().filter((e) => !targets.includes(e.day_of_week)),
      ...targets.flatMap((day) => source.map((e) => ({ ...e, id: 0, day_of_week: day }))),
    ]);
    this.copyOpen.set(false);
    toast.success(`Copied ${DAY_NAMES[from]} to ${plural(targets.length, 'day')}`);
  }

  // --- Schedules -------------------------------------------------------------

  protected scheduleActions(): RowAction[] {
    const current = this.current();
    const ask = (action: 'new' | 'duplicate' | 'rename') => () => (this.nameAction.set(action), this.nameOpen.set(true));
    return [
      { label: 'New empty schedule', icon: 'lucidePlus', run: ask('new') },
      { label: 'Duplicate', icon: 'lucideCopy', run: ask('duplicate') },
      { label: 'Rename', icon: 'lucidePencil', run: ask('rename') },
      { label: 'Delete', icon: 'lucideTrash2', destructive: true, disabled: !current || current.is_active, run: () => this.deleteOpen.set(true) },
    ];
  }

  protected async submitName(name: string): Promise<void> {
    try {
      const action = this.nameAction();
      if (action === 'rename') {
        await this.api.renameTimetable(this.viewing(), name);
        await this.load();
      } else {
        const created = await this.api.createTimetable(name, action === 'duplicate' ? this.viewing() : 0);
        await this.load(created.id);
        toast.success('Schedule created. It is not on air until you make it live.');
      }
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async makeLive(): Promise<void> {
    try {
      await this.saveChain;
      await this.api.activateTimetable(this.viewing());
      toast.success(`“${this.current()?.name}” is now live`);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async deleteSchedule(): Promise<void> {
    try {
      await this.api.deleteTimetable(this.viewing());
      this.viewing.set(0);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
}
