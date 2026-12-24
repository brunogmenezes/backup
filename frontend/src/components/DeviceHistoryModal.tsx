import React, { useEffect, useState } from 'react';
import {
  X,
  History,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  CheckCheck,
  ArrowRight,
  Clock,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { Device, SshAuditCheckRecord } from '../types';

interface DeviceHistoryModalProps {
  open: boolean;
  device: Pick<Device, 'id' | 'name' | 'ipAddress' | 'brand' | 'model'> | null;
  onClose: () => void;
  onUpdated?: () => void;
}

interface SshHistoryResponse {
  deviceId: number;
  deviceName: string;
  hasUnseenChanges: boolean;
  lastSshCheckAt: string | null;
  lastSshStatus: string | null;
  history: SshAuditCheckRecord[];
}

function formatDatePtBr(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export const DeviceHistoryModal: React.FC<DeviceHistoryModalProps> = ({
  open,
  device,
  onClose,
  onUpdated,
}) => {
  const [data, setData] = useState<SshHistoryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [acking, setAcking] = useState(false);
  const [filter, setFilter] = useState<'all' | 'changed' | 'error'>('all');
  const [feedback, setFeedback] = useState('');

  const loadHistory = async () => {
    if (!device) return;
    setLoading(true);
    try {
      const res = await apiFetch<SshHistoryResponse>(`/devices/${device.id}/ssh-history`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && device) {
      setFeedback('');
      setFilter('all');
      loadHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, device?.id]);

  if (!open || !device) return null;

  const handleRunAuditNow = async () => {
    setAuditing(true);
    setFeedback('');
    try {
      const record = await apiFetch<SshAuditCheckRecord>(
        `/devices/${device.id}/ssh-audit`,
        { method: 'POST' }
      );
      if (record.status === 'changed') {
        setFeedback(
          `Mudança detectada! ${record.changes.length} campo(s) atualizado(s) automaticamente.`
        );
      } else if (record.status === 'error') {
        setFeedback(`Falha na checagem SSH: ${record.errorMessage}`);
      } else {
        setFeedback('Checagem SSH concluída sem alterações.');
      }
      await loadHistory();
      onUpdated?.();
    } catch (err) {
      setFeedback(`Erro: ${(err as Error).message}`);
    } finally {
      setAuditing(false);
    }
  };

  const handleAcknowledge = async () => {
    setAcking(true);
    try {
      await apiFetch(`/devices/${device.id}/ssh-history/ack`, { method: 'POST' });
      await loadHistory();
      onUpdated?.();
    } finally {
      setAcking(false);
    }
  };

  const items = (data?.history || []).filter((item) => {
    if (filter === 'changed') return item.status === 'changed';
    if (filter === 'error') return item.status === 'error';
    return true;
  });

  const changedCount = (data?.history || []).filter((i) => i.status === 'changed').length;
  const errorCount = (data?.history || []).filter((i) => i.status === 'error').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="glass-panel w-full max-w-3xl rounded-2xl shadow-2xl max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/10 border border-amber-400/25 text-amber-300">
              <History className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Histórico de Checagens SSH — {data?.deviceName || device.name}
              </h2>
              <p className="text-xs text-slate-400 font-mono">
                {device.ipAddress} • {device.brand} {device.model}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {data?.hasUnseenChanges && (
              <button
                onClick={handleAcknowledge}
                disabled={acking}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                {acking ? 'Confirmando...' : 'Ciente das Mudanças'}
              </button>
            )}
            <button
              onClick={handleRunAuditNow}
              disabled={auditing}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:brightness-110 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${auditing ? 'animate-spin' : ''}`} />
              {auditing ? 'Consultando SSH...' : 'Checar SSH Agora'}
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-white/[0.015] px-6 py-2.5">
          <div className="flex items-center gap-1.5">
            {[
              { id: 'all' as const, label: `Todos (${data?.history.length || 0})` },
              { id: 'changed' as const, label: `Mudanças (${changedCount})` },
              { id: 'error' as const, label: `Erros (${errorCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilter(tab.id)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  filter === tab.id
                    ? 'bg-cyan-500/15 text-cyan-300 border border-cyan-400/30'
                    : 'text-slate-400 hover:text-white border border-transparent'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          {data?.lastSshCheckAt && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
              <Clock className="h-3 w-3" />
              Última checagem: {formatDatePtBr(data.lastSshCheckAt)}
            </span>
          )}
        </div>

        {feedback && (
          <div className="mx-6 mt-4 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
            {feedback}
          </div>
        )}

        {/* Timeline List */}
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Carregando histórico de auditoria...
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/[0.08] py-12 text-center">
              <History className="mx-auto mb-2.5 h-8 w-8 text-slate-600" />
              <p className="text-sm font-medium text-slate-300">
                Nenhum registro encontrado neste filtro
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Clique em <strong>Checar SSH Agora</strong> para executar a primeira auditoria ou aguarde a verificação periódica automática.
              </p>
            </div>
          ) : (
            items.map((entry) => (
              <div
                key={entry.id}
                className={`rounded-xl border p-4 transition-colors ${
                  entry.status === 'changed' && !entry.alertAcknowledged
                    ? 'border-amber-400/40 bg-amber-500/[0.07]'
                    : entry.status === 'changed'
                      ? 'border-amber-500/20 bg-white/[0.025]'
                      : entry.status === 'error'
                        ? 'border-rose-500/25 bg-rose-500/[0.04]'
                        : 'border-white/[0.06] bg-white/[0.02]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {entry.status === 'changed' ? (
                      <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
                    ) : entry.status === 'error' ? (
                      <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    )}
                    <span
                      className={`text-xs font-semibold ${
                        entry.status === 'changed'
                          ? 'text-amber-300'
                          : entry.status === 'error'
                            ? 'text-rose-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      {entry.status === 'changed'
                        ? `Mudança detectada (${entry.changes.length})`
                        : entry.status === 'error'
                          ? 'Falha na conexão SSH'
                          : 'Checagem OK — Sem alterações'}
                    </span>
                    {entry.status === 'changed' && !entry.alertAcknowledged && (
                      <span className="rounded-full bg-amber-400/20 border border-amber-400/40 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                        Novo alerta
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
                    <span className="rounded bg-white/[0.05] px-1.5 py-0.5 text-[10px]">
                      {entry.triggerType === 'manual' ? 'Manual' : 'Automático'}
                    </span>
                    {entry.targetHost && <span>{entry.targetHost}</span>}
                    <span>{formatDatePtBr(entry.checkedAt)}</span>
                  </div>
                </div>

                {/* Diff cards for detected changes */}
                {entry.changes.length > 0 && (
                  <div className="mt-3 space-y-1.5">
                    {entry.changes.map((chg, idx) => (
                      <div
                        key={`${entry.id}-${chg.field}-${idx}`}
                        className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-950/70 border border-white/[0.06] px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-slate-300 min-w-[130px]">
                          {chg.label}:
                        </span>
                        <span className="rounded bg-rose-500/10 border border-rose-500/20 px-2 py-0.5 font-mono text-[11px] text-rose-300 line-through">
                          {chg.before}
                        </span>
                        <ArrowRight className="h-3.5 w-3.5 text-slate-500 shrink-0" />
                        <span className="rounded bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 font-mono text-[11px] text-emerald-300 font-semibold">
                          {chg.after}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Error message */}
                {entry.errorMessage && (
                  <p className="mt-2 rounded-lg bg-rose-950/40 border border-rose-500/20 px-3 py-2 font-mono text-[11px] text-rose-200">
                    {entry.errorMessage}
                  </p>
                )}

                {/* Snapshot summary */}
                {entry.snapshot && entry.status !== 'error' && (
                  <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400">
                    {entry.snapshot.model && <span>Modelo: {entry.snapshot.model}</span>}
                    {entry.snapshot.firmwareVersion && (
                      <span>Versão: {entry.snapshot.firmwareVersion}</span>
                    )}
                    {entry.snapshot.uptime && <span>Uptime: {entry.snapshot.uptime}</span>}
                    {entry.snapshot.serialNumber && (
                      <span>S/N: {entry.snapshot.serialNumber}</span>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
