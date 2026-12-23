import React, { useEffect, useState } from 'react';
import {
  HardDrive,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Plus,
  Trash2,
  Power,
  Download,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { PureFtpConfigSummary, PureFtpUser } from '../types';

interface PureFtpStatusResponse {
  config: PureFtpConfigSummary;
  connection: {
    ok: boolean;
    mode: 'mysql' | 'local';
    message: string;
    userCount?: number;
  };
}

export const PureFtpPage: React.FC = () => {
  const [status, setStatus] = useState<PureFtpStatusResponse | null>(null);
  const [users, setUsers] = useState<PureFtpUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const [feedback, setFeedback] = useState('');

  // Quick create form
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [directory, setDirectory] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [st, us] = await Promise.all([
        apiFetch<PureFtpStatusResponse>('/pureftp/status'),
        apiFetch<PureFtpUser[]>('/pureftp/users').catch(() => []),
      ]);
      setStatus(st);
      setUsers(us);
      if (!directory && st.config.baseDir) {
        setDirectory(`${st.config.baseDir}/`);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    try {
      await apiFetch('/pureftp/users', {
        method: 'POST',
        body: JSON.stringify({ username, password, directory, status: '1' }),
      });
      setUsername('');
      setPassword('');
      setFeedback(`Usuário FTP "${username}" salvo com sucesso.`);
      await loadData();
    } catch (err) {
      setFeedback(`Erro: ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (u: PureFtpUser) => {
    const nextStatus = u.status === '1' ? '0' : '1';
    await apiFetch(`/pureftp/users/${encodeURIComponent(u.username)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus }),
    });
    loadData();
  };

  const handleDelete = async (u: PureFtpUser) => {
    if (!window.confirm(`Excluir conta FTP "${u.username}"?`)) return;
    await apiFetch(`/pureftp/users/${encodeURIComponent(u.username)}`, {
      method: 'DELETE',
    });
    loadData();
  };

  const handleScanAll = async () => {
    setScanning(true);
    setFeedback('');
    try {
      const res = await apiFetch<{
        scannedCompanies: number;
        scannedDevices: number;
        updatedDevices: number;
        filesFound: number;
      }>('/pureftp/scan-backups', { method: 'POST' });
      setFeedback(
        `Varredura concluída: ${res.filesFound} arquivo(s) em ${res.scannedCompanies} empresa(s), ${res.updatedDevices} dispositivo(s) atualizado(s).`
      );
    } finally {
      setScanning(false);
    }
  };

  const handleImportCompanies = async () => {
    setImporting(true);
    setFeedback('');
    try {
      const res = await apiFetch<{
        totalFound: number;
        imported: number;
        skipped: number;
      }>('/pureftp/import-companies', { method: 'POST' });
      setFeedback(
        `Importação concluída: ${res.imported} empresa(s) importada(s) do Pure-FTPd (${res.skipped} já existente(s)).`
      );
    } catch (err) {
      setFeedback(`Erro ao importar: ${(err as Error).message}`);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Pure-FTPd (MySQL) & Backups</h1>
          <p className="text-sm text-slate-400">
            Gerencie usuários salvos na tabela MySQL do Pure-FTPd e sincronize os backups recebidos.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleImportCompanies}
            disabled={importing}
            className="inline-flex items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-sm font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            {importing ? 'Importando...' : 'Importar Contas como Empresas'}
          </button>
          <button
            onClick={handleScanAll}
            disabled={scanning}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
            Varrer Pasta de Backups Agora
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/30 px-4 py-3 text-sm text-indigo-200">
          {feedback}
        </div>
      )}

      {/* Status Card */}
      {status && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              {status.connection.ok ? (
                <CheckCircle2 className="mt-0.5 h-6 w-6 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="mt-0.5 h-6 w-6 text-rose-400 shrink-0" />
              )}
              <div>
                <h2 className="text-base font-semibold text-white">
                  {status.connection.mode === 'mysql'
                    ? 'Integração MySQL Pure-FTPd Ativa'
                    : 'Modo Local (Desenvolvimento)'}
                </h2>
                <p className="mt-1 text-xs text-slate-400">{status.connection.message}</p>
              </div>
            </div>

            <button
              onClick={loadData}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Testar Conexão
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4 rounded-xl bg-slate-950/70 p-3.5 border border-slate-800 text-xs">
            <div>
              <span className="text-slate-500 block">Servidor FTP</span>
              <span className="font-mono text-slate-200">
                {status.config.serverHost}:{status.config.serverPort}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">Tabela MySQL</span>
              <span className="font-mono text-slate-200">{status.config.table}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Hash de Senha</span>
              <span className="font-mono uppercase text-cyan-300">{status.config.crypt}</span>
            </div>
            <div>
              <span className="text-slate-500 block">Diretório Monitorado</span>
              <span className="font-mono text-slate-200 truncate block">
                {status.config.backupStoragePath}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Add/Update FTP User */}
      <form
        onSubmit={handleCreateUser}
        className="rounded-2xl border border-slate-800 bg-slate-900 p-5 space-y-4"
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-white">
          <HardDrive className="h-4 w-4 text-cyan-400" />
          Criar ou Atualizar Usuário FTP Avulso
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <input
            type="text"
            required
            maxLength={16}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="Usuário FTP (máx. 16 chars)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Senha FTP"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
          />
          <input
            type="text"
            required
            value={directory}
            onChange={(e) => setDirectory(e.target.value)}
            placeholder="/home/ftpusers/cliente"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {saving ? 'Salvando...' : 'Salvar Usuário FTP'}
          </button>
        </div>
      </form>

      {/* Users Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden">
        <div className="border-b border-slate-800 px-5 py-3.5 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Contas FTP Cadastradas ({users.length})
          </h3>
        </div>
        {users.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            Nenhuma conta FTP cadastrada ainda. Ao criar uma empresa, a conta FTP é criada automaticamente.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/70 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Usuário</th>
                  <th className="px-4 py-3">Diretório</th>
                  <th className="px-4 py-3">UID / GID</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {users.map((u) => (
                  <tr key={u.username} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-cyan-300">
                      {u.username}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-300">
                      {u.directory}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-400">
                      {u.uid}:{u.gid}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          u.status === '1'
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                        }`}
                      >
                        {u.status === '1' ? 'Ativo' : 'Bloqueado'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => handleToggle(u)}
                          title={u.status === '1' ? 'Desativar' : 'Ativar'}
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                        >
                          <Power className="h-4 w-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(u)}
                          title="Excluir"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
