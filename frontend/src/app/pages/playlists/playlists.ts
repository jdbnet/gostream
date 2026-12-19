import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideLifeBuoy,
  lucideListMusic,
  lucidePencil,
  lucidePin,
  lucidePinOff,
  lucidePlus,
  lucideSparkles,
  lucideTrash2,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmSkeletonImports } from '@spartan-ng/helm/skeleton';
import { Api, errorMessage } from '../../core/api';
import { formatSpan, plural } from '../../core/format';
import type { Playlist } from '../../core/models';
import { Artwork } from '../../shared/artwork';
import { Confirm } from '../../shared/confirm';
import { Empty, RowAction, RowMenu } from '../../shared/kit';
import { NameDialog } from '../../shared/name-dialog';

@Component({
  selector: 'app-playlists',
  imports: [RouterLink, NgIcon, HlmBadgeImports, HlmButtonImports, HlmSkeletonImports, Artwork, Confirm, Empty, RowMenu, NameDialog],
  providers: [
    provideIcons({ lucideLifeBuoy, lucideListMusic, lucidePencil, lucidePin, lucidePinOff, lucidePlus, lucideSparkles, lucideTrash2 }),
  ],
  host: { class: 'flex flex-col gap-4' },
  templateUrl: './playlists.html',
})
export class Playlists {
  private readonly api = inject(Api);
  private readonly router = inject(Router);

  /** Set by the command palette to open the new-playlist dialog. */
  readonly new = input<string>();

  protected readonly formatSpan = formatSpan;
  protected readonly plural = plural;
  protected readonly playlists = signal<Playlist[] | null>(null);
  protected readonly covers = signal<Record<number, string[]>>({});

  protected readonly createOpen = signal(false);
  protected readonly createKind = signal<'manual' | 'smart'>('manual');
  protected readonly renaming = signal<Playlist | null>(null);
  protected readonly renameOpen = signal(false);
  protected readonly deleting = signal<Playlist | null>(null);
  protected readonly deleteOpen = signal(false);

  constructor() {
    void this.load();
    effect(() => {
      if (this.new()) untracked(() => this.create('manual'));
    });
  }

  private async load(): Promise<void> {
    try {
      const playlists = await this.api.playlists();
      this.playlists.set(playlists);
      const covers = await Promise.all(
        playlists.map(async (p) => [p.id, (await this.api.playlistTracks(p.id, '', 0, 1)).artwork ?? []] as const),
      );
      this.covers.set(Object.fromEntries(covers));
    } catch (err) {
      toast.error(errorMessage(err));
      this.playlists.update((p) => p ?? []);
    }
  }

  protected tiles(id: number): string[] {
    const keys = this.covers()[id] ?? [];
    return keys.length >= 4 ? keys.slice(0, 4) : keys.slice(0, 1);
  }

  protected create(kind: 'manual' | 'smart'): void {
    this.createKind.set(kind);
    this.createOpen.set(true);
  }

  protected async add(name: string): Promise<void> {
    try {
      const playlist = await this.api.createPlaylist({ name, kind: this.createKind(), playback_mode: 'shuffle' });
      await this.router.navigate(['/playlists', playlist.id]);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected menu(playlist: Playlist): RowAction[] {
    return [
      {
        label: playlist.is_active ? 'Unpin from air' : 'Pin to air',
        icon: playlist.is_active ? 'lucidePinOff' : 'lucidePin',
        run: () => void this.update(playlist, { is_active: !playlist.is_active }, playlist.is_active ? 'Unpinned: the timetable takes over' : `“${playlist.name}” stays on air until unpinned`),
      },
      {
        label: playlist.is_fallback ? 'Stop using as fallback' : 'Use as fallback',
        icon: 'lucideLifeBuoy',
        run: () => void this.update(playlist, { is_fallback: !playlist.is_fallback }, playlist.is_fallback ? 'Fallback cleared' : `“${playlist.name}” will fill any gaps`),
      },
      { label: 'Rename', icon: 'lucidePencil', run: () => (this.renaming.set(playlist), this.renameOpen.set(true)) },
      { label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => (this.deleting.set(playlist), this.deleteOpen.set(true)) },
    ];
  }

  protected async rename(name: string): Promise<void> {
    const playlist = this.renaming();
    if (playlist) await this.update(playlist, { name }, 'Renamed');
  }

  protected async remove(): Promise<void> {
    const playlist = this.deleting();
    if (!playlist) return;
    try {
      await this.api.deletePlaylist(playlist.id);
      toast.success('Playlist deleted');
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  private async update(playlist: Playlist, changes: Partial<Playlist>, message: string): Promise<void> {
    try {
      await this.api.updatePlaylist(playlist.id, changes);
      toast.success(message);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
}
