import { Component, computed, inject, input, signal } from '@angular/core';
import { FormField, FormRoot, email, form, required, submit } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEye, lucideEyeOff } from '@ng-icons/lucide';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmInputGroupImports } from '@spartan-ng/helm/input-group';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { AuthLayout } from '../../shared/auth-layout';

@Component({
  selector: 'app-login',
  imports: [AuthLayout, FormField, FormRoot, NgIcon, HlmButtonImports, HlmFieldImports, HlmInputImports, HlmInputGroupImports],
  providers: [provideIcons({ lucideEye, lucideEyeOff })],
  templateUrl: './login.html',
})
export class Login {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  /** Where to go after signing in, from the address bar. */
  readonly redirect = input<string>();

  private readonly model = signal({ email: '', password: '' });
  protected readonly fields = form(this.model, (path) => {
    required(path.email, { message: 'Email is required.' });
    email(path.email, { message: 'Enter a valid email address.' });
    required(path.password, { message: 'Password is required.' });
  });
  protected readonly error = signal('');
  protected readonly showPassword = signal(false);
  protected readonly busy = signal(false);
  protected readonly ssoEnabled = computed(() => this.session.me()?.sso_enabled ?? false);

  constructor() {
    void this.prepare();
  }

  private async prepare(): Promise<void> {
    try {
      const me = await this.session.fetch();
      if (me.logged_in) await this.router.navigateByUrl(this.redirect() || '/');
      else if (me.setup_required) await this.router.navigate(['/setup']);
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    await submit(this.fields, async () => {
      this.busy.set(true);
      try {
        const result = await this.api.login(this.model().email.trim(), this.model().password);
        if (result.requires_2fa) {
          await this.router.navigate(['/verify-2fa'], { queryParams: { redirect: this.redirect() } });
          return;
        }
        await this.session.fetch();
        await this.router.navigateByUrl(this.redirect() || '/');
      } catch (err) {
        this.error.set(errorMessage(err));
      } finally {
        this.busy.set(false);
      }
    });
  }

  protected async startSso(): Promise<void> {
    this.error.set('');
    this.busy.set(true);
    try {
      window.location.assign((await this.api.ssoLogin()).url);
    } catch (err) {
      this.error.set(errorMessage(err));
      this.busy.set(false);
    }
  }
}
