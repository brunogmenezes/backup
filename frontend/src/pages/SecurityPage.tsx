import React, { useState } from 'react';
import { ShieldCheck, KeyRound, Lock, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api/client';
import { useAuth } from '../context/AuthContext';

export const SecurityPage: React.FC = () => {
  const { user, refreshUser } = useAuth();
  const [qrCode, setQrCode] = useState('');
  const [secret, setSecret] = useState('');
  const [code, setCode] = useState('');
  const [twoFaMsg, setTwoFaMsg] = useState('');
  const [twoFaErr, setTwoFaErr] = useState('');

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwdMsg, setPwdMsg] = useState('');
  const [pwdErr, setPwdErr] = useState('');

  const handleGenerate2fa = async () => {
    setTwoFaErr('');
    setTwoFaMsg('');
    try {
      const res = await apiFetch<{ qrCodeDataUrl: string; secret: string }>(
        '/auth/2fa/generate',
        { method: 'POST' }
      );
      setQrCode(res.qrCodeDataUrl);
      setSecret(res.secret);
      setCode('');
    } catch (err) {
      setTwoFaErr((err as Error).message);
    }
  };

  const handleConfirm2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setTwoFaErr('');
    setTwoFaMsg('');
    try {
      const res = await apiFetch<{ message: string }>('/auth/2fa/confirm', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      setTwoFaMsg(res.message);
      setQrCode('');
      setSecret('');
      setCode('');
      await refreshUser();
    } catch (err) {
      setTwoFaErr((err as Error).message);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdErr('');
    setPwdMsg('');
    try {
      const res = await apiFetch<{ message: string }>('/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setPwdMsg(res.message);
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      setPwdErr((err as Error).message);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-white">Segurança & 2FA Google</h1>
        <p className="text-sm text-slate-400">
          Gerencie a autenticação em dois fatores (Google Authenticator) e sua senha de acesso.
        </p>
      </div>

      {/* Google 2FA Card */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Google Authenticator (TOTP)
              </h2>
              <p className="text-xs text-slate-400">
                Status atual:{' '}
                <strong
                  className={
                    user?.twoFactorEnabled ? 'text-emerald-400' : 'text-amber-400'
                  }
                >
                  {user?.twoFactorEnabled ? 'Ativado' : 'Desativado'}
                </strong>
              </p>
            </div>
          </div>

          <button
            onClick={handleGenerate2fa}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {user?.twoFactorEnabled ? 'Reconfigurar 2FA (Novo QR)' : 'Configurar 2FA Agora'}
          </button>
        </div>

        {twoFaMsg && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
            {twoFaMsg}
          </div>
        )}
        {twoFaErr && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
            {twoFaErr}
          </div>
        )}

        {qrCode && (
          <form
            onSubmit={handleConfirm2fa}
            className="rounded-xl border border-slate-800 bg-slate-950/70 p-5 flex flex-col sm:flex-row items-center gap-6"
          >
            <div className="rounded-xl bg-white p-2.5 shrink-0">
              <img src={qrCode} alt="QR Code 2FA" className="h-44 w-44" />
            </div>
            <div className="flex-1 space-y-3 w-full">
              <p className="text-sm text-slate-200">
                Escaneie o QR Code no <strong>Google Authenticator</strong> ou digite a chave:
              </p>
              <code className="block rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-mono text-emerald-300">
                {secret}
              </code>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <KeyRound className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="Código 6 dígitos"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 py-2 pl-9 pr-3 font-mono text-sm text-white"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  Confirmar
                </button>
              </div>
            </div>
          </form>
        )}
      </div>

      {/* Change Password Card */}
      <form
        onSubmit={handleChangePassword}
        className="rounded-2xl border border-slate-800 bg-slate-900 p-6 space-y-4"
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-white">Alterar Senha de Acesso</h2>
            <p className="text-xs text-slate-400">Recomendado alterar a senha padrão antes de publicar na VPS.</p>
          </div>
        </div>

        {pwdMsg && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300">
            {pwdMsg}
          </div>
        )}
        {pwdErr && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-sm text-rose-300">
            {pwdErr}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Senha Atual
            </label>
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Nova Senha (mín. 8 caracteres)
            </label>
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-500 cursor-pointer"
        >
          Atualizar Senha
        </button>
      </form>
    </div>
  );
};
