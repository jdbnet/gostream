import { Component, computed, input, linkedSignal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMic, lucideMusic } from '@ng-icons/lucide';
import { artworkUrl } from '../core/api';

/** Cover art, or an icon when there is none. Size it with a class on the element. */
@Component({
  selector: 'app-artwork',
  imports: [NgIcon],
  providers: [provideIcons({ lucideMusic, lucideMic })],
  host: { class: 'bg-muted text-muted-foreground @container grid shrink-0 place-items-center overflow-hidden rounded-md' },
  template: `
    @if (url() && !failed()) {
      <img [src]="url()" alt="" class="size-full object-cover" loading="lazy" decoding="async" (error)="failed.set(true)" />
    } @else {
      <ng-icon [name]="jingle() ? 'lucideMic' : 'lucideMusic'" class="text-[40cqw]" aria-hidden="true" />
    }
  `,
})
export class Artwork {
  readonly key = input<string | undefined | null>('');
  readonly jingle = input(false);
  protected readonly url = computed(() => (this.key() ? artworkUrl(this.key()!) : ''));
  protected readonly failed = linkedSignal({ source: this.url, computation: () => false });
}
