import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { Session } from './session';

export const authGuard: CanActivateFn = async (_route, state) => {
  const session = inject(Session);
  const router = inject(Router);
  const me = await session.ensure().catch(() => null);
  if (me?.logged_in) return true;
  if (me?.setup_required) return router.createUrlTree(['/setup']);
  return router.createUrlTree(['/login'], { queryParams: state.url === '/' ? {} : { redirect: state.url } });
};
