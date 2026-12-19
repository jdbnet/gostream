import { Component, input, linkedSignal, model, output } from '@angular/core';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';

/** Asks for one name: a new playlist, a renamed timetable and so on. */
@Component({
  selector: 'app-name-dialog',
  imports: [HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports],
  template: `
    <hlm-dialog [state]="open() ? 'open' : 'closed'" (stateChanged)="open.set($event === 'open')">
      <hlm-dialog-content class="sm:max-w-sm" *hlmDialogPortal>
        <hlm-dialog-header>
          <h2 hlmDialogTitle>{{ title() }}</h2>
          @if (description()) {
            <p hlmDialogDescription>{{ description() }}</p>
          }
        </hlm-dialog-header>
        <form class="grid gap-4" (submit)="submit($event)">
          <div hlmField>
            <label hlmFieldLabel for="name-dialog">{{ label() }}</label>
            <input hlmInput id="name-dialog" autocomplete="off" required maxlength="200" [value]="name()" (input)="name.set($any($event.target).value)" />
          </div>
          <hlm-dialog-footer>
            <button hlmBtn variant="outline" type="button" (click)="open.set(false)">Cancel</button>
            <button hlmBtn type="submit" [disabled]="!name().trim()">{{ action() }}</button>
          </hlm-dialog-footer>
        </form>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class NameDialog {
  readonly open = model(false);
  readonly title = input.required<string>();
  readonly description = input('');
  readonly label = input('Name');
  readonly value = input('');
  readonly action = input('Save');
  readonly submitted = output<string>();
  protected readonly name = linkedSignal({
    source: () => ({ open: this.open(), value: this.value() }),
    computation: (source) => source.value,
  });

  protected submit(event: Event): void {
    event.preventDefault();
    const name = this.name().trim();
    if (!name) return;
    this.open.set(false);
    this.submitted.emit(name);
  }
}
