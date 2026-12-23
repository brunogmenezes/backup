import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck, Lock, Mail, KeyRound, Copy, Check, Server, ArrowLeft } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { AuthUser } from '../types';

type LoginStep = 'credentials' | '2fa_verify' | '2fa_setup';

interface LoginResponse {
  status: 'authenticated' | '2fa_required' | '2fa_setup_required';
  token?: string;
  tempToken?: string;
  qrCodeDataUrl?: string;
  secret?: string;
  user?: AuthUser;
}

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const [step, setStep] = useState<LoginStep>('credentials');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tempToken, setTempToken] = useState('');
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleCredentialsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<LoginResponse>('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });

      if (res.status === 'authenticated' && res.token && res.user) {
        setSession(res.token, res.user);
        navigate('/');
        return;
      }

      if (res.status === '2fa_required' && res.tempToken) {
        setTempToken(res.tempToken);
        setStep('2fa_verify');
        setCode('');
        return;
      }

      if (res.status === '2fa_setup_required' && res.tempToken) {
        setTempToken(res.tempToken);
        setQrCodeDataUrl(res.qrCodeDataUrl || '');
        setSecret(res.secret || '');
        setStep('2fa_setup');
        setCode('');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<LoginResponse>('/auth/verify-2fa', {
        method: 'POST',
        body: JSON.stringify({ tempToken, code }),
      });

      if (res.status === 'authenticated' && res.token && res.user) {
        setSession(res.token, res.user);
        navigate('/');
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const copySecret = async () => {
    await navigator.clipboard.writeText(secret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden">
      <div className="pointer-events-none absolute -top-32 left-1/2 h-96 w-96 -translate-x-1/2 rounded-full bg-cyan-500/15 blur-3xl" />

      <div className="glass-panel relative w-full max-w-md rounded-2xl p-7">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-cyan-500/20 to-indigo-600/30 border border-cyan-400/30 text-cyan-300 shadow-[0_0_25px_rgba(34,211,238,0.2)]">
            <Server className="h-6 w-6" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-white">NetSolutions</h1>
          <p className="mt-1 text-xs text-slate-400">
            NOC • Gestão de Empresas, Dispositivos, GRE & Backups
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
            {error}
          </div>
        )}

        {step === 'credentials' && (
          <form onSubmit={handleCredentialsSubmit} className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                E-mail
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="admin@consultoria.local"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Senha
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-3.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="mt-2 w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition-colors cursor-pointer"
            >
              {loading ? 'Validando...' : 'Continuar para 2FA'}
            </button>
          </form>
        )}

        {step === '2fa_setup' && (
          <form onSubmit={handleVerify2fa} className="space-y-4">
            <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/30 p-4 text-center">
              <div className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-300">
                <ShieldCheck className="h-4 w-4" />
                Primeiro Acesso — Configure o Google Authenticator
              </div>
              <p className="text-xs text-slate-300 mb-3">
                Abra o app <strong>Google Authenticator</strong> no celular, toque em <strong>+</strong> e escaneie o QR Code abaixo:
              </p>

              {qrCodeDataUrl && (
                <div className="mx-auto inline-block rounded-xl bg-white p-2.5 shadow-md">
                  <img
                    src={qrCodeDataUrl}
                    alt="QR Code Google Authenticator"
                    className="h-44 w-44"
                  />
                </div>
              )}

              <div className="mt-3">
                <p className="text-[11px] text-slate-400 mb-1">Ou insira a chave manual:</p>
                <div className="flex items-center justify-center gap-2">
                  <code className="rounded bg-slate-950 px-2.5 py-1 text-xs font-mono text-emerald-300 border border-slate-800">
                    {secret}
                  </code>
                  <button
                    type="button"
                    onClick={copySecret}
                    className="rounded border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-white cursor-pointer"
                  >
                    {copiedSecret ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Digite o código de 6 dígitos gerado no app
              </label>
              <div className="relative">
                <KeyRound className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-500" />
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  autoFocus
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="000000"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-3.5 text-center font-mono text-lg tracking-[0.4em] text-white placeholder-slate-600 focus:border-indigo-500 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || code.length < 6}
              className="w-full rounded-lg bg-emerald-600 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Ativando 2FA...' : 'Ativar 2FA e Entrar'}
            </button>

            <button
              type="button"
              onClick={() => setStep('credentials')}
              className="flex w-full items-center justify-center gap-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Voltar para o login
            </button>
          </form>
        )}

        {step === '2fa_verify' && (
          <form onSubmit={handleVerify2fa} className="space-y-4">
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 text-center">
              <ShieldCheck className="mx-auto mb-2 h-8 w-8 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white">
                Verificação em Dois Fatores (Google)
              </h2>
              <p className="mt-1 text-xs text-slate-400">
                Informe o código de 6 dígitos exibido no seu Google Authenticator para <strong className="text-slate-200">{email}</strong>.
              </p>
            </div>

            <div>
              <input
                type="text"
                inputMode="numeric"
                required
                autoFocus
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder="000000"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-3 px-4 text-center font-mono text-2xl tracking-[0.5em] text-white placeholder-slate-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={loading || code.length < 6}
              className="w-full rounded-lg bg-indigo-600 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
            >
              {loading ? 'Verificando...' : 'Confirmar e Acessar'}
            </button>

            <button
              type="button"
              onClick={() => setStep('credentials')}
              className="flex w-full items-center justify-center gap-1.5 text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Usar outra conta
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
