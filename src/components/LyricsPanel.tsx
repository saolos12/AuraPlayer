import { useEffect, useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import type { LyricLine, LyricsPayload } from '../types';
import { IconTranslate } from './Icons';

interface Props {
  lyrics: LyricsPayload | null;
  loading: boolean;
  positionMs: number;
  isPlaying: boolean;
  offsetMs: number;
  onChangeOffset: (delta: number) => void;
  onResetOffset: () => void;
  onSeek: (ms: number) => void;
  showTranslation: boolean;
  translating: boolean;
  translations: string[];
  onToggleTranslation: () => void;
  hasTrack: boolean;
}

// Slight visual look-ahead so line transitions land perceptually on the vocal attack.
const LINE_LEAD_MS = 90;
const SCROLL_DURATION_MS = 200;

function findActiveIndex(lines: LyricLine[], tMs: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tMs >= lines[mid].startMs) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function LyricsPanel({
  lyrics,
  loading,
  positionMs,
  isPlaying,
  offsetMs,
  onChangeOffset,
  onResetOffset,
  onSeek,
  showTranslation,
  translating,
  translations,
  onToggleTranslation,
  hasTrack,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<(HTMLButtonElement | HTMLDivElement | null)[]>([]);
  const [userScrolling, setUserScrolling] = useState(false);
  const scrollTimerRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  // High-frequency internal clock anchored to incoming positionMs for 60fps line transitions.
  const clockRef = useRef({ baseMs: positionMs, basePerf: performance.now(), playing: isPlaying });
  const offsetRef = useRef(offsetMs);
  const lyricsRef = useRef(lyrics);
  const activeIndexRef = useRef(-1);
  const lastLiveUpdateRef = useRef(0);

  offsetRef.current = offsetMs;
  lyricsRef.current = lyrics;

  const [activeIndex, setActiveIndex] = useState(-1);
  const [liveMs, setLiveMs] = useState(() => Math.max(0, positionMs + offsetMs));

  // Anchor internal clock whenever upstream positionMs or isPlaying updates.
  useEffect(() => {
    const now = performance.now();
    const prev = clockRef.current;
    const est = prev.playing ? prev.baseMs + (now - prev.basePerf) : prev.baseMs;
    const drift = Math.abs(positionMs - est);

    let nextBase = positionMs;
    const softBlend = isPlaying && prev.playing && drift < 90;
    if (softBlend) {
      nextBase = est * 0.45 + positionMs * 0.55;
    }
    clockRef.current = { baseMs: nextBase, basePerf: now, playing: isPlaying };

    if (!softBlend || !isPlaying) {
      const eff = Math.max(0, nextBase + offsetRef.current);
      setLiveMs(eff);
      lastLiveUpdateRef.current = now;
      if (lyrics?.synced && lyrics.lines.length > 0) {
        const idx = findActiveIndex(lyrics.lines, eff + LINE_LEAD_MS);
        if (idx !== activeIndexRef.current) {
          activeIndexRef.current = idx;
          setActiveIndex(idx);
        }
      }
    }
  }, [positionMs, isPlaying, lyrics]);

  // Immediately re-evaluate active line on lyrics or offset change.
  useEffect(() => {
    const now = performance.now();
    const c = clockRef.current;
    const est = c.playing ? c.baseMs + (now - c.basePerf) : c.baseMs;
    const eff = Math.max(0, est + offsetMs);
    setLiveMs(eff);
    lastLiveUpdateRef.current = now;
    if (!lyrics?.synced || !lyrics.lines.length) {
      activeIndexRef.current = -1;
      setActiveIndex(-1);
      return;
    }
    const idx = findActiveIndex(lyrics.lines, eff + LINE_LEAD_MS);
    activeIndexRef.current = idx;
    setActiveIndex(idx);
  }, [lyrics, offsetMs]);

  // 60fps rAF loop running only while playing synced lyrics.
  useEffect(() => {
    if (!isPlaying || !lyrics?.synced || !lyrics.lines.length) return;
    let rafId = 0;

    const tick = (now: number) => {
      const curLyrics = lyricsRef.current;
      if (curLyrics?.synced && curLyrics.lines.length > 0) {
        const c = clockRef.current;
        const est = c.baseMs + (now - c.basePerf);
        const eff = Math.max(0, est + offsetRef.current);
        const idx = findActiveIndex(curLyrics.lines, eff + LINE_LEAD_MS);

        if (idx !== activeIndexRef.current) {
          activeIndexRef.current = idx;
          setActiveIndex(idx);
          setLiveMs(eff);
          lastLiveUpdateRef.current = now;
        } else if (idx >= 0) {
          const line = curLyrics.lines[idx];
          const needsFrame = line.isInterlude || (line.words && line.words.length > 0);
          if (needsFrame && now - lastLiveUpdateRef.current >= 24) {
            setLiveMs(eff);
            lastLiveUpdateRef.current = now;
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, lyrics]);

  const cancelScrollAnim = () => {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  };

  // Fast 200ms cubic ease-out auto-scroll (replaces sluggish native smooth scroll).
  useEffect(() => {
    if (userScrolling || activeIndex < 0) return;
    const el = lineRefs.current[activeIndex];
    const container = containerRef.current;
    if (!el || !container) return;

    const targetTop = Math.max(0, el.offsetTop - container.clientHeight * 0.36 + el.clientHeight * 0.5);
    const startTop = container.scrollTop;
    const delta = targetTop - startTop;
    if (Math.abs(delta) < 1) return;

    cancelScrollAnim();
    const startTime = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - startTime) / SCROLL_DURATION_MS);
      const ease = 1 - Math.pow(1 - t, 3);
      container.scrollTop = startTop + delta * ease;
      if (t < 1) {
        scrollRafRef.current = requestAnimationFrame(step);
      } else {
        scrollRafRef.current = null;
      }
    };
    scrollRafRef.current = requestAnimationFrame(step);

    return cancelScrollAnim;
  }, [activeIndex, userScrolling]);

  useEffect(() => {
    return () => {
      cancelScrollAnim();
      if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    };
  }, []);

  const handleManualScroll = () => {
    cancelScrollAnim();
    setUserScrolling(true);
    if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
    scrollTimerRef.current = window.setTimeout(() => setUserScrolling(false), 3800);
  };

  // Map non-interlude line index to translation index
  const translationMap = useMemo(() => {
    const map = new Map<number, string>();
    if (!lyrics?.lines) return map;
    let ti = 0;
    lyrics.lines.forEach((line, idx) => {
      if (!line.isInterlude) {
        if (translations[ti]) map.set(idx, translations[ti]);
        ti++;
      }
    });
    return map;
  }, [lyrics, translations]);

  if (!hasTrack) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-8">
        <p className="font-display text-[22px] font-semibold text-white/75 tracking-tight">
          Las letras aparecerán aquí
        </p>
        <p className="text-[13px] text-white/45 mt-2 max-w-xs leading-relaxed">
          Abre la Biblioteca para reproducir FLAC locales, streaming abierto gratuito o activar el modo acompañante.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="h-full flex flex-col justify-center gap-6 px-6 lg:px-10">
        {[0.58, 0.82, 0.68, 0.74, 0.45].map((w, i) => (
          <div
            key={i}
            className="h-8 rounded-lg bg-white/7 animate-pulse"
            style={{ width: `${w * 100}%` }}
          />
        ))}
        <span className="text-[12px] text-white/45 mt-1">Buscando letras sincronizadas...</span>
      </div>
    );
  }

  if (!lyrics) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-8">
        <p className="font-display text-[20px] font-semibold text-white/72">
          Sin letra disponible
        </p>
        <p className="text-[13px] text-white/45 mt-2 max-w-xs leading-relaxed">
          No encontramos archivo .lrc local ni coincidencias en LRCLIB para esta pista.
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Lyrics scrollable canvas */}
      <div
        ref={containerRef}
        onWheel={handleManualScroll}
        onTouchMove={handleManualScroll}
        className="flex-1 min-h-0 overflow-y-auto aura-scroll lyrics-mask px-2 sm:px-4 lg:px-8 py-28"
      >
        {lyrics.synced ? (
          <div className="flex flex-col gap-5 pb-36">
            {lyrics.lines.map((line: LyricLine, idx: number) => {
              const dist = activeIndex >= 0 ? Math.abs(idx - activeIndex) : 1;
              const isActive = idx === activeIndex;
              const isPast = activeIndex >= 0 && idx < activeIndex;

              if (line.isInterlude) {
                if (!isActive && !userScrolling) return null;
                const dur = Math.max(1, line.endMs - line.startMs);
                const prog = Math.max(0, Math.min(1, (liveMs - line.startMs) / dur));
                return (
                  <div
                    key={`int-${idx}`}
                    ref={(el) => {
                      lineRefs.current[idx] = el;
                    }}
                    className="flex items-center gap-2.5 py-3 pl-1"
                  >
                    {[0, 1, 2].map((dot) => {
                      const fill = Math.max(0, Math.min(1, prog * 3 - dot));
                      return (
                        <span
                          key={dot}
                          className="w-2.5 h-2.5 rounded-full transition-all duration-150"
                          style={{
                            background: fill > 0 ? 'var(--aura-accent)' : 'rgba(255,255,255,0.2)',
                            opacity: 0.32 + fill * 0.68,
                            transform: `scale(${0.85 + fill * 0.25})`,
                          }}
                        />
                      );
                    })}
                    <span className="text-[11px] uppercase tracking-[0.14em] text-white/35 ml-2">
                      Instrumental
                    </span>
                  </div>
                );
              }

              const blurPx = isActive || userScrolling ? 0 : Math.min(2.6, Math.max(0, dist - 1) * 0.72);
              const opacity = isActive
                ? 1
                : userScrolling
                ? 0.72
                : isPast
                ? 0.26
                : Math.max(0.2, 0.56 - dist * 0.085);

              const tr = showTranslation ? translationMap.get(idx) : undefined;

              return (
                <button
                  key={`${idx}-${line.startMs}`}
                  ref={(el) => {
                    lineRefs.current[idx] = el;
                  }}
                  onClick={() => onSeek(line.startMs)}
                  className={clsx(
                    'text-left cursor-pointer transition-all duration-150 ease-out origin-left rounded-lg py-1 -mx-2 px-2 hover:bg-white/[0.04]',
                    isActive ? 'scale-[1.015]' : 'scale-100'
                  )}
                  style={{
                    opacity,
                    filter: blurPx > 0.1 ? `blur(${blurPx.toFixed(2)}px)` : 'none',
                  }}
                >
                  <div
                    className={clsx(
                      'font-display font-bold leading-[1.2] tracking-[-0.02em] selectable',
                      isActive
                        ? 'text-[clamp(1.6rem,2.6vw,2.45rem)]'
                        : 'text-[clamp(1.3rem,2.1vw,1.95rem)]'
                    )}
                  >
                    {line.words && line.words.length > 0 && isActive ? (
                      <span className="inline">
                        {line.words.map((w, wi) => {
                          const wDur = Math.max(1, w.endMs - w.startMs);
                          const wProg = Math.max(0, Math.min(1, (liveMs - w.startMs) / wDur));
                          const pct = Math.round(wProg * 100);
                          return (
                            <span
                              key={wi}
                              className="inline-block mr-[0.22em]"
                              style={{
                                backgroundImage: `linear-gradient(90deg, #ffffff ${pct}%, rgba(255,255,255,0.34) ${pct}%)`,
                                WebkitBackgroundClip: 'text',
                                backgroundClip: 'text',
                                color: 'transparent',
                              }}
                            >
                              {w.text}
                            </span>
                          );
                        })}
                      </span>
                    ) : (
                      <span className={isActive ? 'text-white' : 'text-white/92'}>
                        {line.text}
                      </span>
                    )}
                  </div>
                  {tr && (
                    <div
                      className={clsx(
                        'mt-1.5 text-[14px] lg:text-[15px] font-medium leading-snug',
                        isActive ? 'text-white/74' : 'text-white/42'
                      )}
                    >
                      {tr}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="font-display text-[19px] lg:text-[21px] font-semibold leading-[1.6] text-white/82 whitespace-pre-wrap selectable pb-24">
            {lyrics.plainText}
          </div>
        )}
      </div>

      {/* Subtle lyrics utility bar */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 lg:px-8 py-2.5 border-t border-white/[0.06]">
        <div className="flex items-center gap-2 text-[11px] text-white/48">
          <span>{lyrics.source}</span>
          {lyrics.wordSynced && (
            <span className="text-white/70">· Palabra por palabra</span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {lyrics.synced && (
            <div className="flex items-center gap-0.5 text-[11px] tabular-nums text-white/60 mr-2">
              <button
                onClick={() => onChangeOffset(-100)}
                className="px-1.5 py-0.5 rounded hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                title="Adelantar letra 100ms"
              >
                -0.1s
              </button>
              <button
                onClick={onResetOffset}
                className="px-1.5 py-0.5 rounded hover:bg-white/10 text-white/50 hover:text-white transition-colors cursor-pointer"
                title="Restablecer desfase"
              >
                {offsetMs === 0 ? '0ms' : `${offsetMs > 0 ? '+' : ''}${offsetMs}ms`}
              </button>
              <button
                onClick={() => onChangeOffset(100)}
                className="px-1.5 py-0.5 rounded hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
                title="Retrasar letra 100ms"
              >
                +0.1s
              </button>
            </div>
          )}

          {lyrics.synced && (
            <button
              onClick={onToggleTranslation}
              className={clsx(
                'flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer',
                showTranslation
                  ? 'bg-white/16 text-white'
                  : 'text-white/60 hover:text-white hover:bg-white/10'
              )}
              title="Mostrar traducción"
            >
              <IconTranslate size={13} />
              <span>{translating ? 'Traduciendo...' : 'Traducción'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
