import { Component, computed, input } from '@angular/core';
import { HLM_CHART_THEME, HlmChartImports, hlmChartTooltip } from '@spartan-ng/helm/chart';
import { areaY, defineChart, lineY } from '@tanstack/charts';
import { scaleLinear } from '@tanstack/charts/scales/linear';
import { scalePoint } from '@tanstack/charts/scales/point';
import { SMOOTH } from './kit';

/** A line-and-area chart with a time axis, for one series. */
@Component({
  selector: 'app-series-chart',
  imports: [HlmChartImports],
  host: { class: 'block w-full min-w-0' },
  template: `<tanstack-chart hlmChart [options]="options()" />`,
})
export class SeriesChart {
  /** Oldest first. Labels must be unique. */
  readonly rows = input.required<{ label: string; value: number }[]>();
  readonly unit = input.required<string>();
  readonly label = input.required<string>();
  readonly height = input(220);

  protected readonly options = computed(() => {
    const rows = this.rows();
    const unit = this.unit();
    const color = 'var(--chart-1)';
    const max = Math.max(1, ...rows.map((r) => r.value));
    return {
      definition: defineChart(
        {
          marks: [
            areaY(rows, { x: 'label', y: 'value', fill: `color-mix(in oklch, ${color} 16%, transparent)`, curve: SMOOTH }),
            lineY(rows, { x: 'label', y: 'value', stroke: color, strokeWidth: 2, curve: SMOOTH }),
          ],
          scales: {
            x: {
              scale: () => scalePoint<string>().domain(rows.map((r) => r.label)).padding(0.02),
              axis: { line: false, ticks: { size: 0, padding: 10 }, tickLabels: { thin: { minGap: 56 } } },
            },
            y: { scale: () => scaleLinear().domain([0, Math.ceil(max * 1.15)]), grid: true, axis: false },
          },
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
      ariaLabel: this.label(),
      height: this.height(),
    };
  });
}
