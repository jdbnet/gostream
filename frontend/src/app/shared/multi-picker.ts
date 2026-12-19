import { Component, inject, input, model, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucidePlus, lucideX } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCommandImports } from '@spartan-ng/helm/command';
import { HlmPopoverImports } from '@spartan-ng/helm/popover';
import { errorMessage } from '../core/api';

export interface PickerOption {
  name: string;
  count: number;
}

/** Chips for the chosen values, and a searchable list to add more. */
@Component({
  selector: 'app-multi-picker',
  imports: [NgIcon, HlmBadgeImports, HlmButtonImports, HlmCommandImports, HlmPopoverImports],
  providers: [provideIcons({ lucidePlus, lucideX, lucideCheck })],
  host: { class: 'grid gap-2' },
  template: `
    <span class="text-sm font-medium">{{ label() }}</span>
    <div class="flex flex-wrap items-center gap-1.5">
      @for (value of values(); track value) {
        <span hlmBadge variant="secondary" class="gap-1">
          {{ value }}
          <button type="button" class="hover:text-foreground -me-1 grid size-4 place-items-center rounded-sm" [attr.aria-label]="'Remove ' + value" (click)="toggle(value)">
            <ng-icon name="lucideX" />
          </button>
        </span>
      }
      <hlm-popover (stateChanged)="$event === 'open' && lookup('')">
        <button hlmBtn hlmPopoverTrigger variant="outline" size="sm" type="button" [attr.aria-label]="'Add to ' + label()">
          <ng-icon name="lucidePlus" /> Add
        </button>
        <hlm-popover-content class="w-72 p-0" *hlmPopoverPortal="let ctx">
          <div hlmCommand [filter]="keepAll" (searchChange)="lookup($event)">
            <hlm-command-input [placeholder]="'Search ' + label().toLowerCase()" />
            <hlm-command-list class="max-h-64">
              <p *hlmCommandEmptyState hlmCommandEmpty>No matches</p>
              <hlm-command-group>
                @for (option of options(); track option.name) {
                  <button hlmCommandItem type="button" [value]="option.name" (selected)="toggle(option.name)">
                    <ng-icon name="lucideCheck" [class.invisible]="!values().includes(option.name)" />
                    <span class="truncate">{{ option.name }}</span>
                    <span class="text-muted-foreground ms-auto text-xs tabular-nums">{{ option.count }}</span>
                  </button>
                }
              </hlm-command-group>
            </hlm-command-list>
          </div>
        </hlm-popover-content>
      </hlm-popover>
    </div>
  `,
})
export class MultiPicker {
  readonly label = input.required<string>();
  readonly values = model.required<string[]>();
  readonly search = input.required<(q: string) => Promise<PickerOption[]>>();

  protected readonly options = signal<PickerOption[]>([]);
  protected readonly keepAll = () => true;
  private generation = 0;

  protected async lookup(q: string): Promise<void> {
    const generation = ++this.generation;
    try {
      const options = await this.search()(q.trim());
      if (generation === this.generation) this.options.set(options);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected toggle(value: string): void {
    this.values.update((values) => (values.includes(value) ? values.filter((v) => v !== value) : [...values, value]));
  }
}
