import { useEffect } from 'react';

interface ShortcutHandlers {
  onTogglePlay: () => void;
  onToggleLyrics: () => void;
  onToggleQueue: () => void;
  onToggleSpectrum: () => void;
  onToggleDrawer: () => void;
  onToggleFullscreen: () => void;
  onToggleMiniPlayer: () => void;
  onSeekRelative: (deltaMs: number) => void;
  onVolumeRelative: (delta: number) => void;
  onEscape: () => void;
}

export function useKeyboardShortcuts(handlers: ShortcutHandlers) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        handlers.onEscape();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        handlers.onToggleDrawer();
        return;
      }

      if (e.key === 'F11') {
        e.preventDefault();
        handlers.onToggleFullscreen();
        return;
      }

      if (inInput) return;

      switch (e.key.toLowerCase()) {
        case ' ':
          e.preventDefault();
          handlers.onTogglePlay();
          break;
        case 'l':
          handlers.onToggleLyrics();
          break;
        case 'q':
          handlers.onToggleQueue();
          break;
        case 's':
          handlers.onToggleSpectrum();
          break;
        case 'e':
          handlers.onToggleDrawer();
          break;
        case 'f':
          handlers.onToggleFullscreen();
          break;
        case 'm':
          handlers.onToggleMiniPlayer();
          break;
        case 'arrowleft':
          e.preventDefault();
          handlers.onSeekRelative(-5000);
          break;
        case 'arrowright':
          e.preventDefault();
          handlers.onSeekRelative(5000);
          break;
        case 'arrowup':
          e.preventDefault();
          handlers.onVolumeRelative(0.05);
          break;
        case 'arrowdown':
          e.preventDefault();
          handlers.onVolumeRelative(-0.05);
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}
