import { CdkScrollable } from '@angular/cdk/scrolling';
import { Component, DestroyRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideCalendarDays,
  lucideChevronsUpDown,
  lucideCircleUser,
  lucideExternalLink,
  lucideHeadphones,
  lucideHistory,
  lucideLibrary,
  lucideListMusic,
  lucideListPlus,
  lucideLogOut,
  lucideMic,
  lucideMoon,
  lucideMusic,
  lucideRadio,
  lucideSearch,
  lucideSettings,
  lucideSkipForward,
  lucideSquare,
  lucideSun,
  lucideUsers,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBreadcrumbImports } from '@spartan-ng/helm/breadcrumb';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCommandImports } from '@spartan-ng/helm/command';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmKbdImports } from '@spartan-ng/helm/kbd';
import { HlmScrollAreaImports } from '@spartan-ng/helm/scroll-area';
import { HlmSeparatorImports } from '@spartan-ng/helm/separator';
import { HlmSidebarImports } from '@spartan-ng/helm/sidebar';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';
import { NgScrollbarModule } from 'ngx-scrollbar';
import { filter } from 'rxjs';
import { Api, artworkUrl, errorMessage } from '../../core/api';
import { initials } from '../../core/format';
import { Live } from '../../core/live';
import type { Track } from '../../core/models';
import { PageTitle } from '../../core/page';
import { Player } from '../../core/player';
import { Session } from '../../core/session';
import { Theme } from '../../core/theme';
import { Logo } from '../../shared/logo';

interface NavItem {
  to: string;
  label: string;
  icon: string;
  exact?: boolean;
}

const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'On air',
    items: [
      { to: '/', label: 'Now playing', icon: 'lucideRadio', exact: true },
      { to: '/history', label: 'History', icon: 'lucideHistory' },
    ],
  },
  {
    label: 'Media',
    items: [
      { to: '/library', label: 'Library', icon: 'lucideLibrary' },
      { to: '/playlists', label: 'Playlists', icon: 'lucideListMusic' },
      { to: '/jingles', label: 'Jingles', icon: 'lucideMic' },
    ],
  },
  { label: 'Schedule', items: [{ to: '/timetable', label: 'Timetable', icon: 'lucideCalendarDays' }] },
  {
    label: 'System',
    items: [
      { to: '/users', label: 'Users', icon: 'lucideUsers' },
      { to: '/settings', label: 'Settings', icon: 'lucideSettings' },
    ],
  },
];

const NAV = GROUPS.flatMap((group) => group.items);

/** Server search hits carry this prefix so the palette's filter always keeps them. */
const HIT = '\u0000hit ';

@Component({
  selector: 'app-shell',
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive, Logo, NgIcon, NgScrollbarModule, CdkScrollable,
    HlmBreadcrumbImports, HlmButtonImports, HlmCommandImports, HlmDropdownMenuImports, HlmKbdImports,
    HlmScrollAreaImports, HlmSeparatorImports, HlmSidebarImports, HlmSpinnerImports,
  ],
  providers: [
    provideIcons({
      lucideCalendarDays, lucideChevronsUpDown, lucideCircleUser, lucideExternalLink, lucideHeadphones, lucideHistory,
      lucideLibrary, lucideListMusic, lucideListPlus, lucideLogOut, lucideMic, lucideMoon, lucideMusic, lucideRadio,
      lucideSearch, lucideSettings, lucideSkipForward, lucideSquare, lucideSun, lucideUsers,
    }),
  ],
  host: { '(document:keydown)': 'onKeydown($event)' },
  templateUrl: './shell.html',
})
export class Shell {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  protected readonly session = inject(Session);
  protected readonly theme = inject(Theme);
  protected readonly page = inject(PageTitle);
  protected readonly live = inject(Live);
  protected readonly player = inject(Player);

  protected readonly groups = GROUPS;
  protected readonly nav = NAV;
  protected readonly isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  private readonly url = signal(this.router.url);

  protected readonly searchOpen = signal(false);
  protected readonly searching = signal(false);
  protected readonly hits = signal<Track[]>([]);
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  private generation = 0;

  /** Pages and actions match on their label; server search hits are always kept. */
  protected readonly filter = (value: string, search: string) =>
    value.startsWith(HIT) || value.toLowerCase().includes(search.trim().toLowerCase());
  protected readonly hit = HIT;

  protected readonly section = computed(() => {
    const path = this.url().split('?')[0].split('#')[0];
    if (path === '/account') return { label: 'Account', to: '/account' };
    const match = NAV.find((item) => (item.exact ? path === item.to : path === item.to || path.startsWith(`${item.to}/`)));
    return match ?? NAV[0];
  });
  protected readonly initials = computed(() => initials(this.session.user()?.name || this.session.user()?.email));
  protected readonly nowTitle = computed(() => {
    const current = this.live.status()?.current;
    return current?.track?.title ?? current?.jingle?.name ?? '';
  });

  constructor() {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd), takeUntilDestroyed())
      .subscribe((event) => this.url.set(event.urlAfterRedirects));

    this.live.start();
    inject(DestroyRef).onDestroy(() => {
      this.live.stop();
      this.player.stop();
    });
    effect(() => {
      const current = this.live.status()?.current;
      if (!this.player.playing() || !current) return;
      const track = current.track;
      untracked(() =>
        this.player.describe(
          track?.title ?? current.jingle?.name ?? '',
          track?.artist ?? '',
          track?.artwork_s3_key ? artworkUrl(track.artwork_s3_key) : '',
        ),
      );
    });
  }

  protected listen(): void {
    this.searchOpen.set(false);
    this.player.toggle(this.live.status()?.listen_url ?? '');
  }

  protected openSearch(): void {
    this.hits.set([]);
    this.searching.set(false);
    this.searchOpen.set(true);
  }

  protected search(query: string): void {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    const q = query.trim();
    const generation = ++this.generation;
    if (q.length < 2) {
      this.hits.set([]);
      this.searching.set(false);
      return;
    }
    this.searching.set(true);
    this.searchTimer = setTimeout(async () => {
      try {
        const result = await this.api.tracks({ q, limit: 8 });
        if (generation === this.generation) this.hits.set(result.tracks);
      } catch (err) {
        if (generation === this.generation) toast.error(errorMessage(err));
      } finally {
        if (generation === this.generation) this.searching.set(false);
      }
    }, 200);
  }

  protected async queue(track: Track, playNow = false): Promise<void> {
    this.searchOpen.set(false);
    try {
      await this.api.queueTrack(track.id, playNow);
      toast.success(playNow ? `Playing “${track.title}” now` : `“${track.title}” will play next`);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async skip(): Promise<void> {
    this.searchOpen.set(false);
    try {
      await this.api.skip();
      toast.success('Skipped');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async go(to: string, queryParams?: Record<string, unknown>): Promise<void> {
    this.searchOpen.set(false);
    await this.router.navigate([to], { queryParams });
  }

  protected toggleTheme(): void {
    this.searchOpen.set(false);
    this.theme.toggle();
  }

  protected async logout(): Promise<void> {
    this.searchOpen.set(false);
    try {
      await this.session.logout();
    } catch (err) {
      toast.error(errorMessage(err));
      return;
    }
    await this.router.navigate(['/login']);
  }

  protected onKeydown(event: KeyboardEvent): void {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      if (this.searchOpen()) this.searchOpen.set(false);
      else this.openSearch();
    }
  }
}
