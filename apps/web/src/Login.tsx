import { useEffect, useState } from 'react';
import type { PublicUser } from '@gog/shared';
import { api } from './api';

interface Props {
  onLogin(user: PublicUser): void;
}

export default function Login({ onLogin }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [config, setConfig] = useState<{ devAuth: boolean } | null>(null);

  useEffect(() => {
    api<{ devAuth: boolean }>('/api/config').then(setConfig).catch(() => {});
  }, []);

  const configDevAuth = config?.devAuth ?? false;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      if (mode === 'login') {
        const result = await api<{ user: PublicUser }>('/api/auth/login', {
          method: 'POST', body: JSON.stringify({ email, password }),
        });
        onLogin(result.user);
      } else {
        const result = await api<{ user: PublicUser }>('/api/auth/register', {
          method: 'POST', body: JSON.stringify({ email, password, name: name || undefined }),
        });
        onLogin(result.user);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Falhou. Tente novamente.');
    } finally {
      setBusy(false);
    }
  };

  const devLogin = async (event: React.FormEvent) => {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await api<{ user: PublicUser }>('/api/auth/dev', {
        method: 'POST', body: JSON.stringify({ name: name || 'Jogador' }),
      });
      onLogin(result.user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Falha no login de teste.');
    } finally { setBusy(false); }
  };

  return <main className="login-screen">
    <div className="login-sky" aria-hidden="true"><i /><i /><i /><i /></div>
    <section className="login-hero">
      <div className="brand-mark" aria-hidden="true"><span>G</span></div>
      <p className="eyebrow">OITO ENTRAM. UM SOBREVIVE.</p>
      <h1><span>GoG</span> BATTLE<br />ROYALE</h1>
      <p className="login-copy">Explore a arena voxel, encontre armas, construa barreiras e fique dentro da zona. Partidas online validadas pelo servidor.</p>
      <div className="feature-pills"><span>PC + CELULAR</span><span>SALAS PRIVADAS</span><span>EMAIL + SENHA</span></div>
    </section>
    <section className="login-card">
      <p className="eyebrow">{mode === 'login' ? 'BEM-VINDO DE VOLTA' : 'CRIAR CONTA'}</p>
      <h2>{mode === 'login' ? 'Entre na arena' : 'Crie sua conta'}</h2>
      <form onSubmit={submit} className="auth-form">
        <label>E-mail<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="seu@email.com" required /></label>
        <label>Senha<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Mín. 6 caracteres" required /></label>
        {mode === 'register' && <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: BlocoMiner" maxLength={24} /></label>}
        <button className="button primary large" disabled={busy}>{mode === 'login' ? 'Entrar' : 'Criar conta'}</button>
      </form>
      <div className="divider"><span>OU</span></div>
      <button className="button ghost large" onClick={() => setMode(mode === 'login' ? 'register' : 'login')}>
        {mode === 'login' ? 'Não tem conta? Cadastre-se' : 'Já tem conta? Faça login'}
      </button>
      {configDevAuth && <div className="divider"><span>AMBIENTE DE TESTE</span></div>}
      {configDevAuth && <form onSubmit={devLogin} className="dev-login">
        <input type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome de teste" maxLength={24} />
        <button className="button secondary" disabled={busy}>Entrar como teste</button>
      </form>}
      {busy && <p role="status">Processando…</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  </main>;
}
