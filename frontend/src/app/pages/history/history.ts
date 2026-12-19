import { Component, computed, effect, inject, linkedSignal, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload, lucideHeadphones, lucideListPlus, lucideMic, lucideMusic, lucideTrendingUp, lucideUsers } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import type { ColumnDef } from '@tanstack/angular-table';
import { Api, errorMessage } from '../../core/api';
import { formatDateTime, formatDay, plural } from '../../core/format';
import type { HistoryEntry, ListenerReport, Ranked, Report } from '../../core/models';
import { DataTable } from '../../shared/data-table/data-table';
import type { DataTableFeatures } from '../../shared/data-table/features';
import { Empty, Pager, Search, StatCard } from '../../shared/kit';
import { SeriesChart } from '../../shared/series-chart';

type Column<T extends object> = ColumnDef<DataTableFeatures, T, unknown>;

const KINDS: Record<string, string> = { all: 'Everything', track: 'Tracks', jingle: 'Jingles' };
const SOURCES: Record<string, string> = { auto: 'Playlist', request: 'Queued', listener: 'Listener', jingle: 'Jingle', ident: 'Ident' };
const RANGES: Record<number, string> = { 6: 'Last 6 hours', 24: 'Last 24 hours', 168: 'Last 7 days', 720: 'Last 30 days', 2160: 'Last 90 days' };
const PERIODS: Record<number, string> = { 7: 'Last 7 days', 30: 'Last 30 days', 90: 'Last 90 days', 365: 'Last year' };

@Component({
  selector: 'app-history',
  imports: [
    NgIcon, HlmBadgeImports, HlmButtonImports, HlmCardImports, HlmInputImports, HlmSelectImports, HlmTableImports,
    HlmTabsImports, DataTable, Empty, Pager, Search, SeriesChart, StatCard,
  ],
  providers: [provideIcons({ lucideDownload, lucideHeadphones, lucideListPlus, lucideMic, lucideMusic, lucideTrendingUp, lucideUsers })],
  templateUrl: './history.html',
})
export class History {
  private readonly api = inject(Api);
  protected readonly formatDateTime = formatDateTime;
  protected readonly kinds = KINDS;
  protected readonly ranges = RANGES;
  protected readonly periods = PERIODS;
  protected readonly rangeKeys = Object.keys(RANGES).map(Number);
  protected readonly periodKeys = Object.keys(PERIODS).map(Number);
  protected readonly kindLabel = (value: string) => KINDS[value];
  protected readonly rangeLabel = (value: number) => RANGES[value];
  protected readonly periodLabel = (value: number) => PERIODS[value];

  protected readonly tab = signal('log');

  // Log
  protected readonly q = signal('');
  protected readonly kind = signal('all');
  protected readonly from = signal('');
  protected readonly to = signal('');
  protected readonly pageSize = signal(50);
  private readonly filters = computed(() => ({
    q: this.q().trim(),
    kind: this.kind() === 'all' ? '' : this.kind(),
    from: this.from(),
    to: this.to(),
  }));
  protected readonly page = linkedSignal({ source: this.filters, computation: () => 0 });
  protected readonly entries = signal<HistoryEntry[] | null>(null);
  protected readonly total = signal(0);
  protected readonly csvUrl = computed(() => this.api.historyCsvUrl(this.filters()));
  private generation = 0;

  // Reports
  protected readonly days = signal(30);
  protected readonly report = signal<Report | null>(null);
  protected readonly perDay = computed(() => this.report()?.per_day.map((d) => ({ label: formatDay(d.date + 'T12:00').replace(/ \d{4}$/, ''), value: d.plays })) ?? []);
  protected readonly trackColumns: Column<Ranked>[] = [
    { accessorKey: 'title', header: 'Title' },
    { accessorKey: 'artist', header: 'Artist' },
    { accessorKey: 'plays', header: 'Plays', meta: { className: 'text-end tabular-nums' } },
  ];
  protected readonly artistColumns: Column<Ranked>[] = [
    { accessorKey: 'artist', header: 'Artist' },
    { accessorKey: 'plays', header: 'Plays', meta: { className: 'text-end tabular-nums' } },
  ];

  // Listeners
  protected readonly hours = signal(24);
  protected readonly audience = signal<ListenerReport | null>(null);
  protected readonly points = computed(() => {
    const long = this.hours() > 24;
    return (
      this.audience()?.points.map((p) => ({
        label: long ? formatDateTime(p.at * 1000) : new Date(p.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        value: p.listeners,
      })) ?? []
    );
  });
  protected readonly dropColumns: Column<ListenerReport['drop_offs'][number]>[] = [
    { accessorKey: 'title', header: 'Title' },
    { accessorKey: 'artist', header: 'Artist' },
    { accessorKey: 'lost', header: 'Listeners lost', meta: { className: 'text-end tabular-nums' } },
  ];

  constructor() {
    effect((onCleanup) => {
      const query = { ...this.filters(), limit: this.pageSize(), offset: this.page() * this.pageSize() };
      // A short pause, so typing does not send a request per letter.
      const timer = setTimeout(() => void this.loadLog(query), 200);
      onCleanup(() => clearTimeout(timer));
    });
    effect(() => {
      const days = this.days();
      if (this.tab() === 'reports') untracked(() => void this.load(async () => this.report.set(await this.api.report(days))));
    });
    effect(() => {
      const hours = this.hours();
      if (this.tab() === 'listeners') untracked(() => void this.load(async () => this.audience.set(await this.api.listeners(hours))));
    });
  }

  protected source(entry: HistoryEntry): string {
    return SOURCES[entry.source] ?? '';
  }

  protected setPageSize(size: number): void {
    this.pageSize.set(size);
    this.page.set(0);
  }

  protected async queue(entry: HistoryEntry): Promise<void> {
    await this.load(async () => {
      if (entry.was_jingle) await this.api.queueJingle(entry.track_id);
      else await this.api.queueTrack(entry.track_id);
      toast.success(`“${entry.title}” queued`);
    });
  }

  private async loadLog(query: Parameters<Api['history']>[0]): Promise<void> {
    const generation = ++this.generation;
    await this.load(async () => {
      const result = await this.api.history(query);
      if (generation !== this.generation) return;
      this.entries.set(result.entries);
      this.total.set(result.total);
    });
  }

  private async load(work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected readonly plural = plural;
}
