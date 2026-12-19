import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';
import { AuthLayout } from '../../shared/auth-layout';

@Component({
  selector: 'app-sso-callback',
  imports: [AuthLayout, RouterLink, HlmButtonImports, HlmSpinnerImports],
  template: `
    <app-auth-layout title="Single sign-on">
      @if (error()) {
        <p class="text-destructive text-center text-sm" role="alert">{{ error() }}</p>
        <a hlmBtn variant="outline" routerLink="/login">Back to sign in</a>
      } @else {
        <div class="flex justify-center"><hlm-spinner class="text-2xl" /></div>
      }
    </app-auth-layout>
  `,
})
export class SsoCallback {
  protected readonly error = signal('');

  constructor() {
    const api = inject(Api);
    const session = inject(Session);
    const router = inject(Router);
    const query = inject(ActivatedRoute).snapshot.queryParamMap;
    void (async () => {
      try {
        const failure = query.get('error_description') || query.get('error');
        if (failure) throw new Error(failure);
        await api.ssoCallback(query.get('code') ?? '', query.get('state') ?? '');
        await session.fetch();
        await router.navigate(['/'], { replaceUrl: true });
      } catch (err) {
        this.error.set(errorMessage(err));
      }
    })();
  }
}
