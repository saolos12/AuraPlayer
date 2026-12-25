import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { AudioFormatInfo, SpectrumFrame, Track } from '../types';

interface Props {
  spectrumRef: MutableRefObject<SpectrumFrame>;
  formatInfo?: AudioFormatInfo | null;
  track?: Track | null;
  lufsEnabled: boolean;
  exclusiveMode: boolean;
  companionMode: boolean;
  companionAppName: string;
  accentHex: string;
  isAndroid?: boolean;
  audioSessionId?: number;
  lanRemoteMode?: boolean;
}

export function SpectrumInfoPanel({
  spectrumRef,
  formatInfo,
  track,
  lufsEnabled,
  exclusiveMode,
  companionMode,
  companionAppName,
  accentHex,
  isAndroid = false,
  audioSessionId = 0,
  lanRemoteMode = false,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(10, Math.floor(rect.width * dpr));
      const h = Math.max(10, Math.floor(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      ctx.clearRect(0, 0, w, h);
      const bands = spectrumRef.current.bands;
      const n = bands.length;
      const gap = 3 * dpr;
      const barW = Math.max(2 * dpr, (w - gap * (n - 1)) / n);
      const maxH = h * 0.86;
      const baseline = h - 10 * dpr;

      for (let i = 0; i < n; i++) {
        const v = Math.max(0.025, Math.min(1, bands[i] ?? 0));
        const bh = v * maxH;
        const x = i * (barW + gap);
        const y = baseline - bh;

        const grad = ctx.createLinearGradient(0, y, 0, baseline);
        grad.addColorStop(0, accentHex);
        grad.addColorStop(1, 'rgba(255,255,255,0.16)');
        ctx.fillStyle = grad;

        ctx.beginPath();
        ctx.roundRect(x, y, barW, bh, barW * 0.45);
        ctx.fill();
      }

      rafId = requestAnimationFrame(draw);
    };

    rafId = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(rafId);
  }, [spectrumRef, accentHex]);

  const rows: [string, string][] = [
    [
      'Fuente',
      lanRemoteMode
        ? 'Control Remoto LAN (PC)'
        : companionMode
        ? `${companionAppName} (Acompañante)`
        : track?.providerLabel || '—',
    ],
    ['Códec', formatInfo?.codec || (companionMode ? 'Externo' : '—')],
    [
      'Frecuencia',
      formatInfo?.sampleRate
        ? `${(formatInfo.sampleRate / 1000).toFixed(formatInfo.sampleRate % 1000 === 0 ? 0 : 1)} kHz`
        : '—',
    ],
    [
      'Profundidad',
      formatInfo?.bitDepth
        ? `${formatInfo.bitDepth}-bit`
        : formatInfo?.bitrateKbps
        ? `${formatInfo.bitrateKbps} kbps`
        : '—',
    ],
    [
      'Canales',
      formatInfo?.channels ? (formatInfo.channels === 2 ? 'Estéreo (2.0)' : `${formatInfo.channels} ch`) : '—',
    ],
    [
      'Salida',
      isAndroid
        ? companionMode
          ? 'MediaSession (Sin DSP)'
          : 'Media3 ExoPlayer'
        : companionMode
        ? 'Loopback FFT (RAM)'
        : formatInfo?.outputMode || (exclusiveMode ? 'WASAPI Exclusive' : 'WASAPI Shared'),
    ],
    ...(isAndroid
      ? ([
          [
            'SoundPlus / DSP',
            audioSessionId > 0 ? `Listo (AudioSession #${audioSessionId})` : 'En espera de pista',
          ],
        ] as [string, string][])
      : ([
          [
            'Normalización',
            lufsEnabled
              ? `LUFS -14 (${(formatInfo?.lufsGainDb ?? 0) >= 0 ? '+' : ''}${(formatInfo?.lufsGainDb ?? 0).toFixed(1)} dB)`
              : 'Desactivada (Bit-direct)',
          ],
        ] as [string, string][])),
    ['Dispositivo', formatInfo?.outputDevice || (isAndroid ? 'Salida Android' : 'Predeterminado')],
  ];

  return (
    <div className="h-full flex flex-col justify-between px-4 lg:px-8 pt-6 pb-6 min-h-0 overflow-y-auto aura-scroll">
      <div>
        <div className="mb-5">
          <h2 className="font-display text-[18px] font-semibold text-white tracking-tight">
            Espectro y señal
          </h2>
          <p className="text-[12px] text-white/48 mt-0.5">
            {isAndroid
              ? 'FFT PCM interno en 48 bandas (sin RECORD_AUDIO, sin doble DSP)'
              : 'Análisis FFT en tiempo real (48 bandas logarítmicas · 24 Hz – 18 kHz)'}
          </p>
        </div>

        <div className="w-full h-[200px] mb-7">
          <canvas ref={canvasRef} className="w-full h-full block" />
        </div>

        <dl className="divide-y divide-white/[0.07]">
          {rows.map(([label, val]) => (
            <div key={label} className="flex items-center justify-between py-2.5 text-[13px]">
              <dt className="text-white/50">{label}</dt>
              <dd className="text-white/90 font-medium tabular-nums text-right truncate max-w-[62%]">
                {val}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
