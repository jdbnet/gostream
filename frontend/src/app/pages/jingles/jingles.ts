import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideClock,
  lucideListStart,
  lucideMic,
  lucidePause,
  lucidePencil,
  lucidePlay,
  lucidePlus,
  lucideRadio,
  lucideTrash2,
} from '@ng-icons/lucide';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmBadgeImports } from '@spartan-ng/helm/badge';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmSelectImports } from '@spartan-ng/helm/select';
import { HlmSwitchImports } from '@spartan-ng/helm/switch';
import { Api, errorMessage } from '../../core/api';
import { formatDay, formatDuration, plural } from '../../core/format';
import type { Jingle, JingleGroup } from '../../core/models';
import { Confirm } from '../../shared/confirm';
import { Empty, RowAction, RowMenu } from '../../shared/kit';
import { NameDialog } from '../../shared/name-dialog';
import { Uploader } from '../../shared/uploader';

@Component({
  selector: 'app-jingles',
  imports: [
    NgIcon, HlmBadgeImports, HlmButtonImports, HlmCardImports, HlmSelectImports, HlmSwitchImports, Confirm, Empty,
    NameDialog, RowMenu, Uploader,
  ],
  providers: [
    provideIcons({ lucideClock, lucideListStart, lucideMic, lucidePause, lucidePencil, lucidePlay, lucidePlus, lucideRadio, lucideTrash2 }),
  ],
  host: { class: 'flex flex-col gap-4' },
  templateUrl: './jingles.html',
})
export class Jingles {
  private readonly api = inject(Api);
  private audio: HTMLAudioElement | null = null;

  protected readonly formatDay = formatDay;
  protected readonly formatDuration = formatDuration;
  protected readonly plural = plural;
  protected readonly jingles = signal<Jingle[] | null>(null);
  protected readonly groups = signal<JingleGroup[]>([]);
  /** -1 shows every jingle. */
  protected readonly filter = signal(-1);
  protected readonly shown = computed(() => {
    const jingles = this.jingles() ?? [];
    return this.filter() < 0 ? jingles : jingles.filter((j) => j.group_id === this.filter());
  });
  protected readonly previewing = signal(0);
  protected readonly groupLabel = (id: number) => this.groups().find((g) => g.id === id)?.name ?? 'No group';
  protected readonly uploadFields = computed<Record<string, string>>(() => (this.filter() > 0 ? { group_id: String(this.filter()) } : ({} as Record<string, string>)));

  protected readonly renaming = signal<Jingle | null>(null);
  protected readonly renameOpen = signal(false);
  protected readonly deleting = signal<Jingle | null>(null);
  protected readonly deleteOpen = signal(false);
  protected readonly editingGroup = signal<JingleGroup | null>(null);
  protected readonly groupOpen = signal(false);
  protected readonly deletingGroup = signal<JingleGroup | null>(null);
  protected readonly deleteGroupOpen = signal(false);

  constructor() {
    void this.load();
    inject(DestroyRef).onDestroy(() => this.audio?.pause());
  }

  protected async load(): Promise<void> {
    try {
      const [jingles, groups] = await Promise.all([this.api.jingles(), this.api.jingleGroups()]);
      this.jingles.set(jingles ?? []);
      this.groups.set(groups);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  protected count(groupId: number): number {
    return this.jingles()?.filter((j) => j.group_id === groupId).length ?? 0;
  }

  protected preview(jingle: Jingle): void {
    this.audio?.pause();
    if (this.previewing() === jingle.id) {
      this.previewing.set(0);
      return;
    }
    const audio = new Audio(`/api/jingles/${jingle.id}/audio`);
    this.audio = audio;
    this.previewing.set(jingle.id);
    audio.addEventListener('ended', () => this.previewing.set(0));
    audio.play().catch(() => {
      if (this.audio !== audio) return;
      this.previewing.set(0);
      toast.error('Could not play that jingle');
    });
  }

  protected menu(jingle: Jingle): RowAction[] {
    return [
      { label: 'Play next', icon: 'lucideListStart', run: () => void this.act(() => this.api.queueJingle(jingle.id), `“${jingle.name}” will play next`) },
      { label: 'Play now', icon: 'lucideRadio', run: () => void this.act(() => this.api.queueJingle(jingle.id, true), `Playing “${jingle.name}”`) },
      { label: 'Rename', icon: 'lucidePencil', run: () => (this.renaming.set(jingle), this.renameOpen.set(true)) },
      { label: 'Delete', icon: 'lucideTrash2', destructive: true, run: () => (this.deleting.set(jingle), this.deleteOpen.set(true)) },
    ];
  }

  protected async move(jingle: Jingle, groupId: number): Promise<void> {
    if (groupId === jingle.group_id) return;
    await this.act(() => this.api.updateJingle(jingle.id, { group_id: groupId }));
  }

  protected async rename(name: string): Promise<void> {
    const jingle = this.renaming();
    if (jingle) await this.act(() => this.api.updateJingle(jingle.id, { name }), 'Renamed');
  }

  protected async remove(): Promise<void> {
    const jingle = this.deleting();
    if (jingle) await this.act(() => this.api.deleteJingle(jingle.id), 'Jingle deleted');
  }

  protected editGroup(group: JingleGroup | null): void {
    this.editingGroup.set(group);
    this.groupOpen.set(true);
  }

  protected async saveGroup(name: string): Promise<void> {
    const group = this.editingGroup();
    await this.act(() => this.api.saveJingleGroup({ id: group?.id, name, top_of_hour: group?.top_of_hour ?? false }));
  }

  protected async setTopOfHour(group: JingleGroup, on: boolean): Promise<void> {
    await this.act(() => this.api.saveJingleGroup({ ...group, top_of_hour: on }));
  }

  protected async removeGroup(): Promise<void> {
    const group = this.deletingGroup();
    if (!group) return;
    if (this.filter() === group.id) this.filter.set(-1);
    await this.act(() => this.api.deleteJingleGroup(group.id), 'Group deleted');
  }

  private async act(work: () => Promise<unknown>, message = ''): Promise<void> {
    try {
      await work();
      if (message) toast.success(message);
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }
}
