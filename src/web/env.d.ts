/// <reference types="vite/client" />

interface Window {
  /** Defined in public/theme.js. */
  optaqTheme?: { toggle(): void };
}

interface Navigator {
  /** iOS only: true when opened from the home screen. */
  standalone?: boolean;
}
