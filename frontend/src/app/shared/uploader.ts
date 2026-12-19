import { Component, computed, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCloudUpload } from '@ng-icons/lucide';
import { HlmProgressImports } from '@spartan-ng/helm/progress';
import { HlmSpinnerImports } from '@spartan-ng/helm/spinner';

/** Drag-and-drop upload of several audio files, one after another, with progress. */
@Component({
  selector: 'app-uploader',
  imports: [NgIcon, HlmProgressImports, HlmSpinnerImports],
  providers: [provideIcons({ lucideCloudUpload })],
  host: { class: 'block' },
  template: `
    <label
      class="hover:border-primary/60 hover:bg-muted/40 focus-within:border-ring relative grid cursor-pointer justify-items-center gap-2 rounded-lg border-2 border-dashed p-6 text-center transition-colors"
      [class.border-primary]="over()"
      (dragenter)="over.set(true)"
      (dragleave)="over.set(false)"
      (drop)="over.set(false)"
    >
      <input type="file" accept="audio/*" multiple class="absolute inset-0 cursor-pointer opacity-0" (change)="pick($event)" />
      @if (busy()) {
        <hlm-spinner class="text-primary text-2xl" />
        <span class="text-sm font-medium" aria-live="polite">Uploading {{ done() + 1 }} of {{ total() }}</span>
        <span class="text-muted-foreground max-w-full truncate text-xs">{{ current() }}</span>
        <hlm-progress class="w-full max-w-xs" [value]="percent()" aria-label="Upload progress"><hlm-progress-indicator /></hlm-progress>
      } @else {
        <ng-icon name="lucideCloudUpload" class="text-primary text-3xl" aria-hidden="true" />
        <span class="text-sm font-medium">{{ label() }}</span>
        <span class="text-muted-foreground text-xs">Drop audio files here, or click to choose</span>
      }
    </label>
    @if (errors().length) {
      <ul class="text-destructive mt-2 grid gap-1 text-sm" role="alert">
        @for (error of errors(); track $index) {
          <li>{{ error }}</li>
        }
      </ul>
    }
  `,
})
export class Uploader {
  readonly endpoint = input.required<string>();
  readonly label = input('Upload');
  /** Extra form fields sent with every file. */
  readonly fields = input<Record<string, string>>({});
  readonly uploaded = output<void>();

  protected readonly over = signal(false);
  private readonly queue = signal<File[]>([]);
  protected readonly done = signal(0);
  protected readonly total = signal(0);
  protected readonly percent = signal(0);
  protected readonly errors = signal<string[]>([]);
  protected readonly busy = computed(() => this.queue().length > 0);
  protected readonly current = computed(() => this.queue()[0]?.name ?? '');

  protected pick(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length) return;
    const running = this.busy();
    if (!running) {
      this.done.set(0);
      this.total.set(0);
      this.errors.set([]);
    }
    this.total.update((n) => n + files.length);
    this.queue.update((queue) => [...queue, ...files]);
    if (!running) void this.work();
  }

  private async work(): Promise<void> {
    while (this.queue().length) {
      const file = this.queue()[0];
      this.percent.set(0);
      try {
        if (!file.type.startsWith('audio/')) throw new Error('Not an audio file');
        await this.send(file);
        this.uploaded.emit();
      } catch (err) {
        this.errors.update((list) => [...list, `${file.name}: ${(err as Error).message}`]);
      }
      this.done.update((n) => n + 1);
      this.queue.update((queue) => queue.slice(1));
    }
  }

  // XMLHttpRequest, because fetch cannot report upload progress.
  private send(file: File): Promise<void> {
    const body = new FormData();
    body.append('file', file);
    for (const [key, value] of Object.entries(this.fields())) body.append(key, value);
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) this.percent.set(Math.round((event.loaded / event.total) * 100));
      };
      request.onload = () => {
        if (request.status >= 200 && request.status < 300) return resolve();
        let message = `Upload failed (${request.status})`;
        try {
          message = (JSON.parse(request.responseText) as { error?: string }).error ?? message;
        } catch {
          // Not JSON.
        }
        reject(new Error(message));
      };
      request.onerror = () => reject(new Error('Network error'));
      request.open('POST', this.endpoint());
      request.send(body);
    });
  }
}
