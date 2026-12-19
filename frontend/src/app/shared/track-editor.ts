import { Component, computed, inject, input, linkedSignal, model, output, signal } from '@angular/core';
import { FormField, form, required } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideImagePlus, lucideTrash2 } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../core/api';
import { formatDuration, plural } from '../core/format';
import type { Track } from '../core/models';
import { Artwork } from './artwork';
import { Confirm } from './confirm';

@Component({
  selector: 'app-track-editor',
  imports: [FormField, NgIcon, HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports, Artwork, Confirm],
  providers: [provideIcons({ lucideImagePlus, lucideTrash2 })],
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (stateChanged)="open.set($event === 'open')">
      <hlm-dialog-content class="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl" *hlmDialogPortal>
        <hlm-dialog-header class="min-w-0">
          <h2 hlmDialogTitle class="truncate pe-6">{{ track()?.title || 'Track' }}</h2>
          <p hlmDialogDescription>{{ details() }}</p>
        </hlm-dialog-header>
        @if (track()) {
          <label class="group has-focus-visible:ring-ring relative mx-auto block size-40 cursor-pointer rounded-lg has-focus-visible:ring-2">
            <app-artwork class="size-40 rounded-lg" [key]="artworkKey()" />
            <span class="absolute inset-0 grid place-items-center rounded-lg bg-black/55 text-sm text-white opacity-0 transition-opacity group-has-focus-visible:opacity-100 group-hover:opacity-100">
              <span class="flex items-center gap-1.5"><ng-icon name="lucideImagePlus" aria-hidden="true" /> Replace artwork</span>
            </span>
            <input type="file" accept="image/jpeg,image/png,image/webp" class="sr-only" aria-label="Replace artwork" [disabled]="busy()" (change)="replaceArtwork($event)" />
          </label>
          <form class="grid grid-cols-2 gap-3" novalidate (submit)="save($event)">
            <div hlmField class="col-span-2">
              <label hlmFieldLabel for="track-title">Title</label>
              <input hlmInput id="track-title" [formField]="fields.title" />
              @if (fields.title().invalid()) {
                <p hlmFieldError>Title is required.</p>
              }
            </div>
            <div hlmField>
              <label hlmFieldLabel for="track-artist">Artist</label>
              <input hlmInput id="track-artist" [formField]="fields.artist" />
            </div>
            <div hlmField>
              <label hlmFieldLabel for="track-album-artist">Album artist</label>
              <input hlmInput id="track-album-artist" [formField]="fields.album_artist" />
            </div>
            <div hlmField class="col-span-2">
              <label hlmFieldLabel for="track-album">Album</label>
              <input hlmInput id="track-album" [formField]="fields.album" />
            </div>
            <div hlmField>
              <label hlmFieldLabel for="track-genre">Genre</label>
              <input hlmInput id="track-genre" [formField]="fields.genre" />
            </div>
            <div hlmField>
              <label hlmFieldLabel for="track-year">Year</label>
              <input hlmInput id="track-year" type="number" [formField]="fields.year" />
            </div>
            <div hlmField>
              <label hlmFieldLabel for="track-number">Track number</label>
              <input hlmInput id="track-number" type="number" [formField]="fields.track_number" />
            </div>
            <div hlmField>
              <label hlmFieldLabel for="track-disc">Disc number</label>
              <input hlmInput id="track-disc" type="number" [formField]="fields.disc_number" />
            </div>
            <hlm-dialog-footer class="col-span-2 mt-2 flex-row justify-between sm:justify-between">
              <button hlmBtn variant="ghost" type="button" class="text-destructive" [disabled]="busy()" (click)="confirming.set(true)">
                <ng-icon name="lucideTrash2" /> Delete
              </button>
              <button hlmBtn type="submit" [disabled]="busy() || fields().invalid()">Save</button>
            </hlm-dialog-footer>
          </form>
        }
      </hlm-dialog-content>
    </hlm-dialog>
    <app-confirm
      [(open)]="confirming"
      title="Delete this track?"
      [description]="'“' + (track()?.title ?? '') + '” and its audio file will be removed. This cannot be undone.'"
      (confirmed)="remove()"
    />
  `,
})
export class TrackEditor {
  private readonly api = inject(Api);

  readonly open = model(false);
  readonly track = input<Track | null>(null);
  readonly saved = output<Track>();
  readonly deleted = output<number>();

  private readonly draft = linkedSignal(() => {
    const t = this.track();
    this.open();
    return {
      title: t?.title ?? '',
      artist: t?.artist ?? '',
      album: t?.album ?? '',
      album_artist: t?.album_artist ?? '',
      genre: t?.genre ?? '',
      year: t?.year ?? 0,
      track_number: t?.track_number ?? 0,
      disc_number: t?.disc_number ?? 0,
    };
  });
  protected readonly fields = form(this.draft, (path) => required(path.title));
  protected readonly artworkKey = linkedSignal(() => this.track()?.artwork_s3_key ?? '');
  protected readonly busy = signal(false);
  protected readonly confirming = signal(false);
  protected readonly details = computed(() => {
    const t = this.track();
    if (!t) return '';
    return [formatDuration(t.duration_seconds), t.bitrate ? `${t.bitrate} kbps` : '', plural(t.play_count, 'play')]
      .filter(Boolean)
      .join(' · ');
  });

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const track = this.track();
    if (!track || this.fields().invalid()) return;
    const draft = this.draft();
    // An emptied number input reads as NaN.
    const whole = (n: number) => (Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : 0);
    await this.run(async () => {
      const updated = await this.api.updateTrack(track.id, {
        ...draft,
        year: whole(draft.year),
        track_number: whole(draft.track_number),
        disc_number: whole(draft.disc_number),
      });
      toast.success('Track updated');
      this.saved.emit(updated);
      this.open.set(false);
    });
  }

  protected async replaceArtwork(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const track = this.track();
    if (!file || !track) return;
    await this.run(async () => {
      const updated = await this.api.replaceArtwork(track.id, file);
      this.artworkKey.set(updated.artwork_s3_key);
      toast.success('Artwork updated');
      this.saved.emit(updated);
    });
  }

  protected async remove(): Promise<void> {
    const track = this.track();
    if (!track) return;
    await this.run(async () => {
      await this.api.deleteTrack(track.id);
      toast.success('Track deleted');
      this.deleted.emit(track.id);
      this.open.set(false);
    });
  }

  private async run(work: () => Promise<void>): Promise<void> {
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
