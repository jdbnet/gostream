// Small presentational pieces shared by every page: stat cards (shadcn dashboard-01 section cards), status badges,
// sparklines, empty states, row action menus, search boxes and the table pager.
import { Component, computed, input, model, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronLeft,
  lucideChevronRight,
  lucideChevronsLeft,
  lucideChevronsRight,
  lucideEllipsis,
  lucideInbox,
  lucideSearch,
  lucideX,
} from '@ng-icons/lucide';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HLM_CHART_THEME, HlmChartImports, hlmChartTooltip } from '@spartan-ng/helm/chart';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmEmptyImports } from '@spartan-ng/helm/empty';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { areaY, d3Curve, defineChart, lineY } from '@tanstack/charts';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { curveMonotoneX } from 'd3-shape';

import { plural } from '../core/format';

/** Monotone keeps the curve smooth without dipping below zero between counts. */
export const SMOOTH = d3Curve(curveMonotoneX);

/** A section card from shadcn's dashboard-01: label, big number, a corner badge, a visual row, a two-line footer. */
@Component({
  selector: 'app-stat-card',
  imports: [NgIcon, HlmCardImports],
  host: { class: 'block' },
  template: `
    <section hlmCard class="@container/card h-full gap-4">
      <div hlmCardHeader>
        <p hlmCardDescription class="flex min-w-0 items-center gap-1.5">
          @if (icon()) {
            <ng-icon [name]="icon()" class="shrink-0 text-sm" aria-hidden="true" />
          }
          <span class="truncate">{{ label() }}</span>
        </p>
        <p hlmCardTitle class="min-w-0 truncate text-2xl font-semibold tabular-nums @[250px]/card:text-3xl">
          {{ value() }}@if (suffix()) {<span class="text-muted-foreground ms-0.5 text-lg font-medium">{{ suffix() }}</span>}
        </p>
        <div hlmCardAction><ng-content select="[badge]" /></div>
      </div>
      <div hlmCardContent class="flex h-10 items-end empty:hidden"><ng-content select="[visual]" /></div>
      <div hlmCardFooter class="mt-auto flex-col items-start gap-1 text-sm">
        <p class="line-clamp-1 font-medium">{{ headline() }}</p>
        <p class="text-muted-foreground line-clamp-1">{{ detail() }}</p>
      </div>
    </section>
  `,
})
export class StatCard {
  readonly label = input.required<string>();
  readonly value = input.required<string | number>();
  readonly suffix = input('');
  readonly icon = input('');
  readonly headline = input('');
  readonly detail = input('');
}

/** A small status badge: a dot plus text, tinted by tone. */
@Component({
  selector: 'app-status',
  imports: [HlmBadgeImports],
  template: `
    <span hlmBadge variant="outline" class="gap-1.5">
      <span class="size-1.5 rounded-full" [class]="dot()" aria-hidden="true"></span>
      <ng-content />
    </span>
  `,
})
export class Status {
  readonly tone = input<'ok' | 'warn' | 'alert' | 'idle'>('ok');
  readonly dot = computed(
    () => ({ ok: 'bg-success', warn: 'bg-warning', alert: 'bg-destructive', idle: 'bg-subtle' })[this.tone()],
  );
}

/** A chrome-free line-and-area chart (Spartan chart on TanStack Charts), one point per bucket, oldest first. */
@Component({
  selector: 'app-sparkline',
  imports: [HlmChartImports],
  host: { class: 'block w-full' },
  template: `<tanstack-chart hlmChart [options]="options()" />`,
})
export class Sparkline {
  readonly values = input.required<number[]>();
  readonly labels = input.required<string[]>();
  /** A chart token: var(--chart-1) sky, var(--chart-3) amber, var(--chart-4) red. */
  readonly color = input('var(--chart-1)');
  readonly unit = input('events');
  readonly height = input(40);
  readonly ariaLabel = input('');

  readonly options = computed(() => {
    const labels = this.labels();
    const rows = this.values().map((count, i) => ({ time: labels[i] ?? String(i), count }));
    const max = Math.max(1, ...this.values());
    const unit = this.unit();
    const color = this.color();
    return {
      definition: defineChart(
        {
          marks: [
            areaY(rows, { x: 'time', y: 'count', fill: `color-mix(in oklch, ${color} 16%, transparent)`, curve: SMOOTH }),
            lineY(rows, { x: 'time', y: 'count', stroke: color, strokeWidth: 2, curve: SMOOTH }),
          ],
          scales: {
            x: { scale: () => scalePoint<string>().domain(labels).padding(0), axis: false },
            y: { scale: () => scaleLinear().domain([0, max * 1.08]), axis: false },
          },
          margin: 2,
          theme: HLM_CHART_THEME,
        },
        {
          focus: 'group-x',
          tooltip: hlmChartTooltip({
            content: (points) => ({
              title: String(points[0]?.xValue ?? ''),
              rows: points.slice(0, 1).map((point) => ({ label: unit, value: String(point.yValue), color })),
            }),
          }),
        },
      ),
      height: this.height(),
      ariaLabel: this.ariaLabel() || `${unit} over time`,
    };
  });
}

/** Empty state for tables and cards (Spartan empty). */
@Component({
  selector: 'app-empty',
  imports: [NgIcon, HlmEmptyImports],
  providers: [provideIcons({ lucideInbox })],
  template: `
    <div hlmEmpty class="p-8">
      <div hlmEmptyHeader>
        <div hlmEmptyMedia variant="icon"><ng-icon [name]="icon()" aria-hidden="true" /></div>
        <div hlmEmptyTitle>{{ title() }}</div>
        @if (text()) {
          <p hlmEmptyDescription>{{ text() }}</p>
        }
      </div>
      <div hlmEmptyContent class="empty:hidden"><ng-content /></div>
    </div>
  `,
})
export class Empty {
  readonly icon = input('lucideInbox');
  readonly title = input('Nothing here yet');
  readonly text = input('');
}

export interface RowAction {
  label: string;
  icon?: string;
  /** Destructive actions are listed last, after a separator. */
  destructive?: boolean;
  disabled?: boolean;
  run: () => void;
}

/** The "…" row menu from shadcn's data-table: icon-sm ghost trigger, items aligned to the end. */
@Component({
  selector: 'app-row-menu',
  imports: [NgIcon, HlmButtonImports, HlmDropdownMenuImports],
  providers: [provideIcons({ lucideEllipsis })],
  host: { class: 'flex justify-end', '(click)': '$event.stopPropagation()' },
  template: `
    @if (actions().length) {
      <button
        hlmBtn
        variant="ghost"
        size="icon-sm"
        type="button"
        class="text-muted-foreground data-[state=open]:bg-muted"
        [hlmDropdownMenuTrigger]="menu"
        align="end"
        [attr.aria-label]="'Actions for ' + label()"
      >
        <ng-icon name="lucideEllipsis" />
      </button>
      <ng-template #menu>
        <hlm-dropdown-menu class="min-w-44">
          @for (action of safe(); track action.label) {
            <button hlmDropdownMenuItem type="button" [disabled]="!!action.disabled" (triggered)="action.run()">
              @if (action.icon) {
                <ng-icon [name]="action.icon" aria-hidden="true" />
              }
              {{ action.label }}
            </button>
          }
          @if (safe().length && danger().length) {
            <hlm-dropdown-menu-separator />
          }
          @for (action of danger(); track action.label) {
            <button hlmDropdownMenuItem variant="destructive" type="button" (triggered)="action.run()">
              @if (action.icon) {
                <ng-icon [name]="action.icon" aria-hidden="true" />
              }
              {{ action.label }}
            </button>
          }
        </hlm-dropdown-menu>
      </ng-template>
    }
  `,
})
export class RowMenu {
  readonly actions = input.required<RowAction[]>();
  readonly label = input('row');
  readonly safe = computed(() => this.actions().filter((action) => !action.destructive));
  readonly danger = computed(() => this.actions().filter((action) => action.destructive));
}

/** A search box with a leading icon and a clear button (Spartan input group). */
@Component({
  selector: 'app-search',
  imports: [NgIcon, HlmInputGroupImports],
  providers: [provideIcons({ lucideSearch, lucideX })],
  host: { class: 'block w-full shrink-0 sm:w-64' },
  template: `
    <div hlmInputGroup class="h-8">
      <div hlmInputGroupAddon><ng-icon name="lucideSearch" aria-hidden="true" /></div>
      <input
        hlmInputGroupInput
        type="search"
        [placeholder]="placeholder()"
        [attr.aria-label]="placeholder()"
        [value]="value()"
        (input)="value.set($any($event.target).value)"
      />
      @if (value()) {
        <div hlmInputGroupAddon align="inline-end">
          <button hlmInputGroupButton size="icon-xs" type="button" aria-label="Clear search" (click)="value.set('')">
            <ng-icon name="lucideX" />
          </button>
        </div>
      }
    </div>
  `,
})
export class Search {
  readonly value = model('');
  readonly placeholder = input('Search');
}

/** The table footer from shadcn's data-table block: count, rows per page, page x of y, and paging buttons. */
@Component({
  selector: 'app-pager',
  imports: [NgIcon, HlmButtonImports, HlmSelectImports],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight, lucideChevronsLeft, lucideChevronsRight })],
  host: { class: 'flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-1' },
  template: `
    <span class="text-muted-foreground flex-1 text-sm">{{ summary() }}</span>
    <div class="flex items-center gap-6">
      <div class="hidden items-center gap-2 sm:flex">
        <span class="text-sm font-medium" id="rows-per-page">Rows per page</span>
        <hlm-select [value]="pageSize()" (valueChange)="$event && pageSizeChange.emit(+$event)" [itemToString]="toText">
          <hlm-select-trigger size="sm" class="w-20" aria-labelledby="rows-per-page"><hlm-select-value /></hlm-select-trigger>
          <hlm-select-content *hlmSelectPortal>
            <hlm-select-group>
              @for (size of sizes; track size) {
                <hlm-select-item [value]="size">{{ size }}</hlm-select-item>
              }
            </hlm-select-group>
          </hlm-select-content>
        </hlm-select>
      </div>
      <span class="text-sm font-medium tabular-nums">Page {{ pageIndex() + 1 }} of {{ pages() }}</span>
      <div class="flex items-center gap-2">
        <button hlmBtn variant="outline" size="icon-sm" class="hidden lg:inline-flex" type="button" [disabled]="pageIndex() === 0" (click)="pageChange.emit(0)" aria-label="First page">
          <ng-icon name="lucideChevronsLeft" />
        </button>
        <button hlmBtn variant="outline" size="icon-sm" type="button" [disabled]="pageIndex() === 0" (click)="pageChange.emit(pageIndex() - 1)" aria-label="Previous page">
          <ng-icon name="lucideChevronLeft" />
        </button>
        <button hlmBtn variant="outline" size="icon-sm" type="button" [disabled]="pageIndex() >= pages() - 1" (click)="pageChange.emit(pageIndex() + 1)" aria-label="Next page">
          <ng-icon name="lucideChevronRight" />
        </button>
        <button hlmBtn variant="outline" size="icon-sm" class="hidden lg:inline-flex" type="button" [disabled]="pageIndex() >= pages() - 1" (click)="pageChange.emit(pages() - 1)" aria-label="Last page">
          <ng-icon name="lucideChevronsRight" />
        </button>
      </div>
    </div>
  `,
})
export class Pager {
  readonly total = input.required<number>();
  readonly pageIndex = input.required<number>();
  readonly pageSize = input.required<number>();
  readonly one = input('row');
  readonly many = input('');
  readonly selected = input(0);
  readonly pageChange = output<number>();
  readonly pageSizeChange = output<number>();
  readonly sizes = [10, 20, 50, 100];
  readonly toText = (value: number) => String(value);
  readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / this.pageSize())));
  readonly summary = computed(() => {
    const count = plural(this.total(), this.one(), this.many() || `${this.one()}s`);
    return this.selected() ? `${this.selected()} of ${count} selected` : count;
  });
}

/** Counts in tab triggers. */
@Component({
  selector: 'app-count',
  imports: [HlmBadgeImports],
  template: `<span hlmBadge variant="secondary" class="ms-1 h-5 min-w-5 rounded-full px-1.5 tabular-nums">{{ value() }}</span>`,
})
export class Count {
  readonly value = input.required<number>();
}

