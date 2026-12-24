import React, { useEffect, useState } from 'react';
import {
  MessageSquare,
  RefreshCw,
  Send,
  CheckCircle2,
  XCircle,
  Save,
  Bell,
  Eye,
  EyeOff,
  Users,
  Copy,
  Check,
} from 'lucide-react';

interface EvolutionGroupItem {
  id: string;
  subject: string;
  size: number | null;
}
import { apiFetch } from '../api/client';

interface EvolutionConfigResponse {
  enabled: boolean;
  baseUrl: string;
  hasApiKey: boolean;
  apiKeyMasked: string;
  instanceName: string;
  defaultRecipientId: string;
  notifyOffline: boolean;
  notifySshChanges: boolean;
  notifyBackupOverdue: boolean;
  backupOverdueDays: number;
  ignoreSslErrors: boolean;
}

interface EvolutionStatusResponse {
  connected: boolean;
  state: string;
  instanceName: string;
  message: string;
}

interface AlertLogEntry {
  id: number;
  companyId: number | null;
  deviceId: number | null;
  alertType: string;
  recipientId: string;
  message: string;
  status: string;
  errorMessage: string | null;
  sentAt: string;
}

function formatDatePtBr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

const ALERT_TYPE_LABELS: Record<string, { label: string; cls: string }> = {
  offline: { label: 'Offline', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  online: { label: 'Online', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  ssh_change: { label: 'Mudança SSH', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  backup_overdue: { label: 'Backup', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' },
  test: { label: 'Teste', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
};

export const EvolutionPage: React.FC = () => {
  const [enabled, setEnabled] = useState(false);
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [instanceName, setInstanceName] = useState('');
  const [defaultRecipientId, setDefaultRecipientId] = useState('');
  const [notifyOffline, setNotifyOffline] = useState(true);
  const [notifySshChanges, setNotifySshChanges] = useState(true);
  const [notifyBackupOverdue, setNotifyBackupOverdue] = useState(true);
  const [backupOverdueDays, setBackupOverdueDays] = useState(3);
  const [ignoreSslErrors, setIgnoreSslErrors] = useState(false);

  const [connStatus, setConnStatus] = useState<EvolutionStatusResponse | null>(null);
  const [checkingConn, setCheckingConn] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  const [testRecipient, setTestRecipient] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [runningBackupAlerts, setRunningBackupAlerts] = useState(false);
  const [logs, setLogs] = useState<AlertLogEntry[]>([]);
  const [groups, setGroups] = useState<EvolutionGroupItem[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [groupSearch, setGroupSearch] = useState('');
  const [copiedGroupId, setCopiedGroupId] = useState('');

  const loadAll = async () => {
    const [cfg, logRows] = await Promise.all([
      apiFetch<EvolutionConfigResponse>('/evolution/config'),
      apiFetch<AlertLogEntry[]>('/evolution/logs'),
    ]);
    setEnabled(cfg.enabled);
    setBaseUrl(cfg.baseUrl);
    setHasApiKey(cfg.hasApiKey);
    setInstanceName(cfg.instanceName);
    setDefaultRecipientId(cfg.defaultRecipientId);
    setNotifyOffline(cfg.notifyOffline);
    setNotifySshChanges(cfg.notifySshChanges);
    setNotifyBackupOverdue(cfg.notifyBackupOverdue);
    setBackupOverdueDays(cfg.backupOverdueDays || 3);
    setIgnoreSslErrors(Boolean(cfg.ignoreSslErrors));
    setLogs(logRows);

    if (cfg.baseUrl && cfg.instanceName && cfg.hasApiKey) {
      checkConnection();
    }
  };

  const checkConnection = async (useFormOverrides = false) => {
    setCheckingConn(true);
    try {
      const res = await apiFetch<EvolutionStatusResponse>('/evolution/status', {
        method: 'POST',
        body: JSON.stringify(
          useFormOverrides
            ? { baseUrl, apiKey: apiKey || undefined, instanceName, ignoreSslErrors }
            : {}
        ),
      });
      setConnStatus(res);
    } finally {
      setCheckingConn(false);
    }
  };

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    setError('');
    try {
      const res = await apiFetch<{
        message: string;
        connection: EvolutionStatusResponse;
      }>('/evolution/config', {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          baseUrl,
          apiKey: apiKey.trim() ? apiKey.trim() : undefined,
          instanceName,
          defaultRecipientId,
          notifyOffline,
          notifySshChanges,
          notifyBackupOverdue,
          backupOverdueDays: Number(backupOverdueDays) || 3,
          ignoreSslErrors,
        }),
      });
      setApiKey('');
      setHasApiKey(true);
      setConnStatus(res.connection);
      setFeedback(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTest(true);
    setFeedback('');
    setError('');
    try {
      const res = await apiFetch<{ message: string }>('/evolution/test-message', {
        method: 'POST',
        body: JSON.stringify({ recipientId: testRecipient || defaultRecipientId }),
      });
      setFeedback(res.message);
      const logRows = await apiFetch<AlertLogEntry[]>('/evolution/logs');
      setLogs(logRows);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSendingTest(false);
    }
  };

  const handleRunBackupAlertsNow = async () => {
    setRunningBackupAlerts(true);
    setFeedback('');
    setError('');
    try {
      const res = await apiFetch<{
        companiesNotified: number;
        devicesAlerted: number;
        skippedReason?: string;
      }>('/evolution/run-backup-alerts', {
        method: 'POST',
        body: JSON.stringify({ force: true }),
      });
      if (res.skippedReason) {
        setFeedback(res.skippedReason);
      } else {
        setFeedback(
          `Alertas de backup disparados: ${res.companiesNotified} empresa(s) notificada(s), ${res.devicesAlerted} equipamento(s) reportado(s).`
        );
      }
      const logRows = await apiFetch<AlertLogEntry[]>('/evolution/logs');
      setLogs(logRows);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setRunningBackupAlerts(false);
    }
  };

  const handleLoadGroups = async () => {
    setLoadingGroups(true);
    setError('');
    try {
      const list = await apiFetch<EvolutionGroupItem[]>('/evolution/groups');
      setGroups(list);
      setFeedback(`${list.length} grupo(s) WhatsApp carregado(s) da instância.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoadingGroups(false);
    }
  };

  const handleCopyGroup = async (id: string) => {
    await navigator.clipboard.writeText(id);
    setCopiedGroupId(id);
    setTimeout(() => setCopiedGroupId(''), 1800);
  };

  const filteredGroups = groups.filter((g) => {
    if (!groupSearch.trim()) return true;
    const q = groupSearch.toLowerCase();
    return g.subject.toLowerCase().includes(q) || g.id.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Integração Evolution API (WhatsApp)
          </h1>
          <p className="text-sm text-slate-400">
            Configure a instância Evolution para enviar alertas automáticos de queda, mudanças SSH e backups atrasados para o ID de cada empresa.
          </p>
        </div>
        <button
          onClick={handleRunBackupAlertsNow}
          disabled={runningBackupAlerts}
          className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
        >
          <Bell className={`h-4 w-4 ${runningBackupAlerts ? 'animate-pulse' : ''}`} />
          {runningBackupAlerts ? 'Verificando Backups...' : 'Disparar Alertas de Backup Agora'}
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {feedback}
        </div>
      )}
      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Connection Status Card */}
      <div className="glass-panel rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div
            className={`flex h-11 w-11 items-center justify-center rounded-xl border ${
              connStatus?.connected
                ? 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {connStatus?.connected ? (
              <CheckCircle2 className="h-5 w-5" />
            ) : (
              <XCircle className="h-5 w-5" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span
                className={`h-2.5 w-2.5 rounded-full ${
                  connStatus?.connected
                    ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                    : 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.85)]'
                }`}
              />
              <h2 className="text-sm font-semibold text-white">
                {connStatus?.connected
                  ? 'Instância Evolution Conectada'
                  : 'Instância Desconectada / Não Validada'}
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              {connStatus?.message || 'Preencha IP/URL, API Key e Instância e clique em Validar Conexão.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => checkConnection(true)}
          disabled={checkingConn}
          className="inline-flex items-center gap-2 rounded-xl border border-white/[0.1] bg-white/[0.04] px-4 py-2 text-xs font-semibold text-white hover:bg-white/[0.08] disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${checkingConn ? 'animate-spin' : ''}`} />
          {checkingConn ? 'Validando...' : 'Validar Conexão'}
        </button>
      </div>

      {/* Main Config Form */}
      <form onSubmit={handleSave} autoComplete="off" className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-white/[0.06] pb-4">
          <div className="flex items-center gap-2.5">
            <MessageSquare className="h-5 w-5 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Credenciais da Evolution API
            </h2>
          </div>
          <label className="inline-flex items-center gap-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
            />
            <span className="text-xs font-semibold text-slate-200">
              {enabled ? 'Alertas Ativos' : 'Alertas Pausados'}
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              IP ou URL da Evolution API *
            </label>
            <input
              type="text"
              name="evo_endpoint_url"
              autoComplete="off"
              data-lpignore="true"
              required
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="Ex: https://zap.netsolutions.com.br ou http://127.0.0.1:8080"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Instância *
            </label>
            <input
              type="text"
              name="evo_instance_id"
              autoComplete="new-password"
              data-lpignore="true"
              required
              value={instanceName}
              onChange={(e) => setInstanceName(e.target.value)}
              placeholder="Ex: netsolutions"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              API Key {hasApiKey ? '(deixe vazio para manter a atual)' : '*'}
            </label>
            <div className="relative">
              <input
                type="text"
                name="evo_token_secret"
                autoComplete="new-password"
                data-lpignore="true"
                data-1p-ignore="true"
                spellCheck={false}
                required={!hasApiKey}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={hasApiKey ? '•••••••••••••••••••••••• (salva)' : 'Cole sua Global/Instance API Key'}
                className={`w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 pr-10 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none ${
                  showKey ? '' : 'secret-mask'
                }`}
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-white cursor-pointer"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              ID Padrão / Fallback (opcional)
            </label>
            <input
              type="text"
              value={defaultRecipientId}
              onChange={(e) => setDefaultRecipientId(e.target.value)}
              placeholder="Grupo NOC ou número padrão"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="inline-flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={ignoreSslErrors}
                onChange={(e) => setIgnoreSslErrors(e.target.checked)}
                className="rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-500"
              />
              <span>
                Aceitar certificado SSL autoassinado / IP direto{' '}
                <span className="text-slate-500">(marque se usar https://IP sem domínio SSL válido)</span>
              </span>
            </label>
          </div>
        </div>

        {/* Alert triggers */}
        <div className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-4 space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Eventos que disparam alerta no WhatsApp
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-slate-950/60 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyOffline}
                onChange={(e) => setNotifyOffline(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
              />
              <div>
                <span className="text-xs font-semibold text-white block">
                  Falha de Comunicação
                </span>
                <span className="text-[11px] text-slate-400">
                  Avisa quando ficar Offline e quando voltar Online.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-slate-950/60 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={notifySshChanges}
                onChange={(e) => setNotifySshChanges(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
              />
              <div>
                <span className="text-xs font-semibold text-white block">
                  Mudança de Cenário (SSH)
                </span>
                <span className="text-[11px] text-slate-400">
                  Identity, modelo, versão, SNMP ou porta Winbox alterados.
                </span>
              </div>
            </label>

            <label className="flex items-start gap-2.5 rounded-lg border border-white/[0.06] bg-slate-950/60 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyBackupOverdue}
                onChange={(e) => setNotifyBackupOverdue(e.target.checked)}
                className="mt-0.5 rounded border-slate-600 bg-slate-900 text-cyan-500"
              />
              <div className="flex-1">
                <span className="text-xs font-semibold text-white block">
                  Backup Antigo / Sem Fazer
                </span>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <span>Após</span>
                  <input
                    type="number"
                    min={1}
                    max={90}
                    value={backupOverdueDays}
                    onChange={(e) => setBackupOverdueDays(Number(e.target.value))}
                    className="w-12 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-center font-mono text-xs text-white"
                  />
                  <span>dia(s)</span>
                </div>
              </div>
            </label>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-5 py-2.5 text-xs font-semibold text-white shadow-[0_0_20px_rgba(34,211,238,0.2)] hover:brightness-110 disabled:opacity-50 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Salvando e Validando...' : 'Salvar e Validar Conexão'}
          </button>
        </div>
      </form>

      {/* Send Test Message */}
      <form
        onSubmit={handleSendTest}
        autoComplete="off"
        className="glass-panel rounded-2xl p-5 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
      >
        <div className="flex-1">
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            Enviar Mensagem de Teste (ID do Grupo ou Número WhatsApp)
          </label>
          <input
            type="text"
            value={testRecipient}
            onChange={(e) => setTestRecipient(e.target.value)}
            placeholder={defaultRecipientId || 'Ex: 5596999999999 ou 120363012345678901@g.us'}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={sendingTest}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          {sendingTest ? 'Enviando...' : 'Enviar Teste'}
        </button>
      </form>

      {/* WhatsApp Groups Explorer */}
      <div className="glass-panel rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="h-5 w-5 text-cyan-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Grupos WhatsApp da Instância {groups.length > 0 ? `(${groups.length})` : ''}
              </h3>
              <p className="text-xs text-slate-400">
                Liste os grupos conectados para copiar o ID, testar envio ou definir como padrão.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLoadGroups}
            disabled={loadingGroups}
            className="inline-flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingGroups ? 'animate-spin' : ''}`} />
            {loadingGroups ? 'Carregando grupos...' : 'Listar Grupos do WhatsApp'}
          </button>
        </div>

        {groups.length > 0 && (
          <div className="space-y-3">
            <input
              type="text"
              value={groupSearch}
              onChange={(e) => setGroupSearch(e.target.value)}
              placeholder="Filtrar grupo por nome ou ID..."
              className="w-full max-w-md rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <div className="max-h-72 overflow-y-auto rounded-xl border border-white/[0.06] divide-y divide-white/[0.05]">
              {filteredGroups.map((g) => (
                <div
                  key={g.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 hover:bg-white/[0.025]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">
                      {g.subject}
                      {g.size !== null && (
                        <span className="ml-2 text-[10px] font-normal text-slate-500">
                          {g.size} membros
                        </span>
                      )}
                    </p>
                    <p className="font-mono text-[11px] text-cyan-300/90">{g.id}</p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setTestRecipient(g.id)}
                      className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                    >
                      Usar no Teste
                    </button>
                    <button
                      type="button"
                      onClick={() => setDefaultRecipientId(g.id)}
                      className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.07] cursor-pointer"
                    >
                      Definir Padrão
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyGroup(g.id)}
                      title="Copiar ID"
                      className="rounded-lg border border-white/[0.08] p-1.5 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {copiedGroupId === g.id ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Recent Alert Delivery Logs */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        <div className="border-b border-white/[0.06] px-5 py-3.5 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Histórico de Alertas Enviados ({logs.length})
          </h3>
        </div>
        {logs.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Nenhum alerta disparado ainda.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/[0.06] bg-white/[0.015] text-[10px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-2.5">Data</th>
                  <th className="px-4 py-2.5">Tipo</th>
                  <th className="px-4 py-2.5">Destino (ID)</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {logs.map((log) => {
                  const badge = ALERT_TYPE_LABELS[log.alertType] || {
                    label: log.alertType,
                    cls: 'bg-slate-800 text-slate-300 border-slate-700',
                  };
                  return (
                    <tr key={log.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2.5 font-mono text-slate-400 whitespace-nowrap">
                        {formatDatePtBr(log.sentAt)}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-300 whitespace-nowrap">
                        {log.recipientId}
                      </td>
                      <td className="px-4 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block h-2 w-2 rounded-full mr-1.5 ${
                            log.status === 'sent' ? 'bg-emerald-400' : 'bg-rose-500'
                          }`}
                        />
                        <span className={log.status === 'sent' ? 'text-emerald-300' : 'text-rose-300'}>
                          {log.status === 'sent' ? 'Enviado' : 'Erro'}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-400 max-w-md truncate" title={log.errorMessage || log.message}>
                        {log.errorMessage ? `Erro: ${log.errorMessage}` : log.message.split('\n')[0]}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
