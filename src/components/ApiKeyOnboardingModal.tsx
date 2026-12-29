import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { UnifiedFeedResult } from '../types';
import { bridgeOpenExternalUrl } from '../platform/bridge';
import { IconClose } from './Icons';

interface Props {
  isOpen: boolean;
  initialKey: string;
  required?: boolean;
  onSaveApiKey: (key: string) => Promise<void>;
  onSuccess: () => void;
  onSkip: () => void;
}

const GOOGLE_CLOUD_YT_API_URL =
  'https://console.cloud.google.com/apis/library/youtube.googleapis.com';
const GOOGLE_CLOUD_CREDENTIALS_URL =
  'https://console.cloud.google.com/apis/credentials';
const TUTORIAL_URL =
  'https://github.com/saolos12/AuraPlayer/blob/main/docs/YOUTUBE_API_KEY_TUTORIAL.md';

export function ApiKeyOnboardingModal({
  isOpen,
  initialKey,
  required = false,
  onSaveApiKey,
  onSuccess,
  onSkip,
}: Props) {
  const [step, setStep] = useState<'prompt' | 'paste'>('prompt');
  const [returnedHint, setReturnedHint] = useState(false);
  const [apiKey, setApiKey] = useState(initialKey);
  const [showKey, setShowKey] = useState(false);
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setApiKey(initialKey);
      setStep('prompt');
      setReturnedHint(false);
      setError(null);
      setValidating(false);
    }
  }, [isOpen, initialKey]);

  // Auto-focus paste field on entry and whenever the user returns from their browser.
  useEffect(() => {
    if (!isOpen || step !== 'paste') return;
    const focusInput = () => {
      window.setTimeout(() => {
        inputRef.current?.focus();
      }, 60);
    };
    focusInput();

    const onWindowFocus = () => focusInput();
    const onVisibility = () => {
      if (!document.hidden) focusInput();
    };
    window.addEventListener('focus', onWindowFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', onWindowFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [isOpen, step]);

  if (!isOpen) return null;

  const handleOpenGoogleCloud = () => {
    void bridgeOpenExternalUrl(GOOGLE_CLOUD_YT_API_URL).catch(() => {});
    setReturnedHint(true);
    setError(null);
    setStep('paste');
  };

  const handlePasteClipboard = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) {
        setApiKey(text);
        setError(null);
      }
    } catch {
      inputRef.current?.focus();
    }
  };

  const handleSaveAndVerify = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const trimmed = apiKey.trim();
    if (trimmed.length < 20) {
      setError('Pega una API Key válida de YouTube Data API v3 (empieza por AIza...).');
      inputRef.current?.focus();
      return;
    }

    setValidating(true);
    setError(null);
    try {
      await onSaveApiKey(trimmed);
      const res = await invoke<UnifiedFeedResult>('fetch_unified_featured');
      const ytStatus = res.statuses.find((s) => s.provider === 'YouTube');
      if (ytStatus?.error) {
        setError(
          `${ytStatus.error}. Verifica que "YouTube Data API v3" esté habilitada en tu proyecto de Google Cloud.`
        );
        return;
      }
      onSuccess();
    } catch (err) {
      setError(`No se pudo validar la clave: ${String(err)}`);
    } finally {
      setValidating(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="aura-onboarding-title"
    >
      <div className="w-full max-w-[460px] max-h-[90vh] overflow-y-auto aura-scroll rounded-2xl bg-[#111117] border border-white/[0.12] shadow-2xl p-6 text-white">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="aura-onboarding-title"
              className="font-display text-[20px] font-bold tracking-tight text-white"
            >
              {step === 'prompt' ? '¿Quieres generar tu API Key?' : 'Pega tu API Key de YouTube'}
            </h2>
            <p className="text-[12.5px] text-white/60 mt-1.5 leading-relaxed">
              {step === 'prompt'
                ? 'AuraPlayer usa YouTube como catálogo principal mediante tu propia API Key gratuita de Google Cloud (sin tarjeta, 10 000 consultas/día, guardada solo en tu dispositivo).'
                : returnedHint
                ? 'Cuando copies tu clave de Google Cloud, pégala aquí abajo para empezar a reproducir música.'
                : 'Sigue los pasos rápidos o pega directamente tu clave para empezar a reproducir música.'}
            </p>
          </div>
          {!required && (
            <button
              type="button"
              onClick={onSkip}
              className="w-7 h-7 flex items-center justify-center rounded-md text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              aria-label="Cerrar asistente"
            >
              <IconClose size={14} />
            </button>
          )}
        </div>

        {step === 'prompt' ? (
          <div className="mt-5 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleOpenGoogleCloud}
              className="w-full py-2.5 px-4 rounded-xl bg-white text-black text-[13.5px] font-semibold hover:bg-white/90 transition-colors cursor-pointer"
            >
              Ir a Google Cloud Console
            </button>
            <button
              type="button"
              onClick={() => {
                setReturnedHint(false);
                setError(null);
                setStep('paste');
              }}
              className="w-full py-2.5 px-4 rounded-xl bg-white/[0.08] text-white text-[13px] font-medium hover:bg-white/14 transition-colors cursor-pointer"
            >
              Ya tengo mi API Key
            </button>

            <div className="mt-3 pt-3 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => void bridgeOpenExternalUrl(TUTORIAL_URL).catch(() => {})}
                className="text-white/65 hover:text-white underline underline-offset-2 cursor-pointer"
              >
                Ver guía paso a paso
              </button>
              {!required && (
                <button
                  type="button"
                  onClick={onSkip}
                  className="text-white/50 hover:text-white/85 cursor-pointer"
                >
                  Omitir por ahora
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleSaveAndVerify(e)} className="mt-4 flex flex-col gap-4">
            <ol className="flex flex-col gap-2 text-[12px] text-white/75 bg-white/[0.04] border border-white/[0.07] rounded-xl p-3.5 leading-snug list-decimal list-inside">
              <li>
                En Google Cloud crea o elige un proyecto y pulsa <strong>Habilitar</strong> en{' '}
                <em>YouTube Data API v3</em>.
              </li>
              <li>
                Ve a <strong>APIs y servicios → Credenciales → + Crear credenciales → Clave de API</strong>.{' '}
                <button
                  type="button"
                  onClick={() =>
                    void bridgeOpenExternalUrl(GOOGLE_CLOUD_CREDENTIALS_URL).catch(() => {})
                  }
                  className="text-white underline underline-offset-2 hover:text-white/90 cursor-pointer"
                >
                  Abrir Credenciales
                </button>
              </li>
              <li>
                (Recomendado) Pulsa <strong>Restringir clave</strong> y marca únicamente{' '}
                <strong>YouTube Data API v3</strong>.
              </li>
              <li>
                Copia tu clave (<code>AIzaSy...</code>) y pégala en el campo de abajo.
              </li>
            </ol>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="aura-yt-api-input"
                className="text-[12px] font-medium text-white/85"
              >
                Pega tu API Key aquí
              </label>
              <div className="flex gap-1.5">
                <input
                  id="aura-yt-api-input"
                  ref={inputRef}
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="AIzaSy..."
                  autoComplete="off"
                  spellCheck={false}
                  className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-white/[0.07] border border-white/25 ring-1 ring-white/20 focus:ring-2 focus:ring-white/45 focus:outline-none text-[13px] text-white placeholder:text-white/35 selectable"
                />
                <button
                  type="button"
                  onClick={() => void handlePasteClipboard()}
                  className="px-2.5 rounded-lg bg-white/[0.1] hover:bg-white/[0.18] text-[12px] font-medium text-white cursor-pointer shrink-0"
                >
                  Pegar
                </button>
                <button
                  type="button"
                  onClick={() => setShowKey((s) => !s)}
                  className="px-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-[11.5px] font-medium text-white/75 hover:text-white cursor-pointer shrink-0"
                >
                  {showKey ? 'Ocultar' : 'Mostrar'}
                </button>
              </div>
              {error && (
                <p className="text-[11.5px] text-red-300 leading-snug mt-0.5">{error}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={validating}
              className="w-full py-2.5 px-4 rounded-xl bg-white text-black text-[13.5px] font-semibold hover:bg-white/90 transition-colors cursor-pointer disabled:opacity-60"
            >
              {validating ? 'Verificando clave...' : 'Guardar y empezar a escuchar'}
            </button>

            <div className="pt-2 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[12px]">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setStep('prompt');
                }}
                className="text-white/60 hover:text-white cursor-pointer"
              >
                Volver
              </button>
              {!required && (
                <button
                  type="button"
                  onClick={onSkip}
                  className="text-white/50 hover:text-white/85 cursor-pointer"
                >
                  Omitir por ahora
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
