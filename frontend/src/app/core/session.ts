import { Service, computed, inject, signal } from '@angular/core';
import { Api } from './api';
import type { Me } from './models';

@Service()
export class Session {
  private readonly api = inject(Api);
  private load: Promise<Me> | null = null;

  readonly me = signal<Me | null>(null);
  readonly user = computed(() => this.me()?.user ?? null);
  readonly loggedIn = computed(() => this.me()?.logged_in ?? false);
  readonly stationName = computed(() => this.me()?.station_name?.trim() || 'GoStream');

  ensure(): Promise<Me> {
    const me = this.me();
    return me ? Promise.resolve(me) : this.fetch();
  }

  fetch(): Promise<Me> {
    this.load ??= this.api
      .me()
      .then((me) => {
        this.me.set(me);
        return me;
      })
      .finally(() => (this.load = null));
    return this.load;
  }

  async logout(): Promise<void> {
    await this.api.logout();
    this.clear();
  }

  /** Forget the session so the next navigation asks the server again. */
  clear(): void {
    this.me.set(null);
  }
}
