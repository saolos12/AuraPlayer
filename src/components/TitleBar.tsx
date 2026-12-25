import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import clsx from 'clsx';
import { BACKGROUND_STYLES, type AppView, type BackgroundStyle } from '../types';
import {
  IconClose,
  IconFullscreen,
  IconHome,
  IconLibrary,
  IconMaximize,
  IconMiniPlayer,
  IconMinimize,
} from './Icons';

interface Props {
  visible: boolean;
  isAndroid: boolean;
  sourceLabel: string;
  appView: AppView;
  hasTrack: boolean;
  onChangeAppView: (v: AppView) => void;
  backgroundStyle: BackgroundStyle;
  onChangeBackgroundStyle: (style: BackgroundStyle) => void;
  companionAvailable: boolean;
  companionAppName: string;
  companionMode: boolean;
  lanRemoteMode: boolean;
  onToggleCompanion: () => void;
  onExitLanRemote: () => void;
  onOpenDrawer: () => void;
  onToggleMiniPlayer: () => void;
  onToggleFullscreen: () => void;
  isFullscreen: boolean;
}

export function TitleBar({
  visible,
  isAndroid,
  sourceLabel,
  appView,
  hasTrack,
  onChangeAppView,
  backgroundStyle,
  onChangeBackgroundStyle,
  companionAvailable,
  companionAppName,
  companionMode,
  lanRemoteMode,
  onToggleCompanion,
  onExitLanRemote,
  onOpenDrawer,
  onToggleMiniPlayer,
  onToggleFullscreen,
  isFullscreen,
}: Props) {
  const win = isAndroid ? null : getCurrentWindow();
  const [bgMenuOpen, setBgMenuOpen] = useState(false);
  const bgMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!bgMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (bgMenuRef.current && !bgMenuRef.current.contains(e.target as Node)) {
        setBgMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBgMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [bgMenuOpen]);

  const currentBgLabel =
    BACKGROUND_STYLES.find((s) => s.id === backgroundStyle)?.label ?? 'Seda';

  return (
    <header
      data-tauri-drag-region={!isAndroid || undefined}
      className={clsx(
        'fixed top-0 left-0 right-0 z-30 flex items-center justify-between transition-opacity duration-300',
        isAndroid ? 'min-h-[52px] px-4 pt-[env(safe-area-inset-top)] pb-1' : 'h-[42px] px-4',
        visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
      )}
    >
      <div className="flex items-center gap-2.5 min-w-0" data-tauri-drag-region={!isAndroid || undefined}>
        <div className="flex items-center gap-2 pointer-events-none">
          <svg width="16" height="16" viewBox="0 0 24 24" className="shrink-0">
            <circle cx="12" cy="12" r="9" fill="none" stroke="var(--aura-accent)" strokeWidth="1.9" />
            <circle cx="12" cy="12" r="2.6" fill="var(--aura-accent)" />
          </svg>
          <span className="font-display text-[13px] font-semibold tracking-tight text-white/92">
            AuraPlayer
          </span>
        </div>

        {appView === 'player' ? (
          <button
            onClick={() => onChangeAppView('home')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium text-white/82 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            title="Volver a Inicio y Biblioteca"
          >
            <IconHome size={14} />
            <span>Inicio</span>
          </button>
        ) : hasTrack ? (
          <button
            onClick={() => onChangeAppView('player')}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium bg-white/12 text-white hover:bg-white/18 transition-colors cursor-pointer"
            title="Abrir reproductor completo"
          >
            <span>Reproductor</span>
          </button>
        ) : null}

        <button
          onClick={onOpenDrawer}
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-medium text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          title="Explorar y Biblioteca (E / Ctrl+K)"
        >
          <IconLibrary size={14} />
          <span>Panel</span>
        </button>

        <div className="relative" ref={bgMenuRef}>
          <button
            onClick={() => setBgMenuOpen((o) => !o)}
            aria-expanded={bgMenuOpen}
            aria-haspopup="menu"
            className={clsx(
              'flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[12px] font-medium transition-colors cursor-pointer whitespace-nowrap',
              bgMenuOpen
                ? 'bg-white/14 text-white'
                : 'text-white/72 hover:text-white hover:bg-white/10'
            )}
            title="Cambiar estilo del fondo animado"
          >
            <span className="text-white/50 hidden sm:inline">Fondo ·</span>
            <span>{currentBgLabel}</span>
          </button>

          {bgMenuOpen && (
            <div
              role="menu"
              className="absolute left-0 top-full mt-1.5 min-w-[232px] p-1.5 grid grid-cols-2 gap-1 rounded-lg bg-[#121218]/95 border border-white/[0.12] shadow-xl z-50"
            >
              {BACKGROUND_STYLES.map((style) => {
                const active = style.id === backgroundStyle;
                return (
                  <button
                    key={style.id}
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => {
                      onChangeBackgroundStyle(style.id);
                      setBgMenuOpen(false);
                    }}
                    className={clsx(
                      'w-full px-2.5 py-1.5 rounded-md text-left text-[12px] flex items-center justify-between gap-2 transition-colors cursor-pointer whitespace-nowrap',
                      active
                        ? 'bg-white/14 text-white font-semibold'
                        : 'text-white/72 hover:text-white hover:bg-white/[0.08]'
                    )}
                  >
                    <span>{style.label}</span>
                    {active && (
                      <span
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ background: 'var(--aura-accent)' }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {sourceLabel && (
          <span className="hidden sm:inline-block text-[11px] font-medium text-white/50 truncate max-w-[180px] pointer-events-none">
            {sourceLabel}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1">
        {lanRemoteMode && (
          <button
            onClick={onExitLanRemote}
            className="mr-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white/18 text-white hover:bg-white/25 transition-colors cursor-pointer flex items-center gap-1.5"
            title="Desconectar del control remoto LAN"
          >
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: 'var(--aura-accent)' }} />
            <span>PC Remoto</span>
          </button>
        )}

        {companionAvailable && !lanRemoteMode && (
          <button
            onClick={onToggleCompanion}
            className={clsx(
              'mr-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer flex items-center gap-1.5',
              companionMode
                ? 'bg-white/18 text-white'
                : 'text-white/65 hover:text-white hover:bg-white/10'
            )}
            title={`Usar audio/metadatos de ${companionAppName}`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full"
              style={{ background: companionMode ? 'var(--aura-accent)' : 'rgba(255,255,255,0.45)' }}
            />
            <span className="max-w-[110px] truncate">
              {companionMode ? companionAppName : companionAppName}
            </span>
          </button>
        )}

        {!isAndroid && win && (
          <>
            <button
              onClick={onToggleMiniPlayer}
              className="w-8 h-7 flex items-center justify-center rounded-md text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              title="Mini-Player flotante (M)"
              aria-label="Activar Mini-Player"
            >
              <IconMiniPlayer size={14} />
            </button>

            <button
              onClick={onToggleFullscreen}
              className={clsx(
                'w-8 h-7 flex items-center justify-center rounded-md transition-colors cursor-pointer',
                isFullscreen ? 'text-white bg-white/14' : 'text-white/65 hover:text-white hover:bg-white/10'
              )}
              title="Pantalla completa (F)"
              aria-label="Pantalla completa"
            >
              <IconFullscreen size={14} />
            </button>

            <div className="w-px h-3.5 bg-white/12 mx-1" />

            <button
              onClick={() => void win.minimize()}
              className="w-8 h-7 flex items-center justify-center rounded-md text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Minimizar"
            >
              <IconMinimize size={13} />
            </button>
            <button
              onClick={() => void win.toggleMaximize()}
              className="w-8 h-7 flex items-center justify-center rounded-md text-white/65 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Maximizar"
            >
              <IconMaximize size={11} />
            </button>
            <button
              onClick={() => void win.close()}
              className="w-8 h-7 flex items-center justify-center rounded-md text-white/65 hover:text-white hover:bg-red-500/80 transition-colors cursor-pointer"
              aria-label="Cerrar"
            >
              <IconClose size={13} />
            </button>
          </>
        )}
      </div>
    </header>
  );
}
