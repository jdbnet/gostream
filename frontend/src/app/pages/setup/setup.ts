import { Component, inject, signal } from '@angular/core';
import { FormField, FormRoot, email, form, minLength, required, submit, validate } from '@angular/forms/signals';
import { Router } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { AuthLayout } from '../../shared/auth-layout';

@Component({
  selector: 'app-setup',
  imports: [AuthLayout, FormField, FormRoot, HlmButtonImports, HlmFieldImports, HlmInputImports],
  template: `
    <app-auth-layout title="Set up your station" description="Create the first account. Anyone signing in can manage everything.">
      <form class="grid gap-5" novalidate [formRoot]="fields" (submit)="onSubmit($event)">
        <div hlmField>
          <label hlmFieldLabel for="name">Your name</label>
          <input hlmInput id="name" autocomplete="name" [formField]="fields.name" />
          @if (fields.name().touched()) {
            @for (item of fields.name().errors(); track item.kind) {
              <p hlmFieldError>{{ item.message }}</p>
            }
          }
        </div>
        <div hlmField>
          <label hlmFieldLabel for="email">Email</label>
          <input hlmInput id="email" type="email" autocomplete="username" [formField]="fields.email" />
          @if (fields.email().touched()) {
            @for (item of fields.email().errors(); track item.kind) {
              <p hlmFieldError>{{ item.message }}</p>
            }
          }
        </div>
        <div hlmField>
          <label hlmFieldLabel for="password">Password</label>
          <input hlmInput id="password" type="password" autocomplete="new-password" [formField]="fields.password" />
          <p hlmFieldDescription>At least 10 characters.</p>
          @if (fields.password().touched()) {
            @for (item of fields.password().errors(); track item.kind) {
              <p hlmFieldError>{{ item.message }}</p>
            }
          }
        </div>
        <div hlmField>
          <label hlmFieldLabel for="confirm">Confirm password</label>
          <input hlmInput id="confirm" type="password" autocomplete="new-password" [formField]="fields.confirm" />
          @if (fields.confirm().touched()) {
            @for (item of fields.confirm().errors(); track item.kind) {
              <p hlmFieldError>{{ item.message }}</p>
            }
          }
        </div>
        @if (error()) {
          <p class="text-destructive text-sm" role="alert">{{ error() }}</p>
        }
        <button hlmBtn class="w-full" type="submit" [disabled]="busy()">Create account</button>
      </form>
    </app-auth-layout>
  `,
})
export class Setup {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  private readonly model = signal({ name: '', email: '', password: '', confirm: '' });
  protected readonly fields = form(this.model, (path) => {
    required(path.name, { message: 'Name is required.' });
    required(path.email, { message: 'Email is required.' });
    email(path.email, { message: 'Enter a valid email address.' });
    required(path.password, { message: 'Password is required.' });
    minLength(path.password, 10, { message: 'Use at least 10 characters.' });
    validate(path.confirm, ({ value, valueOf }) =>
      value() === valueOf(path.password) ? undefined : { kind: 'match', message: 'The passwords do not match.' },
    );
  });
  protected readonly error = signal('');
  protected readonly busy = signal(false);

  constructor() {
    void this.session.fetch().then((me) => {
      if (!me.setup_required) void this.router.navigate([me.logged_in ? '/' : '/login']);
    });
  }

  protected async onSubmit(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    await submit(this.fields, async () => {
      this.busy.set(true);
      try {
        const { name, email, password } = this.model();
        await this.api.setup({ name: name.trim(), email: email.trim(), password });
        await this.session.fetch();
        await this.router.navigate(['/']);
      } catch (err) {
        this.error.set(errorMessage(err));
      } finally {
        this.busy.set(false);
      }
    });
  }
}
