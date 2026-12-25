import clsx from 'clsx';
import type { UpdateInfo } from '../types';
import { bridgeOpenExternalUrl } from '../platform/bridge';
import { IconClose } from './Icons';

interface Props {
  info: UpdateInfo;
  isAndroid: boolean;
  onDismiss: () => void;
}

export function UpdateBanner({ info, isAndroid, onDismiss }: Props) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={clsx(
        'fixed z-50 rounded-xl bg-[#14141b]/95 border border-white/[0.14] shadow-2xl p-3.5 text-white',
        isAndroid
          ? 'left-3 right-3 top-[calc(env(safe-area-inset-top)+56px)]'
          : 'right-4 top-[52px] w-[328px]'
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ background: 'var(--aura-accent)' }}
            />
            <span className="text-[12.5px] font-semibold tracking-tight truncate">
              Actualización disponible · v{info.latestVersion}
            </span>
          </div>
          <p className="text-[11px] text-white/52 mt-0.5 tabular-nums">
            Tienes instalada v{info.currentVersion}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="w-6 h-6 flex items-center justify-center rounded-md text-white/55 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          aria-label="Cerrar aviso de actualización"
        >
          <IconClose size={13} />
        </button>
      </div>

      {info.releaseNotes && (
        <p className="text-[11.5px] text-white/70 mt-2 leading-snug line-clamp-2">
          {info.releaseNotes}
        </p>
      )}

      <div className="flex items-center gap-2 mt-3">
        <button
          type="button"
          onClick={() => void bridgeOpenExternalUrl(info.downloadUrl).catch(() => {})}
          className="flex-1 px-3 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 transition-colors cursor-pointer"
        >
          Descargar actualización
        </button>
        <button
          type="button"
          onClick={() => void bridgeOpenExternalUrl(info.releaseUrl).catch(() => {})}
          className="px-3 py-1.5 rounded-lg bg-white/[0.08] text-white/82 text-[12px] font-medium hover:bg-white/14 transition-colors cursor-pointer"
        >
          Notas
        </button>
      </div>
    </div>
  );
}
