import { Service, signal } from '@angular/core';

@Service()
export class Theme {
  readonly dark = signal(document.documentElement.classList.contains('dark'));

  toggle(): void {
    const value = !this.dark();
    this.dark.set(value);
    document.documentElement.classList.toggle('dark', value);
    localStorage.setItem('gostream-theme', value ? 'dark' : 'light');
  }
}
