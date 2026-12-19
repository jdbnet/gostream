import { Service, signal } from '@angular/core';
import { toast } from '@spartan-ng/brain/sonner';

/** Listening to the station in the browser. It keeps playing while you move between pages. */
@Service()
export class Player {
  private audio: HTMLAudioElement | null = null;

  readonly playing = signal(false);
  readonly loading = signal(false);

  toggle(url: string): void {
    if (this.audio) this.stop();
    else this.play(url);
  }

  private play(url: string): void {
    if (!url) return;
    const audio = new Audio(url);
    this.audio = audio;
    this.playing.set(true);
    this.loading.set(true);
    audio.addEventListener('playing', () => this.loading.set(false));
    audio.addEventListener('waiting', () => this.loading.set(true));
    audio.addEventListener('ended', () => this.stop());
    audio.play().catch(() => {
      if (this.audio !== audio) return;
      this.stop();
      toast.error('Could not play the stream. Check the listen URL in Settings.');
    });
  }

  stop(): void {
    // Dropping the source stops the download: a paused live stream would otherwise buffer forever.
    this.audio?.pause();
    this.audio?.removeAttribute('src');
    this.audio?.load();
    this.audio = null;
    this.playing.set(false);
    this.loading.set(false);
  }

  /** Shows the track on lock screens and media keys. */
  describe(title: string, artist: string, artwork: string): void {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({ title, artist, artwork: artwork ? [{ src: artwork }] : [] });
  }
}
