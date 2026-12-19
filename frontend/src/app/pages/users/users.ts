import { Component, computed, inject, signal } from '@angular/core';
import { FormField, form, minLength, required, email } from '@angular/forms/signals';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideKeyRound, lucidePlus, lucideTrash2 } from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { HlmTableImports } from '@spartan-ng/helm/table';
import { Api, errorMessage } from '../../core/api';
import { formatDay, initials } from '../../core/format';
import type { User } from '../../core/models';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { RowAction, RowMenu } from '../../shared/kit';

@Component({
  selector: 'app-users',
  imports: [FormField, NgIcon, HlmBadgeImports, HlmButtonImports, HlmDialogImports, HlmFieldImports, HlmInputImports, HlmTableImports, Confirm, RowMenu],
  providers: [provideIcons({ lucideKeyRound, lucidePlus, lucideTrash2 })],
  host: { class: 'flex max-w-4xl flex-col gap-4' },
  template: `
    <div class="flex flex-wrap items-center gap-2">
      <p class="text-muted-foreground text-sm">Everyone here can manage the whole station.</p>
      <button hlmBtn size="sm" class="ms-auto" type="button" (click)="openAdd()"><ng-icon name="lucidePlus" /> Add user</button>
    </div>

    <div class="overflow-x-auto rounded-lg border">
      <table hlmTable class="w-full">
        <thead hlmTHead class="bg-muted/50">
          <tr hlmTr>
            <th hlmTh>Name</th>
            <th hlmTh class="hidden sm:table-cell">Added</th>
            <th hlmTh>Sign-in</th>
            <th hlmTh><span class="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody hlmTBody>
          @for (user of users(); track user.id) {
            <tr hlmTr>
              <td hlmTd>
                <div class="flex items-center gap-3">
                  <span class="bg-muted grid size-8 shrink-0 place-items-center rounded-lg text-xs font-semibold" aria-hidden="true">{{ initials(user.name || user.email) }}</span>
                  <span class="grid min-w-0">
                    <span class="truncate font-medium">{{ user.name }} @if (user.id === me()) {<span class="text-muted-foreground font-normal">(you)</span>}</span>
                    <span class="text-muted-foreground truncate text-xs">{{ user.email }}</span>
                  </span>
                </div>
              </td>
              <td hlmTd class="text-muted-foreground hidden sm:table-cell">{{ formatDay(user.created_at) }}</td>
              <td hlmTd>
                <span hlmBadge [variant]="user.two_factor ? 'secondary' : 'outline'">{{ user.two_factor ? 'Two-factor' : 'Password' }}</span>
              </td>
              <td hlmTd><app-row-menu [actions]="menu(user)" [label]="user.name" /></td>
            </tr>
          }
        </tbody>
      </table>
    </div>

    <hlm-dialog [state]="dialog() ? 'open' : 'closed'" (stateChanged)="$event === 'closed' && dialog.set(null)">
      <hlm-dialog-content class="sm:max-w-md" *hlmDialogPortal>
        <hlm-dialog-header>
          <h2 hlmDialogTitle>{{ dialog() === 'add' ? 'Add user' : 'Reset password' }}</h2>
          <p hlmDialogDescription>{{ dialog() === 'add' ? 'Give them the password yourself; they can change it under Account.' : 'For ' + (target()?.email ?? '') }}</p>
        </hlm-dialog-header>
        <form class="grid gap-3" novalidate (submit)="submit($event)">
          @if (dialog() === 'add') {
            <div hlmField>
              <label hlmFieldLabel for="user-name">Name</label>
              <input hlmInput id="user-name" autocomplete="off" [formField]="fields.name" />
            </div>
            <div hlmField>
              <label hlmFieldLabel for="user-email">Email</label>
              <input hlmInput id="user-email" type="email" autocomplete="off" [formField]="fields.email" />
            </div>
          }
          <div hlmField>
            <label hlmFieldLabel for="user-password">Password</label>
            <input hlmInput id="user-password" type="password" autocomplete="new-password" [formField]="fields.password" />
            <p hlmFieldDescription>At least 10 characters.</p>
          </div>
          <hlm-dialog-footer>
            <button hlmBtn variant="outline" type="button" (click)="dialog.set(null)">Cancel</button>
            <button hlmBtn type="submit" [disabled]="invalid()">{{ dialog() === 'add' ? 'Add user' : 'Set password' }}</button>
          </hlm-dialog-footer>
        </form>
      </hlm-dialog-content>
    </hlm-dialog>

    <app-confirm [(open)]="deleteOpen" [title]="'Delete ' + (target()?.name ?? 'user') + '?'" description="They are signed out at once and cannot sign in again." (confirmed)="remove()" />
  `,
})
export class Users {
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  protected readonly formatDay = formatDay;
  protected readonly initials = initials;
  protected readonly me = computed(() => this.session.user()?.id);
  protected readonly users = signal<User[]>([]);
  protected readonly dialog = signal<'add' | 'password' | null>(null);
  protected readonly target = signal<User | null>(null);
  protected readonly deleteOpen = signal(false);

  private readonly model = signal({ name: '', email: '', password: '' });
  protected readonly fields = form(this.model, (path) => {
    required(path.name);
    required(path.email);
    email(path.email);
    required(path.password);
    minLength(path.password, 10);
  });
  protected readonly invalid = computed(() =>
    this.dialog() === 'add' ? this.fields().invalid() : this.fields.password().invalid(),
  );

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.users.set(await this.api.users());
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected openAdd(): void {
    this.model.set({ name: '', email: '', password: '' });
    this.dialog.set('add');
  }

  protected menu(user: User): RowAction[] {
    return [
      {
        label: 'Reset password',
        icon: 'lucideKeyRound',
        run: () => {
          this.target.set(user);
          this.model.set({ name: '', email: '', password: '' });
          this.dialog.set('password');
        },
      },
      {
        label: 'Delete',
        icon: 'lucideTrash2',
        destructive: true,
        disabled: user.id === this.me(),
        run: () => (this.target.set(user), this.deleteOpen.set(true)),
      },
    ];
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.invalid()) return;
    const { name, email, password } = this.model();
    try {
      if (this.dialog() === 'add') {
        await this.api.createUser({ name: name.trim(), email: email.trim(), password });
        toast.success('User added');
      } else {
        await this.api.setUserPassword(this.target()!.id, password);
        toast.success('Password changed');
      }
      this.dialog.set(null);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected async remove(): Promise<void> {
    try {
      await this.api.deleteUser(this.target()!.id);
      toast.success('User deleted');
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
}
