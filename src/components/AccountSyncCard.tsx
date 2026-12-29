import { useState } from 'react';
import {
  cloudResetPassword,
  cloudSignIn,
  cloudSignInWithGoogle,
  cloudSignOut,
  cloudSignUp,
  formatFirebaseAuthError,
  type CloudUser,
} from '../services/cloudSync';
import { isFirebaseConfigured } from '../services/firebaseConfig';

interface Props {
  cloudUser: CloudUser | null;
  syncing: boolean;
  lastSyncedAt: number | null;
  syncError: string | null;
  onSyncNow: () => Promise<void>;
  onSignedOut: (clearLocal: boolean) => Promise<void>;
}

export function AccountSyncCard({
  cloudUser,
  syncing,
  lastSyncedAt,
  syncError,
  onSyncNow,
  onSignedOut,
}: Props) {
  const configured = isFirebaseConfigured();
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const handleGoogle = async () => {
    setErr(null);
    setMessage('Esperando inicio de sesión en el navegador...');
    setGoogleBusy(true);
    try {
      await cloudSignInWithGoogle();
      setMessage('Sesión iniciada. Sincronizando tu biblioteca...');
    } catch (error) {
      setMessage(null);
      setErr(formatFirebaseAuthError(error));
    } finally {
      setGoogleBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    setMessage(null);
    if (!email.trim()) {
      setErr('Ingresa tu correo.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'reset') {
        await cloudResetPassword(email);
        setMessage('Correo de recuperación enviado. Revisa tu bandeja.');
      } else if (mode === 'signup') {
        await cloudSignUp(email, password);
        setMessage('Cuenta creada. Sincronizando tu biblioteca...');
        setPassword('');
      } else {
        await cloudSignIn(email, password);
        setMessage('Sesión iniciada. Sincronizando tu biblioteca...');
        setPassword('');
      }
    } catch (error) {
      setErr(formatFirebaseAuthError(error));
    } finally {
      setBusy(false);
    }
  };

  if (!configured) {
    return (
      <div className="p-4 rounded-xl bg-white/[0.045] border border-white/[0.08] flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-[13px] font-semibold text-white">Cuenta y sincronización en la nube</span>
          <span className="text-[10.5px] uppercase tracking-wider px-2 py-0.5 rounded bg-white/[0.08] text-white/55">
            Sin configurar
          </span>
        </div>
        <p className="text-[12px] text-white/58 leading-relaxed">
          Para activar el login y respaldo automático en Firebase (playlists, favoritos, historial, ajustes y API key de YouTube),
          define las variables <code className="text-white/80">VITE_FIREBASE_*</code> en <code className="text-white/80">.env.local</code> siguiendo{' '}
          <code className="text-white/80">docs/FIREBASE_SETUP.md</code>.
        </p>
      </div>
    );
  }

  if (cloudUser) {
    const syncTimeLabel = lastSyncedAt
      ? new Date(lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : 'Pendiente';

    return (
      <div className="p-4 rounded-xl bg-white/[0.045] border border-white/[0.08] flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-white">Cuenta sincronizada</div>
            <div className="text-[12px] text-white/62 truncate">{cloudUser.email}</div>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-full bg-emerald-500/18 text-emerald-200 font-medium">
            {syncing ? 'Sincronizando...' : `Última sync: ${syncTimeLabel}`}
          </span>
        </div>

        <p className="text-[11.5px] text-white/50">
          Tus playlists, favoritos, historial, preferencias visuales y API key de YouTube se fusionan automáticamente al iniciar sesión en otro dispositivo.
        </p>

        {syncError && <p className="text-[11.5px] text-red-300/90">{syncError}</p>}

        {confirmLogout ? (
          <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.07]">
            <span className="text-[12px] text-white/75 mr-auto">¿Qué hacer con los datos locales?</span>
            <button
              type="button"
              onClick={async () => {
                setConfirmLogout(false);
                await cloudSignOut();
                await onSignedOut(false);
              }}
              className="px-3 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold cursor-pointer"
            >
              Mantener copia local
            </button>
            <button
              type="button"
              onClick={async () => {
                setConfirmLogout(false);
                await cloudSignOut();
                await onSignedOut(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-red-500/20 text-red-200 text-[12px] font-medium cursor-pointer"
            >
              Limpiar este dispositivo
            </button>
            <button
              type="button"
              onClick={() => setConfirmLogout(false)}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.08] text-white/75 text-[12px] cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={syncing}
              onClick={() => void onSyncNow()}
              className="px-3.5 py-1.5 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 disabled:opacity-50 cursor-pointer"
            >
              {syncing ? 'Sincronizando...' : 'Sincronizar ahora'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmLogout(true)}
              className="px-3 py-1.5 rounded-lg bg-white/[0.08] text-white/80 text-[12px] hover:bg-white/[0.14] cursor-pointer"
            >
              Cerrar sesión
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="p-4 rounded-xl bg-white/[0.045] border border-white/[0.08] flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="text-[13px] font-semibold text-white">Cuenta y sincronización</span>
          <p className="text-[11.5px] text-white/52 mt-0.5">
            Guarda tus playlists, favoritos, historial, ajustes y API key en la nube al cambiar de celular.
          </p>
        </div>
        <div className="inline-flex items-center p-0.5 rounded-lg bg-white/[0.07]">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setErr(null);
              setMessage(null);
            }}
            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium cursor-pointer ${
              mode === 'login' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
            }`}
          >
            Entrar
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setErr(null);
              setMessage(null);
            }}
            className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium cursor-pointer ${
              mode === 'signup' ? 'bg-white text-black' : 'text-white/65 hover:text-white'
            }`}
          >
            Crear cuenta
          </button>
        </div>
      </div>

      <form onSubmit={(e) => void submit(e)} className="flex flex-col sm:flex-row gap-2">
        <input
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="correo@ejemplo.com"
          className="flex-1 h-9 px-3 rounded-lg bg-white/[0.07] border border-white/[0.1] text-[12.5px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/25"
        />
        {mode !== 'reset' && (
          <input
            type="password"
            required
            minLength={6}
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Contraseña (mín. 6)"
            className="flex-1 h-9 px-3 rounded-lg bg-white/[0.07] border border-white/[0.1] text-[12.5px] text-white placeholder:text-white/38 focus:outline-none focus:border-white/25"
          />
        )}
        <button
          type="submit"
          disabled={busy || googleBusy}
          className="h-9 px-4 rounded-lg bg-white text-black text-[12px] font-semibold hover:bg-white/90 disabled:opacity-50 cursor-pointer shrink-0"
        >
          {busy
            ? 'Procesando...'
            : mode === 'reset'
            ? 'Enviar enlace'
            : mode === 'signup'
            ? 'Registrar'
            : 'Iniciar sesión'}
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={busy || googleBusy}
            onClick={() => void handleGoogle()}
            className="px-3 py-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.1] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
          >
            <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.82z"/>
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.71-4.95H1.29v3.11A12 12 0 0 0 12 24z"/>
              <path fill="#FBBC05" d="M5.29 14.29a7.2 7.2 0 0 1 0-4.58V6.6H1.29a12 12 0 0 0 0 10.8l4-3.11z"/>
              <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6l4 3.11c.94-2.84 3.59-4.95 6.71-4.95z"/>
            </svg>
            <span>{googleBusy ? 'Abriendo navegador...' : 'Continuar con Google'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode(mode === 'reset' ? 'login' : 'reset');
              setErr(null);
              setMessage(null);
            }}
            className="text-white/55 hover:text-white underline cursor-pointer"
          >
            {mode === 'reset' ? 'Volver a iniciar sesión' : '¿Olvidaste tu contraseña?'}
          </button>
        </div>
        {message && <span className="text-emerald-200">{message}</span>}
        {err && <span className="text-red-300/90">{err}</span>}
      </div>
    </div>
  );
}
