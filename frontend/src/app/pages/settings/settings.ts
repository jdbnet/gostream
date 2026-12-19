import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideFolderSearch, lucideRefreshCw } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { HlmTabsImports } from '@spartan-ng/helm/tabs';
import { Api, errorMessage } from '../../core/api';
import { plural } from '../../core/format';
import type { Config, ScanProgress } from '../../core/models';
import { Session } from '../../core/session';
import { Field, SECTIONS, read, write } from './fields';

@Component({
  selector: 'app-settings',
  imports: [
    NgIcon, HlmAlertImports, HlmButtonImports, HlmCardImports, HlmInputImports, HlmProgressImports, HlmSelectImports,
    HlmSkeletonImports, HlmSwitchImports, HlmTabsImports,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideFolderSearch, lucideRefreshCw })],
  host: { class: 'flex max-w-4xl flex-col gap-4' },
  templateUrl: './settings.html',
})
export class Settings {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  protected readonly sections = SECTIONS;
  protected readonly plural = plural;
  protected readonly tab = signal('station');
  private readonly saved = signal<Config | null>(null);
  protected readonly config = signal<Config | null>(null);
  protected readonly dirty = computed(() => JSON.stringify(this.config()) !== JSON.stringify(this.saved()));
  protected readonly saving = signal(false);
  protected readonly problems = signal<string[]>([]);
  protected readonly ssoRedirect = `${location.origin}/sso/callback`;

  protected readonly scan = signal<ScanProgress | null>(null);
  protected readonly scanPercent = computed(() => {
    const scan = this.scan();
    if (!scan?.total) return scan?.running ? 8 : 100;
    return Math.min(100, Math.round((scan.seen / scan.total) * 100));
  });
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    void this.load();
    void this.pollScan();
    inject(DestroyRef).onDestroy(() => this.timer && clearTimeout(this.timer));
  }

  private async load(): Promise<void> {
    try {
      const config = await this.api.config();
      this.saved.set(config);
      this.config.set(config);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected value(config: Config, field: Field): string {
    return String(read(config, field.path) ?? '');
  }

  protected checked(config: Config, field: Field): boolean {
    return !!read(config, field.path);
  }

  protected label(field: Field): (value: string) => string {
    return (value) => field.choices?.find((c) => c.value === value)?.label ?? value;
  }

  protected set(field: Field, value: unknown): void {
    if (field.kind === 'number') value = Math.trunc(Number(value)) || 0;
    this.config.update((config) => config && write(config, field.path, value));
  }

  protected discard(): void {
    this.config.set(this.saved());
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const config = this.config();
    if (!config) return;
    this.saving.set(true);
    try {
      const result = await this.api.saveConfig(config);
      this.problems.set(result.problems ?? []);
      if (result.problems?.length) toast.warning('Saved, but something needs attention');
      else toast.success('Settings saved and applied');
      await this.load();
      await this.session.fetch();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  protected async startJob(job: 'scan' | 'refresh'): Promise<void> {
    try {
      this.scan.set(await (job === 'scan' ? this.api.startScan() : this.api.startRefresh()));
      await this.pollScan();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  private async pollScan(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    try {
      const scan = await this.api.scanStatus();
      this.scan.set(scan);
      if (scan.running) this.timer = setTimeout(() => void this.pollScan(), 1000);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
}
