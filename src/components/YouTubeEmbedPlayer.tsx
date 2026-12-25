import { useEffect, useRef } from 'react';
import { bridgeLogInfo } from '../platform/bridge';
import type { YtSlotRect } from '../types';

export interface YouTubeCommand {
  type: 'play' | 'pause' | 'seek' | 'volume';
  value?: number;
  nonce: number;
}

interface Props {
  videoId: string;
  command: YouTubeCommand | null;
  volume: number;
  visible: boolean;
  targetRect: YtSlotRect | null;
  onProgress: (positionMs: number, durationMs: number) => void;
  onPlayingChange: (playing: boolean) => void;
  onBufferingChange: (buffering: boolean) => void;
  onEnded: () => void;
  onError: (msg: string, code: number) => void;
}

const YT_PROXY_ORIGIN = 'http://localhost:47921';

function translateYtError(code: number): string {
  if (code === 101 || code === 150) {
    return 'La discográfica bloqueó el embed en esta versión.';
  }
  if (code === 153) {
    return 'Error de configuración de YouTube #153.';
  }
  if (code === 100) {
    return 'Video no disponible o eliminado.';
  }
  return `YouTube Player error #${code}`;
}

/**
 * Single persistent official YouTube IFrame Player served via AuraPlayer's loopback proxy
 * (http://localhost:47921/yt-player) with YouTube native controls hidden (controls=0).
 * Smoothly docks into whichever visible slot is active:
 *   - the artwork square when Lyrics / Queue / Signal are shown (keeping them 100% unobstructed)
 *   - the wide 16:9 stage when the optional "Video" tab is selected.
 */
export function YouTubeEmbedPlayer({
  videoId,
  command,
  volume,
  visible,
  targetRect,
  onProgress,
  onPlayingChange,
  onBufferingChange,
  onEnded,
  onError,
}: Props) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const initialVideoRef = useRef(videoId);
  const readyRef = useRef(false);
  const loadedVideoRef = useRef(videoId);
  const videoIdRef = useRef(videoId);
  const volumeRef = useRef(volume);
  videoIdRef.current = videoId;
  volumeRef.current = volume;

  const callbacksRef = useRef({ onProgress, onPlayingChange, onBufferingChange, onEnded, onError });
  callbacksRef.current = { onProgress, onPlayingChange, onBufferingChange, onEnded, onError };

  const sendMsg = (payload: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage({ target: 'aura-yt', ...payload }, '*');
  };

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const d = ev.data as
        | {
            source?: string;
            type?: string;
            state?: number;
            positionMs?: number;
            durationMs?: number;
            code?: number;
            muted?: boolean | string;
            vol?: number | string;
            t?: number;
          }
        | undefined;
      if (!d || d.source !== 'aura-yt') return;

      if (d.type === 'diag') {
        bridgeLogInfo(`state=${d.state ?? '?'} muted=${d.muted ?? '?'} vol=${d.vol ?? '?'} t=${d.t ?? 0}`);
        return;
      }

      if (d.type === 'ready') {
        readyRef.current = true;
        sendMsg({ type: 'volume', value: volumeRef.current });
        if (loadedVideoRef.current !== videoIdRef.current) {
          loadedVideoRef.current = videoIdRef.current;
          sendMsg({ type: 'load', videoId: videoIdRef.current });
        } else {
          sendMsg({ type: 'play' });
        }
      } else if (d.type === 'progress') {
        callbacksRef.current.onProgress(d.positionMs ?? 0, d.durationMs ?? 0);
      } else if (d.type === 'state') {
        if (d.state === 1) {
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayingChange(true);
        } else if (d.state === 2) {
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayingChange(false);
        } else if (d.state === 3) {
          callbacksRef.current.onBufferingChange(true);
        } else if (d.state === 0) {
          callbacksRef.current.onBufferingChange(false);
          callbacksRef.current.onPlayingChange(false);
        }
      } else if (d.type === 'ended') {
        callbacksRef.current.onEnded();
      } else if (d.type === 'error') {
        const code = Number(d.code ?? 0);
        callbacksRef.current.onBufferingChange(false);
        callbacksRef.current.onPlayingChange(false);
        callbacksRef.current.onError(translateYtError(code), code);
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (!readyRef.current || loadedVideoRef.current === videoId) return;
    loadedVideoRef.current = videoId;
    sendMsg({ type: 'load', videoId });
  }, [videoId]);

  useEffect(() => {
    if (!command || !readyRef.current) return;
    sendMsg({ type: command.type, value: command.value });
  }, [command]);

  const hasRect = Boolean(targetRect && targetRect.width >= 100 && targetRect.height >= 100);
  // Only resize to the active slot when Video mode is visible; keep hidden iframe at a stable
  // 240x180 box so switching Portada <-> Letras on Android never disrupts YouTube playback.
  const style: React.CSSProperties =
    visible && hasRect
      ? {
          top: targetRect!.top,
          left: targetRect!.left,
          width: targetRect!.width,
          height: targetRect!.height,
          borderRadius: targetRect!.borderRadius,
          zIndex: 20,
          opacity: 1,
          pointerEvents: 'auto',
        }
      : {
          top: 90,
          left: 48,
          width: 240,
          height: 180,
          borderRadius: 16,
          zIndex: 5,
          opacity: 0.004,
          pointerEvents: 'none',
        };

  return (
    <div
      className={
        visible
          ? 'fixed overflow-hidden bg-black transition-[top,left,width,height,border-radius,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] shadow-[0_24px_60px_-18px_rgba(0,0,0,0.75)]'
          : 'fixed overflow-hidden bg-transparent transition-[top,left,width,height,border-radius,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
      }
      style={style}
      aria-hidden={!visible}
    >
      <iframe
        ref={iframeRef}
        src={`${YT_PROXY_ORIGIN}/yt-player?v=${encodeURIComponent(initialVideoRef.current)}`}
        title="YouTube Official Player"
        className="w-full h-full border-0 block"
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </div>
  );
}
