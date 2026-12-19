import { Component, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideListPlus, lucidePlus } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../core/api';
import { plural } from '../core/format';
import type { Playlist, Selection } from '../core/models';

@Component({
  selector: 'app-add-to-playlist',
  imports: [NgIcon, HlmButtonImports, HlmDialogImports, HlmInputImports],
  providers: [provideIcons({ lucideListPlus, lucidePlus })],
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (stateChanged)="open.set($event === 'open')">
      <hlm-dialog-content class="sm:max-w-md" *hlmDialogPortal>
        <hlm-dialog-header>
          <h2 hlmDialogTitle>Add to playlist</h2>
          <p hlmDialogDescription>{{ countText() }}</p>
        </hlm-dialog-header>
        <form class="flex gap-2" (submit)="createAndAdd($event)">
          <input hlmInput class="flex-1" aria-label="New playlist name" placeholder="New playlist name" [value]="name()" (input)="name.set($any($event.target).value)" />
          <button hlmBtn type="submit" [disabled]="busy() || !name().trim()"><ng-icon name="lucidePlus" /> Create</button>
        </form>
        <div class="grid max-h-72 gap-1 overflow-y-auto">
          @for (playlist of playlists(); track playlist.id) {
            <button hlmBtn variant="ghost" type="button" class="justify-start" [disabled]="busy()" (click)="add(playlist.id)">
              <ng-icon name="lucideListPlus" class="text-primary" />
              <span class="truncate">{{ playlist.name }}</span>
              <span class="text-muted-foreground ms-auto text-xs tabular-nums">{{ playlist.track_count }}</span>
            </button>
          } @empty {
            <p class="text-muted-foreground py-6 text-center text-sm">No manual playlists yet.</p>
          }
        </div>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class AddToPlaylist {
  private readonly api = inject(Api);

  readonly open = model(false);
  readonly selection = input<Selection | null>(null);
  readonly count = input(1);
  readonly added = output<void>();

  protected readonly playlists = signal<Playlist[]>([]);
  protected readonly name = signal('');
  protected readonly busy = signal(false);
  protected readonly countText = computed(() => plural(this.count(), 'track'));

  constructor() {
    effect(() => {
      if (this.open()) untracked(() => void this.load());
    });
  }

  private async load(): Promise<void> {
    this.name.set('');
    try {
      // Smart playlists fill themselves from their rules.
      this.playlists.set((await this.api.playlists()).filter((p) => p.kind !== 'smart'));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async add(playlistId: number): Promise<void> {
    const selection = this.selection();
    if (!selection) return;
    this.busy.set(true);
    try {
      const result = await this.api.addToPlaylist(playlistId, selection);
      toast.success(`Added ${plural(result.added, 'track')}`);
      this.open.set(false);
      this.added.emit();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  protected async createAndAdd(event: Event): Promise<void> {
    event.preventDefault();
    const name = this.name().trim();
    if (!name) return;
    this.busy.set(true);
    try {
      const playlist = await this.api.createPlaylist({ name });
      await this.add(playlist.id);
    } catch (err) {
      toast.error(errorMessage(err));
      this.busy.set(false);
    }
  }
}
