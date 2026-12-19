import { Component, inject, input } from '@angular/core';
import { Session } from '../core/session';
import { Logo } from './logo';

/** A fixed, pretend waveform for the side panel. */
const BARS = Array.from({ length: 48 }, (_, i) => 18 + Math.round(Math.abs(Math.sin(i * 1.7) * 52 + Math.sin(i * 0.41) * 30)));

/** shadcn's login-02 frame: the form on the left, a quiet picture of a station on air on the right. */
@Component({
  selector: 'app-auth-layout',
  imports: [Logo],
  host: { class: 'bg-background grid min-h-svh lg:grid-cols-2' },
  template: `
    <div class="flex flex-col gap-4 p-6 md:p-10">
      <div class="flex items-center gap-2 font-medium">
        <app-logo class="size-7" />
        {{ session.stationName() }}
      </div>
      <main class="flex flex-1 items-center justify-center">
        <div class="grid w-full max-w-sm gap-6">
          <div class="grid gap-1.5 text-center">
            <h1 class="text-2xl font-semibold tracking-tight">{{ title() }}</h1>
            @if (description()) {
              <p class="text-muted-foreground text-sm text-balance">{{ description() }}</p>
            }
          </div>
          <ng-content />
        </div>
      </main>
    </div>

    <aside class="bg-surface relative hidden items-center justify-center overflow-hidden border-s p-10 lg:flex" aria-hidden="true">
      <div class="grid w-full max-w-md gap-8">
        <div class="bg-card grid gap-5 rounded-xl border p-6 shadow-sm">
          <div class="flex items-start justify-between gap-4">
            <div class="grid gap-0.5">
              <span class="text-sm font-medium">Breakfast</span>
              <span class="text-muted-foreground font-mono text-xs">07:00 to 10:00</span>
            </div>
            <span class="flex items-center gap-1.5 text-xs font-medium"><span class="bg-success size-2 rounded-full"></span> On air</span>
          </div>
          <div class="flex h-24 items-center gap-1">
            @for (bar of bars; track $index) {
              <span class="flex-1 rounded-full" [class]="$index < 30 ? 'bg-primary' : 'bg-muted-foreground/25'" [style.height.%]="bar"></span>
            }
          </div>
        </div>
        <div class="grid gap-2">
          <p class="text-xl font-semibold tracking-tight">Your station, always on.</p>
          <p class="text-muted-foreground text-sm">Library, playlists, jingles and a weekly timetable, streaming to Icecast around the clock.</p>
        </div>
      </div>
    </aside>
  `,
})
export class AuthLayout {
  readonly session = inject(Session);
  readonly title = input.required<string>();
  readonly description = input('');
  readonly bars = BARS;
}
