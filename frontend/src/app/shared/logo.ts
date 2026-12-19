import { Component, input } from '@angular/core';

/** The GoStream mark: a transmitter dot with its signal going out both ways. */
@Component({
  selector: 'app-logo',
  host: { class: 'inline-block shrink-0', '[attr.aria-hidden]': 'label() ? null : "true"' },
  template: `
    <svg viewBox="0 0 48 48" fill="none" class="block size-full" [attr.role]="label() ? 'img' : null" [attr.aria-label]="label() || null">
      <circle cx="24" cy="24" r="5" fill="var(--primary)" />
      <path d="M15.5 15.5a12 12 0 0 0 0 17M32.5 15.5a12 12 0 0 1 0 17" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" />
      <path d="M9.8 9.8a20 20 0 0 0 0 28.4M38.2 9.8a20 20 0 0 1 0 28.4" stroke="var(--primary)" stroke-width="3.5" stroke-linecap="round" />
    </svg>
  `,
})
export class Logo {
  /** Set when the mark stands alone; leave empty when a product name sits next to it. */
  readonly label = input('');
}
