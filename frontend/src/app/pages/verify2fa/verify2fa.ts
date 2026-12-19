import { Component, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { AuthLayout } from '../../shared/auth-layout';

@Component({
  selector: 'app-verify-2fa',
  imports: [AuthLayout, RouterLink, HlmButtonImports, HlmFieldImports, HlmInputImports],
  template: `
    <app-auth-layout title="Two-factor sign in" description="Enter the code from your authenticator app, or a backup code.">
      <form class="grid gap-5" (submit)="onSubmit($event)">
        <div hlmField>
          <label hlmFieldLabel for="code">Code</label>
          <input hlmInput id="code" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" required [value]="code()" (input)="code.set($any($event.target).value)" />
        </div>
        @if (error()) {
          <p class="text-destructive text-sm" role="alert">{{ error() }}</p>
        }
        <button hlmBtn class="w-full" type="submit" [disabled]="busy() || !code().trim()">Verify</button>
        <a hlmBtn variant="link" routerLink="/login">Back to sign in</a>
      </form>
    </app-auth-layout>
  `,
})
export class Verify2fa {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  readonly redirect = input<string>();
  protected readonly code = signal('');
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    this.busy.set(true);
    try {
      await this.api.verify2fa(this.code().trim());
      await this.session.fetch();
      await this.router.navigateByUrl(this.redirect() || '/');
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
