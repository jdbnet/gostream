import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMoon, lucidePlay, lucideRadio, lucideSearch, lucideSquare, lucideSun } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { Api, artworkUrl, errorMessage } from '../../core/api';
import { formatDuration, formatTime } from '../../core/format';
import type { PublicStation, PublicTrack } from '../../core/models';
import { Player } from '../../core/player';
import { Theme } from '../../core/theme';
import { Artwork } from '../../shared/artwork';
import { Empty, Search } from '../../shared/kit';
import { Logo } from '../../shared/logo';

@Component({
  selector: 'app-listen',
  imports: [NgIcon, HlmButtonImports, HlmCardImports, HlmProgressImports, HlmSpinnerImports, Artwork, Empty, Logo, Search],
  providers: [provideIcons({ lucideMoon, lucidePlay, lucideRadio, lucideSearch, lucideSquare, lucideSun })],
  host: { class: 'bg-background block min-h-svh' },
  templateUrl: './listen.html',
})
export class Listen {
  private readonly api = inject(Api);
  protected readonly player = inject(Player);
  protected readonly theme = inject(Theme);
  protected readonly formatDuration = formatDuration;
  protected readonly formatTime = formatTime;

  protected readonly station = signal<PublicStation | null>(null);
  protected readonly failed = signal(false);
  private readonly now = signal(Date.now());
  private skew = 0;

  protected readonly elapsed = computed(() => {
    const track = this.station()?.now;
    if (!track) return 0;
    const seconds = Math.max(0, (this.now() - Date.parse(track.started_at)) / 1000);
    return Math.min(seconds, track.duration_seconds || seconds);
  });
  protected readonly progress = computed(() => {
    const total = this.station()?.now?.duration_seconds ?? 0;
    return total ? (this.elapsed() / total) * 100 : 0;
  });

  protected readonly q = signal('');
  protected readonly results = signal<PublicTrack[] | null>(null);
  protected readonly requesting = signal(0);

  constructor() {
    const tick = setInterval(() => this.now.set(Date.now() + this.skew), 1000);
    const poll = setInterval(() => !document.hidden && void this.load(), 5000);
    inject(DestroyRef).onDestroy(() => {
      clearInterval(tick);
      clearInterval(poll);
    });
    void this.load();

    effect((onCleanup) => {
      const q = this.q().trim();
      if (q.length < 2) {
        this.results.set(null);
        return;
      }
      let stale = false;
      const timer = setTimeout(async () => {
        try {
          const results = await this.api.publicSearch(q);
          if (!stale) this.results.set(results);
        } catch (err) {
          toast.error(errorMessage(err));
        }
      }, 300);
      onCleanup(() => {
        stale = true;
        clearTimeout(timer);
      });
    });

    effect(() => {
      const track = this.station()?.now;
      if (!this.player.playing() || !track) return;
      untracked(() => this.player.describe(track.title, track.artist, track.artwork ? artworkUrl(track.artwork) : ''));
    });
  }

  private async load(): Promise<void> {
    try {
      const station = await this.api.publicStation();
      if (station.server_time) this.skew = Date.parse(station.server_time) - Date.now();
      this.now.set(Date.now() + this.skew);
      this.station.set(station);
      this.failed.set(false);
      if (station.name) document.title = station.name;
    } catch {
      this.failed.set(true);
    }
  }

  protected async request(track: PublicTrack): Promise<void> {
    this.requesting.set(track.id ?? 0);
    try {
      await this.api.publicRequest(track.id ?? 0);
      toast.success(`“${track.title}” is on the list`);
      this.q.set('');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.requesting.set(0);
    }
  }
}
