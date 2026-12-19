import { Component, computed, inject, input, model, output, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCheckboxImports } from '@spartan-ng/helm/checkbox';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../core/api';
import { plural } from '../core/format';
import type { Selection } from '../core/models';

const FIELDS = [
  { key: 'artist', label: 'Artist' },
  { key: 'album_artist', label: 'Album artist' },
  { key: 'album', label: 'Album' },
  { key: 'genre', label: 'Genre' },
  { key: 'year', label: 'Year' },
] as const;

type Key = (typeof FIELDS)[number]['key'];

/** Changes the ticked tags on many tracks at once. A ticked, empty box clears that tag. */
@Component({
  selector: 'app-bulk-edit',
  imports: [HlmButtonImports, HlmCheckboxImports, HlmDialogImports, HlmInputImports],
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (stateChanged)="onState($event === 'open')">
      <hlm-dialog-content class="sm:max-w-md" *hlmDialogPortal>
        <hlm-dialog-header>
          <h2 hlmDialogTitle>Edit {{ countText() }}</h2>
          <p hlmDialogDescription>Tick the tags to change. A ticked, empty box clears the tag.</p>
        </hlm-dialog-header>
        <form class="grid gap-3" (submit)="save($event)">
          @for (field of fields; track field.key) {
            <div class="grid grid-cols-[auto_7rem_1fr] items-center gap-3">
              <hlm-checkbox [inputId]="'bulk-' + field.key" [checked]="ticked().has(field.key)" (checkedChange)="tick(field.key, $event)" />
              <label class="text-sm font-medium" [attr.for]="'bulk-' + field.key">{{ field.label }}</label>
              <input
                hlmInput
                [type]="field.key === 'year' ? 'number' : 'text'"
                [attr.aria-label]="'New ' + field.label.toLowerCase()"
                [value]="values()[field.key] ?? ''"
                (input)="type(field.key, $any($event.target).value)"
              />
            </div>
          }
          <hlm-dialog-footer class="mt-2">
            <button hlmBtn variant="outline" type="button" (click)="onState(false)">Cancel</button>
            <button hlmBtn type="submit" [disabled]="busy() || !ticked().size">Apply</button>
          </hlm-dialog-footer>
        </form>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class BulkEdit {
  private readonly api = inject(Api);

  readonly open = model(false);
  readonly selection = input<Selection | null>(null);
  readonly count = input(0);
  readonly saved = output<void>();

  protected readonly fields = FIELDS;
  protected readonly ticked = signal<ReadonlySet<Key>>(new Set());
  protected readonly values = signal<Partial<Record<Key, string>>>({});
  protected readonly busy = signal(false);
  protected readonly countText = computed(() => plural(this.count(), 'track'));

  protected onState(open: boolean): void {
    if (!open) {
      this.ticked.set(new Set());
      this.values.set({});
    }
    this.open.set(open);
  }

  protected tick(key: Key, on: boolean): void {
    this.ticked.update((set) => {
      const next = new Set(set);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  protected type(key: Key, value: string): void {
    this.values.update((values) => ({ ...values, [key]: value }));
    this.tick(key, true);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const selection = this.selection();
    if (!selection) return;
    const set: Record<string, string | number> = {};
    for (const key of this.ticked()) {
      const value = this.values()[key] ?? '';
      set[key] = key === 'year' ? Math.max(0, Math.trunc(Number(value)) || 0) : value;
    }
    this.busy.set(true);
    try {
      const result = await this.api.bulkEdit(selection, set);
      toast.success(`Updated ${plural(result.updated, 'track')}`);
      this.onState(false);
      this.saved.emit();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
