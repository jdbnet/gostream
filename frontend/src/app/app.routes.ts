import { Routes } from '@angular/router';
import { authGuard } from './core/auth-guard';

export const routes: Routes = [
  { path: 'login', title: 'Sign in', loadComponent: () => import('./pages/login/login').then((m) => m.Login) },
  { path: 'setup', title: 'First-time setup', loadComponent: () => import('./pages/setup/setup').then((m) => m.Setup) },
  { path: 'verify-2fa', title: 'Two-factor sign in', loadComponent: () => import('./pages/verify2fa/verify2fa').then((m) => m.Verify2fa) },
  { path: 'sso/callback', title: 'Signing in', loadComponent: () => import('./pages/sso-callback/sso-callback').then((m) => m.SsoCallback) },
  { path: 'listen', title: 'Listen', loadComponent: () => import('./pages/listen/listen').then((m) => m.Listen) },
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/shell/shell').then((m) => m.Shell),
    children: [
      { path: '', title: 'Now playing', loadComponent: () => import('./pages/on-air/on-air').then((m) => m.OnAir) },
      { path: 'history', title: 'History', loadComponent: () => import('./pages/history/history').then((m) => m.History) },
      { path: 'library', title: 'Library', loadComponent: () => import('./pages/library/library').then((m) => m.Library) },
      // Old addresses from the previous interface.
      { path: 'library/artists', redirectTo: () => '/library?view=artists' },
      { path: 'library/albums', redirectTo: () => '/library?view=albums' },
      { path: 'library/genres', redirectTo: () => '/library?view=genres' },
      { path: 'tracks', redirectTo: 'library' },
      { path: 'playlists', title: 'Playlists', loadComponent: () => import('./pages/playlists/playlists').then((m) => m.Playlists) },
      {
        path: 'playlists/:id',
        title: 'Playlist',
        loadComponent: () => import('./pages/playlist-detail/playlist-detail').then((m) => m.PlaylistDetail),
      },
      { path: 'jingles', title: 'Jingles', loadComponent: () => import('./pages/jingles/jingles').then((m) => m.Jingles) },
      { path: 'timetable', title: 'Timetable', loadComponent: () => import('./pages/timetable/timetable').then((m) => m.Timetable) },
      { path: 'settings', title: 'Settings', loadComponent: () => import('./pages/settings/settings').then((m) => m.Settings) },
      { path: 'users', title: 'Users', loadComponent: () => import('./pages/users/users').then((m) => m.Users) },
      { path: 'account', title: 'Account', loadComponent: () => import('./pages/account/account').then((m) => m.Account) },
    ],
  },
  { path: '**', redirectTo: '' },
];
