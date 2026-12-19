import { Service, computed, inject, signal } from '@angular/core';
import type { Status } from './models';
import { Player } from './player';
import { Session } from './session';

/** The station's state, pushed by the server, plus a clock for progress bars. */
@Service()
export class Live {
  private readonly session = inject(Session);
  private readonly player = inject(Player);
  private source: EventSource | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private retry: ReturnType<typeof setTimeout> | null = null;

  readonly status = signal<Status | null>(null);
  /** False while the event stream to the server is down. */
  readonly linked = signal(true);
  private readonly now = signal(Date.now());
  private readonly skew = signal(0);

  /** The server's clock, so progress is right even when this machine's is not. */
  readonly serverNow = computed(() => this.now() + this.skew());

  readonly elapsed = computed(() => {
    const current = this.status()?.current;
    if (!current) return 0;
    const seconds = Math.max(0, (this.serverNow() - Date.parse(current.started_at)) / 1000);
    return current.duration_seconds ? Math.min(seconds, current.duration_seconds) : seconds;
  });

  // Each open event stream holds one of the browser's few connections to the server, so a handful of hidden tabs
  // would stall every request. Hidden pages drop theirs, unless they are playing and need the track names.
  private readonly onVisibility = () => {
    if (!document.hidden) this.connect();
    else if (!this.player.playing()) this.disconnect();
  };
  private readonly onPageHide = () => this.disconnect();
  private readonly onPageShow = () => this.connect();
  private running = false;

  start(): void {
    if (this.running) return;
    this.running = true;
    document.addEventListener('visibilitychange', this.onVisibility);
    window.addEventListener('pagehide', this.onPageHide);
    window.addEventListener('pageshow', this.onPageShow);
    this.connect();
  }

  stop(): void {
    this.running = false;
    document.removeEventListener('visibilitychange', this.onVisibility);
    window.removeEventListener('pagehide', this.onPageHide);
    window.removeEventListener('pageshow', this.onPageShow);
    this.disconnect();
    this.status.set(null);
    this.linked.set(true);
  }

  private connect(): void {
    if (!this.running || this.source) return;
    this.ticker ??= setInterval(() => this.now.set(Date.now()), 500);
    const source = new EventSource('/api/events');
    this.source = source;
    source.addEventListener('status', (event: MessageEvent<string>) => {
      const status = JSON.parse(event.data) as Status;
      this.skew.set(Date.parse(status.server_time) - Date.now());
      this.now.set(Date.now());
      this.status.set(status);
      this.linked.set(true);
    });
    source.onerror = () => {
      this.linked.set(false);
      // A refused stream (signed out, server restarted) closes for good: check the session and try again.
      if (source.readyState !== EventSource.CLOSED || this.source !== source) return;
      this.source = null;
      this.retry = setTimeout(async () => {
        const me = await this.session.fetch().catch(() => null);
        if (!me || me.logged_in) this.connect();
      }, 3000);
    };
  }

  private disconnect(): void {
    this.source?.close();
    this.source = null;
    if (this.ticker) clearInterval(this.ticker);
    if (this.retry) clearTimeout(this.retry);
    this.ticker = null;
    this.retry = null;
  }
}
