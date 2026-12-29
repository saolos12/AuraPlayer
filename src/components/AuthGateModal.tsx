import { useState } from 'react';
import {
  cloudResetPassword,
  cloudSignIn,
  cloudSignInWithGoogle,
  cloudSignUp,
  formatFirebaseAuthError,
} from '../services/cloudSync';
import { IconDisc } from './Icons';

interface Props {
  loading: boolean;
  loadingLabel?: string;
}

export function AuthGateModal({ loading, loadingLabel }: Props) {
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setError(null);
    setMessage('Esperando inicio de sesión en el navegador...');
    setGoogleBusy(true);
    try {
      await cloudSignInWithGoogle();
      setMessage(null);
    } catch (err) {
      setMessage(null);
      setError(formatFirebaseAuthError(err));
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!email.trim()) {
      setError('Ingresa tu correo electrónico.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'reset') {
        await cloudResetPassword(email);
        setMessage('Correo de recuperación enviado. Revisa tu bandeja de entrada.');
      } else if (mode === 'signup') {
        await cloudSignUp(email, password);
        setPassword('');
      } else {
        await cloudSignIn(email, password);
        setPassword('');
      }
    } catch (err) {
      setError(formatFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/82 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="aura-auth-gate-title"
    >
      <div className="w-full max-w-[420px] rounded-2xl bg-[#111117]/95 border border-white/[0.12] shadow-2xl p-6 text-white">
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-white/[0.08] border border-white/[0.1] flex items-center justify-center text-white/90 shrink-0">
            <IconDisc size={22} />
          </div>
          <div>
            <h1 id="aura-auth-gate-title" className="font-display text-[20px] font-bold tracking-tight text-white">
              AuraPlayer
            </h1>
            <p className="text-[12px] text-white/58">
              Inicia sesión para sincronizar tus playlists, favoritos y ajustes.
            </p>
          </div>
        </div>

        {loading ? (
          <div className="py-10 flex flex-col items-center gap-3">
            <div className="w-7 h-7 rounded-full border-2 border-white/20 border-t-white animate-spin" />
            <p className="text-[13px] text-white/70">{loadingLabel || 'Verificando sesión...'}</p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 p-1 rounded-xl bg-white/[0.06] mb-4">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                  setMessage(null);
                }}
                className={`py-2 rounded-lg text-[12.5px] font-semibold transition-colors cursor-pointer ${
                  mode === 'login' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                }`}
              >
                Iniciar sesión
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setMessage(null);
                }}
                className={`py-2 rounded-lg text-[12.5px] font-semibold transition-colors cursor-pointer ${
                  mode === 'signup' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
                }`}
              >
                Crear cuenta
              </button>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="aura-gate-email" className="text-[12px] text-white/75 font-medium">
                  Correo electrónico
                </label>
                <input
                  id="aura-gate-email"
                  type="email"
                  required
                  autoComplete="email"
                  autoFocus
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="tu@correo.com"
                  className="h-10 px-3 rounded-lg bg-white/[0.07] border border-white/[0.14] text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/35"
                />
              </div>

              {mode !== 'reset' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="aura-gate-password" className="text-[12px] text-white/75 font-medium">
                    Contraseña
                  </label>
                  <input
                    id="aura-gate-password"
                    type="password"
                    required
                    minLength={6}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="Mínimo 6 caracteres"
                    className="h-10 px-3 rounded-lg bg-white/[0.07] border border-white/[0.14] text-[13px] text-white placeholder:text-white/35 focus:outline-none focus:border-white/35"
                  />
                </div>
              )}

              {error && <p className="text-[12px] text-red-300 leading-snug">{error}</p>}
              {message && <p className="text-[12px] text-emerald-200 leading-snug">{message}</p>}

              <button
                type="submit"
                disabled={busy || googleBusy}
                className="w-full h-10 mt-1 rounded-xl bg-white text-black text-[13.5px] font-semibold hover:bg-white/90 transition-colors cursor-pointer disabled:opacity-60"
              >
                {busy
                  ? 'Procesando...'
                  : mode === 'reset'
                  ? 'Enviar correo de recuperación'
                  : mode === 'signup'
                  ? 'Crear cuenta y entrar'
                  : 'Entrar'}
              </button>
            </form>

            <div className="flex items-center gap-3 my-3.5">
              <div className="h-px flex-1 bg-white/[0.09]" />
              <span className="text-[11px] uppercase tracking-wider text-white/40">o</span>
              <div className="h-px flex-1 bg-white/[0.09]" />
            </div>

            <button
              type="button"
              disabled={busy || googleBusy}
              onClick={() => void handleGoogleSignIn()}
              className="w-full h-10 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white text-[13px] font-semibold transition-colors cursor-pointer disabled:opacity-60 flex items-center justify-center gap-2.5"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M23.49 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.82z"/>
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.11A12 12 0 0 0 12 24z"/>
                <path fill="#FBBC05" d="M5.29 14.29a7.2 7.2 0 0 1 0-4.58V6.6H1.29a12 12 0 0 0 0 10.8l4-3.11z"/>
                <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.11c.94-2.84 3.59-4.95 6.71-4.95z"/>
              </svg>
              <span>{googleBusy ? 'Abriendo navegador...' : 'Continuar con Google'}</span>
            </button>

            <div className="mt-4 pt-3 border-t border-white/[0.08] flex items-center justify-center">
              <button
                type="button"
                onClick={() => {
                  setMode(mode === 'reset' ? 'login' : 'reset');
                  setError(null);
                  setMessage(null);
                }}
                className="text-[12px] text-white/60 hover:text-white underline underline-offset-2 cursor-pointer"
              >
                {mode === 'reset' ? 'Volver a iniciar sesión' : '¿Olvidaste tu contraseña?'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
