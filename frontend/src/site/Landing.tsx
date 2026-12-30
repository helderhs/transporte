import { Play } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { ConsistStrip } from '../components/ConsistStrip';
import { Logo } from '../components/icons';
import type { CarView } from '../types';
import { api, messageOf, type User } from './api';
import valley from './art/vale.webp';
import { go } from './route';

const TRAIN: CarView[] = [
  { spec: 'pacific', cargo: null, fill: 0 },
  { spec: 'coach', cargo: 'pax', fill: 0 },
  { spec: 'coach', cargo: 'pax', fill: 0 },
  { spec: 'coach', cargo: 'mail', fill: 0 },
  { spec: 'hopper', cargo: 'coal', fill: 0.9 },
  { spec: 'flatcar', cargo: 'wood', fill: 1 },
  { spec: 'flatcar', cargo: 'steel', fill: 1 },
  { spec: 'hopper', cargo: 'grain', fill: 0.8 },
];

/** A vista do jogo ocupa a tela; a conta fica numa placa à esquerda e o trem passa embaixo. */
function Gate({ children }: { children: ReactNode }) {
  return (
    <main className="gate">
      <img className="gate-art" src={valley} alt="" />
      <div className="gate-side">
        <header className="gate-brand">
          <Logo size={60} />
          <h1>Kargo Lines</h1>
        </header>
        <p className="gate-lead">Trens, ônibus e caminhões num mapa só, e cada jogador com a sua companhia.</p>
        {children}
      </div>
      <div className="gate-track" aria-hidden="true"><ConsistStrip cars={TRAIN} perRow={TRAIN.length} /></div>
    </main>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

/** Manda um formulário: botão preso enquanto espera e o motivo na tela se não der. */
function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = (what: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await what();
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, send };
}

type Mode = 'login' | 'register' | 'forgot';

export function Landing({ notice, onEnter }: { notice?: ReactNode; onEnter: (user: User) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sent, setSent] = useState('');
  const { busy, error, setError, send } = useSend();
  const turn = (m: Mode) => {
    setMode(m);
    setError('');
    setSent('');
  };
  const submit = send(async () => {
    if (mode === 'forgot') return setSent((await api<{ message: string }>('POST', '/auth/forgot', { email })).message);
    const { user } = await api<{ user: User }>('POST', `/auth/${mode}`, mode === 'login' ? { email, password } : { name, email, password });
    onEnter(user);
  });

  return (
    <Gate>
      {notice}
      <form className="gate-form panel" onSubmit={submit}>
        {mode === 'forgot' ? (
          <h2>Trocar a senha</h2>
        ) : (
          <div className="seg" role="tablist" aria-label="Conta">
            <button type="button" role="tab" aria-selected={mode === 'login'} className={mode === 'login' ? 'active' : ''} onClick={() => turn('login')}>Entrar</button>
            <button type="button" role="tab" aria-selected={mode === 'register'} className={mode === 'register' ? 'active' : ''} onClick={() => turn('register')}>Criar conta</button>
          </div>
        )}
        {mode === 'register' && (
          <Field label="Seu nome" hint="Também batiza a sua companhia. Dá para trocar depois.">
            <input value={name} required minLength={2} maxLength={28} autoComplete="nickname" onChange={(e) => setName(e.target.value)} />
          </Field>
        )}
        <Field label="E-mail" hint={mode === 'forgot' ? 'Mandamos um link para escolher outra senha.' : undefined}>
          <input type="email" value={email} required maxLength={254} autoComplete="email" onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {mode !== 'forgot' && (
          <Field label="Senha" hint={mode === 'register' ? 'Pelo menos 6 caracteres.' : undefined}>
            <input type="password" value={password} required minLength={mode === 'register' ? 6 : undefined} maxLength={128} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} onChange={(e) => setPassword(e.target.value)} />
          </Field>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
        {sent && <p className="form-done" role="status">{sent}</p>}
        <button className="menu-item primary" disabled={busy}>{mode === 'login' ? 'Entrar' : mode === 'register' ? 'Criar conta' : 'Mandar o link'}</button>
        {mode === 'login' && <button type="button" className="link-btn" onClick={() => turn('forgot')}>Esqueci a senha</button>}
        {mode === 'forgot' && <button type="button" className="link-btn" onClick={() => turn('login')}>Voltar para entrar</button>}
      </form>
      <button className="gate-solo" onClick={() => go('/solo')}>
        <Play size={16} />
        <span><b>Jogar sozinho</b> num mapa novo, sem conta. Nada fica salvo.</span>
      </button>
    </Gate>
  );
}

/** Página do link que vai por e-mail. */
export function ResetPassword() {
  const [password, setPassword] = useState('');
  const [done, setDone] = useState('');
  const { busy, error, send } = useSend();
  const token = new URLSearchParams(location.search).get('token') ?? '';
  const submit = send(async () => setDone((await api<{ message: string }>('POST', '/auth/reset', { token, password })).message));
  return (
    <Gate>
      <form className="gate-form panel" onSubmit={submit}>
        <h2>Escolha outra senha</h2>
        {done ? (
          <>
            <p className="form-done" role="status">{done}</p>
            <button type="button" className="menu-item primary" onClick={() => location.assign('/')}>Entrar</button>
          </>
        ) : (
          <>
            <Field label="Senha nova" hint="Pelo menos 6 caracteres.">
              <input type="password" value={password} required minLength={6} maxLength={128} autoFocus autoComplete="new-password" onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button className="menu-item primary" disabled={busy || !token}>Trocar a senha</button>
          </>
        )}
      </form>
    </Gate>
  );
}
