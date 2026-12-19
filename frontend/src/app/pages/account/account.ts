import { Component, computed, inject, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';

@Component({
  selector: 'app-account',
  imports: [HlmBadgeImports, HlmButtonImports, HlmCardImports, HlmInputImports],
  host: { class: 'grid max-w-3xl gap-4' },
  templateUrl: './account.html',
})
export class Account {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  protected readonly user = this.session.user;
  protected readonly current = signal('');
  protected readonly next = signal('');
  protected readonly confirm = signal('');
  protected readonly passwordProblem = computed(() => {
    if (this.next() && this.next().length < 10) return 'Use at least 10 characters.';
    if (this.confirm() && this.confirm() !== this.next()) return 'The passwords do not match.';
    return '';
  });
  protected readonly canChange = computed(() => !!this.current() && this.next().length >= 10 && this.confirm() === this.next());

  protected readonly enrolment = signal<{ secret: string; qr: string } | null>(null);
  protected readonly code = signal('');
  protected readonly backupCodes = signal<string[]>([]);
  protected readonly disablePassword = signal('');
  protected readonly busy = signal(false);

  protected async changePassword(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.canChange()) return;
    await this.run(async () => {
      await this.api.changePassword(this.current(), this.next());
      this.current.set('');
      this.next.set('');
      this.confirm.set('');
      toast.success('Password changed. Other sessions are signed out.');
    });
  }

  protected async begin(): Promise<void> {
    await this.run(async () => this.enrolment.set(await this.api.begin2fa()));
  }

  protected async enable(event: Event): Promise<void> {
    event.preventDefault();
    await this.run(async () => {
      const result = await this.api.enable2fa(this.code().trim());
      this.backupCodes.set(result.backup_codes);
      this.enrolment.set(null);
      this.code.set('');
      await this.session.fetch();
    });
  }

  protected async disable(event: Event): Promise<void> {
    event.preventDefault();
    await this.run(async () => {
      await this.api.disable2fa(this.disablePassword());
      this.disablePassword.set('');
      this.backupCodes.set([]);
      await this.session.fetch();
      toast.success('Two-factor turned off');
    });
  }

  protected async copyCodes(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.backupCodes().join('\n'));
      toast.success('Copied');
    } catch {
      toast.error('Could not copy. Select the codes and copy them by hand.');
    }
  }

  private async run(work: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    try {
      await work();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
