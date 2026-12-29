import { useState } from 'react';
import type { Track, UserPlaylist } from '../types';
import { IconClose, IconDisc, IconPlus } from './Icons';

export interface PlaylistPickerTarget {
  label: string;
  subtitle?: string;
  tracks: Track[];
}

interface Props {
  target: PlaylistPickerTarget | null;
  playlists: UserPlaylist[];
  onClose: () => void;
  onAddToPlaylist: (playlistId: string, tracks: Track[]) => Promise<void>;
  onCreateAndAdd: (name: string, description: string, tracks: Track[]) => Promise<void>;
}

export function PlaylistPickerModal({
  target,
  playlists,
  onClose,
  onAddToPlaylist,
  onCreateAndAdd,
}: Props) {
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);

  if (!target || target.tracks.length === 0) return null;

  const isMulti = target.tracks.length > 1;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onCreateAndAdd(trimmed, '', target.tracks);
      setNewName('');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async (plId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await onAddToPlaylist(plId, target.tracks);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Agregar a playlist"
    >
      <div className="w-full max-w-[400px] rounded-2xl bg-[#121219] border border-white/[0.12] shadow-2xl p-5 text-white">
        <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/[0.08]">
          <div className="min-w-0">
            <h3 className="font-display text-[16px] font-bold tracking-tight">
              {isMulti ? `Agregar ${target.tracks.length} canciones a playlist` : 'Agregar a playlist'}
            </h3>
            <p className="text-[12px] text-white/55 truncate mt-0.5">
              {target.label}
              {target.subtitle ? ` · ${target.subtitle}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 flex items-center justify-center rounded-md text-white/55 hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
            aria-label="Cerrar"
          >
            <IconClose size={14} />
          </button>
        </div>

        <form onSubmit={(e) => void handleCreate(e)} className="flex gap-2 mt-3.5">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={isMulti ? 'Crear nueva playlist y juntar...' : 'Nueva playlist...'}
            className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-white/[0.07] border border-white/[0.12] text-[13px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/30"
          />
          <button
            type="submit"
            disabled={!newName.trim() || busy}
            className="px-3 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 disabled:opacity-40 cursor-pointer shrink-0 flex items-center gap-1"
          >
            <IconPlus size={13} />
            <span>Crear</span>
          </button>
        </form>

        <div className="mt-3 max-h-[260px] overflow-y-auto aura-scroll flex flex-col gap-1">
          {playlists.length === 0 ? (
            <p className="text-[12px] text-white/45 text-center py-6">
              Aún no tienes playlists. Crea la primera arriba.
            </p>
          ) : (
            playlists.map((pl) => {
              const existingIds = new Set(pl.tracks.map((t) => t.id));
              const newCount = target.tracks.filter((t) => !existingIds.has(t.id)).length;
              const alreadyAll = newCount === 0;
              return (
                <button
                  key={pl.id}
                  type="button"
                  disabled={alreadyAll || busy}
                  onClick={() => void handleAdd(pl.id)}
                  className="flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg text-left hover:bg-white/[0.08] transition-colors cursor-pointer disabled:opacity-55"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-9 h-9 rounded-md bg-white/[0.07] flex items-center justify-center shrink-0">
                      <IconDisc size={16} className="text-white/45" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-white truncate">{pl.name}</div>
                      <div className="text-[11px] text-white/45 tabular-nums">
                        {pl.tracks.length} {pl.tracks.length === 1 ? 'pista' : 'pistas'}
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] text-white/60 shrink-0 tabular-nums">
                    {alreadyAll
                      ? isMulti
                        ? 'Ya agregadas'
                        : 'Agregada'
                      : isMulti
                      ? `Añadir +${newCount}`
                      : 'Añadir'}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
