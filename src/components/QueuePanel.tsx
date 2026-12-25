import clsx from 'clsx';
import type { Track } from '../types';
import { formatTime, resolveMediaSrc } from '../utils/format';
import { IconChevronDown, IconChevronUp, IconDisc, IconTrash } from './Icons';

interface Props {
  queue: Track[];
  currentIndex: number;
  onPlayAt: (idx: number) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (idx: number) => void;
  onClear: () => void;
}

export function QueuePanel({ queue, currentIndex, onPlayAt, onMove, onRemove, onClear }: Props) {
  return (
    <div className="h-full flex flex-col min-h-0 px-4 lg:px-8 pt-6 pb-4">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 className="font-display text-[18px] font-semibold text-white tracking-tight">
            Cola de reproducción
          </h2>
          <p className="text-[12px] text-white/48 mt-0.5 tabular-nums">
            {queue.length} {queue.length === 1 ? 'pista' : 'pistas'} en espera
          </p>
        </div>
        {queue.length > 0 && (
          <button
            onClick={onClear}
            className="text-[12px] text-white/55 hover:text-white px-2.5 py-1 rounded-md hover:bg-white/10 transition-colors cursor-pointer"
          >
            Limpiar
          </button>
        )}
      </div>

      {queue.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center">
          <p className="text-[15px] font-medium text-white/65">Tu cola está vacía</p>
          <p className="text-[12px] text-white/42 mt-1.5 max-w-xs">
            Agrega canciones desde Biblioteca o Explorar para mezclar FLAC locales y streaming abierto.
          </p>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto aura-scroll pr-1 flex flex-col gap-1">
          {queue.map((t, idx) => {
            const active = idx === currentIndex;
            const art = resolveMediaSrc(t.artworkUrl);
            return (
              <div
                key={`${t.id}-${idx}`}
                className={clsx(
                  'group flex items-center gap-3 px-2.5 py-2 rounded-lg transition-colors',
                  active ? 'bg-white/12' : 'hover:bg-white/[0.06]'
                )}
              >
                <button
                  onClick={() => onPlayAt(idx)}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-md overflow-hidden shrink-0 bg-white/6 flex items-center justify-center">
                    {art ? (
                      <img src={art} alt="" className="w-full h-full object-cover" loading="lazy" />
                    ) : (
                      <IconDisc size={18} className="text-white/30" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div
                      className={clsx(
                        'text-[13px] font-medium truncate',
                        active ? 'text-white' : 'text-white/88'
                      )}
                      style={active ? { color: 'var(--aura-accent)' } : undefined}
                    >
                      {t.title}
                    </div>
                    <div className="text-[11px] text-white/50 truncate">
                      {t.artist} · {t.providerLabel}
                    </div>
                  </div>
                </button>

                <div className="hidden group-hover:flex items-center gap-0.5">
                  <button
                    onClick={() => onMove(idx, idx - 1)}
                    disabled={idx === 0}
                    className="w-6 h-6 flex items-center justify-center rounded text-white/50 hover:text-white hover:bg-white/10 disabled:opacity-25 cursor-pointer"
                    aria-label="Subir"
                  >
                    <IconChevronUp size={13} />
                  </button>
                  <button
                    onClick={() => onMove(idx, idx + 1)}
                    disabled={idx === queue.length - 1}
                    className="w-6 h-6 flex items-center justify-center rounded text-white/50 hover:text-white hover:bg-white/10 disabled:opacity-25 cursor-pointer"
                    aria-label="Bajar"
                  >
                    <IconChevronDown size={13} />
                  </button>
                  <button
                    onClick={() => onRemove(idx)}
                    className="w-6 h-6 flex items-center justify-center rounded text-white/50 hover:text-red-300 hover:bg-white/10 cursor-pointer"
                    aria-label="Quitar"
                  >
                    <IconTrash size={12} />
                  </button>
                </div>

                <span className="text-[11px] text-white/42 tabular-nums shrink-0 group-hover:hidden">
                  {t.isLive ? 'LIVE' : formatTime(t.durationMs)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
