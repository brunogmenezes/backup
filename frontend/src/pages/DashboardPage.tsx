import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  Router,
  Network,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  HardDrive,
  ArrowRight,
  Activity,
  WifiOff,
  History,
  CheckCheck,
  ShieldAlert,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { DashboardData, DashboardUnseenChangeAlert } from '../types';
import { DeviceHistoryModal } from '../components/DeviceHistoryModal';

export const DashboardPage: React.FC = () => {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [pinging, setPinging] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [scanMessage, setScanMessage] = useState('');
  const [historyTarget, setHistoryTarget] = useState<{
    id: number;
    name: string;
    ipAddress: string;
    brand: string;
    model: string;
  } | null>(null);

  const loadDashboard = async () => {
    try {
      const res = await apiFetch<DashboardData>('/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const handleScanAll = async () => {
    setScanning(true);
    setScanMessage('');
    try {
      const res = await apiFetch<{
        scannedDevices: number;
        updatedDevices: number;
        filesFound: number;
      }>('/pureftp/scan-backups', { method: 'POST' });
      setScanMessage(
        `Varredura concluída: ${res.filesFound} arquivo(s) encontrado(s), ${res.updatedDevices} dispositivo(s) atualizado(s).`
      );
      await loadDashboard();
    } catch (err) {
      setScanMessage(`Erro na varredura: ${(err as Error).message}`);
    } finally {
      setScanning(false);
    }
  };

  const handlePingAll = async () => {
    setPinging(true);
    setScanMessage('');
    try {
      const res = await apiFetch<{
        checked: number;
        online: number;
        offline: number;
      }>('/dashboard/ping-all', { method: 'POST' });
      setScanMessage(
        `Heartbeat concluído: ${res.online} online, ${res.offline} offline (total: ${res.checked} dispositivo(s)).`
      );
      await loadDashboard();
    } catch (err) {
      setScanMessage(`Erro no heartbeat: ${(err as Error).message}`);
    } finally {
      setPinging(false);
    }
  };

  const handleAuditAll = async () => {
    setAuditing(true);
    setScanMessage('');
    try {
      const res = await apiFetch<{
        checked: number;
        ok: number;
        changed: number;
        errors: number;
      }>('/dashboard/ssh-audit-all', { method: 'POST' });
      setScanMessage(
        `Auditoria SSH geral concluída: ${res.checked} dispositivo(s), ${res.changed} mudança(s) detectada(s), ${res.errors} erro(s).`
      );
      await loadDashboard();
    } catch (err) {
      setScanMessage(`Erro na auditoria SSH: ${(err as Error).message}`);
    } finally {
      setAuditing(false);
    }
  };

  const handleAckAlert = async (alert: DashboardUnseenChangeAlert) => {
    await apiFetch(`/devices/${alert.deviceId}/ssh-history/ack`, { method: 'POST' });
    await loadDashboard();
  };

  if (loading || !data) {
    return (
      <div className="flex h-64 items-center justify-center text-slate-400">
        Carregando painel...
      </div>
    );
  }

  const { stats } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Painel de Consultoria</h1>
          <p className="text-sm text-slate-400">
            Visão geral de empresas, dispositivos de rede e status dos backups Pure-FTPd.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleAuditAll}
            disabled={auditing}
            className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-sm font-medium text-amber-300 hover:bg-amber-500/20 disabled:opacity-50 cursor-pointer"
          >
            <History className={`h-4 w-4 ${auditing ? 'animate-spin' : ''}`} />
            {auditing ? 'Auditando SSH...' : 'Checar SSH Geral'}
          </button>
          <button
            onClick={handlePingAll}
            disabled={pinging}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-sm font-medium text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
          >
            <Activity className={`h-4 w-4 ${pinging ? 'animate-pulse' : ''}`} />
            {pinging ? 'Pingando...' : 'Testar Ping Geral'}
          </button>
          <button
            onClick={handleScanAll}
            disabled={scanning}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
            {scanning ? 'Varrendo Backups...' : 'Sincronizar Backups'}
          </button>
          <Link
            to="/companies"
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(34,211,238,0.2)] hover:brightness-110 transition-all"
          >
            <Building2 className="h-4 w-4" />
            Gerenciar Empresas
          </Link>
        </div>
      </div>

      {scanMessage && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/30 px-4 py-3 text-sm text-indigo-200">
          {scanMessage}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Empresas</span>
            <Building2 className="h-4 w-4 text-cyan-400" />
          </div>
          <p className="mt-3 text-3xl font-bold font-mono text-white">{stats.totalCompanies}</p>
          <p className="mt-1 text-xs text-slate-500">Clientes cadastrados</p>
        </div>

        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Dispositivos</span>
            <Router className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-3 text-3xl font-bold font-mono text-white">{stats.totalDevices}</p>
          <p className="mt-1 text-xs text-slate-500">
            <span className="text-emerald-400 font-semibold">{stats.onlineCount} online</span>
            {' • '}
            <span className={stats.offlineCount > 0 ? 'text-rose-400 font-semibold' : ''}>
              {stats.offlineCount} offline
            </span>
            {' • '}
            {stats.greCount} GRE
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Backups em Dia</span>
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-3 text-3xl font-bold font-mono text-emerald-400">{stats.backupOk}</p>
          <p className="mt-1 text-xs text-slate-500">Atualizados nas últimas 48h</p>
        </div>

        <div className="glass-panel rounded-2xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Atenção / Sem Backup</span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <p className="mt-3 text-3xl font-bold font-mono text-amber-400">
            {stats.backupWarning + stats.backupCritical + stats.backupNever}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {stats.backupCritical} atrasados • {stats.backupNever} nunca feitos
          </p>
        </div>
      </div>

      {/* RouterOS Firmware & CVE Summary Banner */}
      {((stats.mikrotikVulnerableCount ?? 0) > 0 || (stats.mikrotikOutdatedCount ?? 0) > 0) && (
        <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4 border-rose-500/30">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-400">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-white">
                RouterOS: {stats.mikrotikVulnerableCount || 0} equipamento(s) com CVEs/segurança e{' '}
                {stats.mikrotikOutdatedCount || 0} desatualizado(s)
              </p>
              <p className="text-xs text-slate-400">
                Última versão oficial Stable:{' '}
                {stats.latestRouterOsV7 && (
                  <span className="font-mono font-semibold text-emerald-400">
                    v7 {stats.latestRouterOsV7}
                  </span>
                )}
                {stats.latestRouterOsV7 && stats.latestRouterOsV6 ? ' • ' : ''}
                {stats.latestRouterOsV6 && (
                  <span className="font-mono font-semibold text-cyan-400">
                    v6 {stats.latestRouterOsV6}
                  </span>
                )}
              </p>
            </div>
          </div>

          <Link
            to="/routeros"
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-400 hover:bg-rose-500/20 transition-colors"
          >
            Ver Falhas & CVEs por Empresa
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}

      {/* Unseen SSH Configuration/Firmware Change Alerts */}
      {data.unseenChangeAlerts && data.unseenChangeAlerts.length > 0 && (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-500/[0.07] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-amber-300">
              <AlertTriangle className="h-5 w-5" />
              <h2 className="text-base font-semibold">
                Alertas de Mudanças Detectadas via SSH ({data.unseenChangeAlerts.length})
              </h2>
            </div>
            <span className="text-xs text-amber-200/70">
              Alterações identificadas em checagens automáticas/manuais
            </span>
          </div>

          <div className="space-y-2">
            {data.unseenChangeAlerts.map((alert) => (
              <div
                key={alert.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-slate-950/70 px-4 py-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      to={`/companies/${alert.companyId}`}
                      className="text-sm font-semibold text-white hover:text-cyan-300"
                    >
                      {alert.deviceName}
                    </Link>
                    <span className="text-xs text-slate-400">
                      {alert.companyName} •{' '}
                      <span className="font-mono text-slate-300">{alert.deviceIp}</span>
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {alert.changes.map((c, idx) => (
                      <span
                        key={`${alert.id}-${c.field}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md bg-white/[0.04] border border-white/[0.07] px-2 py-0.5 text-[11px]"
                      >
                        <span className="text-slate-400">{c.label}:</span>
                        <span className="font-mono text-rose-300 line-through">{c.before}</span>
                        <span className="text-slate-500">→</span>
                        <span className="font-mono text-emerald-300 font-semibold">{c.after}</span>
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() =>
                      setHistoryTarget({
                        id: alert.deviceId,
                        name: alert.deviceName,
                        ipAddress: alert.deviceIp,
                        brand: alert.snapshot?.brand || '',
                        model: alert.snapshot?.model || '',
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
                  >
                    <History className="h-3.5 w-3.5" />
                    Histórico
                  </button>
                  <button
                    onClick={() => handleAckAlert(alert)}
                    title="Marcar como ciente"
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                    Ciente
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Offline Devices Alert Banner */}
      {data.offlineDevices && data.offlineDevices.length > 0 && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-950/20 p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2 text-rose-300">
              <WifiOff className="h-5 w-5" />
              <h2 className="text-base font-semibold">
                Equipamentos Offline ({data.offlineDevices.length})
              </h2>
            </div>
            <span className="text-xs text-rose-300/70">Sem resposta ao ping ICMP</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {data.offlineDevices.map((d) => (
              <Link
                key={d.id}
                to={`/companies/${d.companyId}`}
                className="flex items-center justify-between rounded-xl border border-rose-500/20 bg-slate-950/60 px-3.5 py-2.5 hover:border-rose-500/50 transition-colors"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white truncate">{d.name}</p>
                  <p className="text-xs text-slate-400 truncate">
                    {d.companyName} •{' '}
                    <span className="font-mono text-rose-300">
                      {d.hasGreVpn ? 'GRE ' : ''}
                      {d.targetIp}
                    </span>
                  </p>
                </div>
                <span className="ml-2 h-2.5 w-2.5 rounded-full bg-rose-500 shrink-0" />
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Pure-FTPd Status Strip */}
      <div className="glass-panel flex flex-wrap items-center justify-between gap-4 rounded-2xl px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400 border border-cyan-500/30">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-white">
              Integração Pure-FTPd:{' '}
              <span
                className={
                  data.pureFtp.mode === 'mysql' ? 'text-emerald-400' : 'text-amber-400'
                }
              >
                {data.pureFtp.mode === 'mysql'
                  ? 'Conectado ao MySQL (Produção)'
                  : 'Modo Local (Desenvolvimento)'}
              </span>
            </p>
            <p className="text-xs text-slate-400">
              Host FTP: <span className="font-mono text-slate-300">{data.pureFtp.serverHost}:{data.pureFtp.serverPort}</span> • Pasta monitorada: <span className="font-mono text-slate-300">{data.pureFtp.backupStoragePath}</span>
            </p>
          </div>
        </div>
        <Link
          to="/pureftp"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-400 hover:text-indigo-300"
        >
          Gerenciar Pure-FTPd <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Backup Alerts */}
        <div className="lg:col-span-7 glass-panel rounded-2xl p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">
              Alertas de Backup Pendente
            </h2>
            <span className="text-xs text-slate-400">{data.alerts.length} pendente(s)</span>
          </div>

          {data.alerts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-400">
              Todos os dispositivos estão com backup em dia ou ainda não há dispositivos cadastrados.
            </div>
          ) : (
            <div className="divide-y divide-slate-800">
              {data.alerts.map((a) => (
                <Link
                  key={a.id}
                  to={`/companies/${a.companyId}`}
                  className="flex items-center justify-between py-3 hover:bg-slate-800/40 px-2 rounded-lg transition-colors"
                >
                  <div>
                    <p className="text-sm font-medium text-white">
                      {a.name}{' '}
                      <span className="font-mono text-xs text-slate-400">
                        ({a.ipAddress})
                      </span>
                    </p>
                    <p className="text-xs text-slate-400">
                      {a.companyName} • {a.brand} {a.model}
                    </p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                      a.status === 'never'
                        ? 'bg-slate-800 text-slate-300 border border-slate-700'
                        : a.status === 'critical'
                          ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                          : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {a.status === 'never'
                      ? 'Sem backup'
                      : a.status === 'critical'
                        ? 'Atrasado (>7d)'
                        : 'Atenção (>2d)'}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Companies Quick List */}
        <div className="lg:col-span-5 glass-panel rounded-2xl p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">Empresas</h2>
            <Link
              to="/companies"
              className="text-xs font-medium text-indigo-400 hover:text-indigo-300"
            >
              Ver todas
            </Link>
          </div>

          {data.recentCompanies.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-10 text-center text-sm text-slate-400">
              Nenhuma empresa cadastrada ainda.{' '}
              <Link to="/companies" className="text-indigo-400 underline">
                Cadastrar primeira empresa
              </Link>
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.recentCompanies.map((c) => (
                <Link
                  key={c.id}
                  to={`/companies/${c.id}`}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 hover:border-indigo-500/40 transition-colors"
                >
                  <div>
                    <p className="text-sm font-semibold text-white">{c.name}</p>
                    <p className="text-xs text-slate-400">
                      FTP: <span className="font-mono">{c.ftpUsername || 'Não definido'}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-300">
                    <Network className="h-3.5 w-3.5 text-indigo-400" />
                    {c.deviceCount} disp.
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>

      <DeviceHistoryModal
        open={Boolean(historyTarget)}
        device={historyTarget}
        onClose={() => setHistoryTarget(null)}
        onUpdated={loadDashboard}
      />
    </div>
  );
};
