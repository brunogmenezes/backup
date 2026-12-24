import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Terminal,
  FileCode2,
  Edit2,
  Trash2,
  Eye,
  EyeOff,
  Copy,
  Check,
  HardDrive,
  Download,
  Network,
  Router,
  FileArchive,
  Activity,
  History,
  AlertTriangle,
  MessageSquare,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../api/client';
import {
  BackupFileInfo,
  BriefFirmwareAdvisory,
  Company,
  Device,
} from '../types';
import { DeviceModal } from '../components/DeviceModal';
import { MikrotikPreConfigModal } from '../components/MikrotikPreConfigModal';
import { DeviceHistoryModal } from '../components/DeviceHistoryModal';
import { RouterOsAdvisoryModal } from '../components/RouterOsAdvisoryModal';
import { DeviceTerminalModal } from '../components/DeviceTerminalModal';
import { useConfirm } from '../context/ConfirmContext';

interface CompanyDetailResponse {
  company: Company;
  nextGreInterfaceName?: string;
  firmwareAdvisories?: Record<number, BriefFirmwareAdvisory>;
  devices: Device[];
  backupFiles: BackupFileInfo[];
  ftpServer: { host: string; port: number };
}

function formatDateCompact(iso: string | null): string {
  if (!iso) return 'Sem backup';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getBackupFreshnessStyle(iso: string | null) {
  if (!iso) {
    return {
      text: 'text-slate-500',
      dot: 'bg-slate-600',
      border: 'border-white/[0.06] bg-white/[0.02]',
    };
  }
  const ageDays = (Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000);
  if (ageDays <= 2) {
    return {
      text: 'text-emerald-300 hover:text-emerald-200',
      dot: 'bg-emerald-400',
      border: 'border-emerald-500/25 bg-emerald-500/[0.07] hover:bg-emerald-500/15 hover:border-emerald-400/40',
    };
  }
  if (ageDays <= 7) {
    return {
      text: 'text-amber-300 hover:text-amber-200',
      dot: 'bg-amber-400',
      border: 'border-amber-500/25 bg-amber-500/[0.07] hover:bg-amber-500/15 hover:border-amber-400/40',
    };
  }
  return {
    text: 'text-rose-300 hover:text-rose-200',
    dot: 'bg-rose-400',
    border: 'border-rose-500/25 bg-rose-500/[0.07] hover:bg-rose-500/15 hover:border-rose-400/40',
  };
}

export const CompanyDetailPage: React.FC = () => {
  const { id } = useParams();
  const confirm = useConfirm();
  const [data, setData] = useState<CompanyDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'devices' | 'backups'>('devices');
  const [revealedIds, setRevealedIds] = useState<Record<number, boolean>>({});
  const [showCompanyFtpPass, setShowCompanyFtpPass] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [scanning, setScanning] = useState(false);
  const [pingingAll, setPingingAll] = useState(false);
  const [auditingAll, setAuditingAll] = useState(false);
  const [pingingDeviceId, setPingingDeviceId] = useState<number | null>(null);
  const [downloadingDeviceId, setDownloadingDeviceId] = useState<number | null>(null);
  const [forcingBackupDeviceId, setForcingBackupDeviceId] = useState<number | null>(null);
  const [forceBackupLog, setForceBackupLog] = useState<{
    deviceName: string;
    success: boolean;
    backupDetected: boolean;
    message: string;
    output: string;
  } | null>(null);
  const [toast, setToast] = useState('');

  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [preConfigDevice, setPreConfigDevice] = useState<Device | null>(null);
  const [terminalDevice, setTerminalDevice] = useState<Device | null>(null);
  const [historyDevice, setHistoryDevice] = useState<Device | null>(null);
  const [advisoryDeviceId, setAdvisoryDeviceId] = useState<number | null>(null);

  const loadDetail = async () => {
    try {
      const res = await apiFetch<CompanyDetailResponse>(`/companies/${id}`);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDetail();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const handleCopy = async (key: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const handleScanBackups = async () => {
    setScanning(true);
    try {
      await apiFetch(`/companies/${id}/scan-backups`, { method: 'POST' });
      await loadDetail();
    } finally {
      setScanning(false);
    }
  };

  const handlePingAllCompany = async () => {
    setPingingAll(true);
    try {
      await apiFetch(`/companies/${id}/ping-devices`, { method: 'POST' });
      await loadDetail();
    } finally {
      setPingingAll(false);
    }
  };

  const handleAuditAllCompany = async () => {
    setAuditingAll(true);
    try {
      const res = await apiFetch<{
        checked: number;
        ok: number;
        changed: number;
        errors: number;
      }>(`/companies/${id}/ssh-audit`, { method: 'POST' });
      showToast(
        `Checagem SSH concluída: ${res.checked} dispositivo(s), ${res.changed} mudança(s), ${res.errors} erro(s).`
      );
      await loadDetail();
    } finally {
      setAuditingAll(false);
    }
  };

  const handlePingDevice = async (deviceId: number) => {
    setPingingDeviceId(deviceId);
    try {
      await apiFetch(`/devices/${deviceId}/ping`, { method: 'POST' });
      await loadDetail();
    } finally {
      setPingingDeviceId(null);
    }
  };

  const handleDownloadLatestBackup = async (device: Device) => {
    setDownloadingDeviceId(device.id);
    try {
      const safeName = device.name.replace(/[^a-zA-Z0-9_-]/g, '-');
      await apiDownloadFile(
        `/devices/${device.id}/backups/latest-download`,
        `${safeName}_backup.zip`
      );
    } catch (err) {
      showToast((err as Error).message || 'Nenhum arquivo de backup disponível para download.');
    } finally {
      setDownloadingDeviceId(null);
    }
  };

  const handleForceBackup = async (device: Device) => {
    const proto = device.accessProtocol === 'telnet' ? 'Telnet' : 'SSH';
    const vendorLower = (device.brand || '').toLowerCase();
    const actionDesc =
      vendorLower.includes('vsol') || vendorLower.includes('v-sol')
        ? `Será coletado o "show running-config" via ${proto} na OLT VSOL e salvo automaticamente como arquivo .conf no Pure-FTPd.`
        : vendorLower.includes('huawei')
          ? 'Será executado o comando "save" via SSH no Huawei VRP para disparar o envio automático para o Pure-FTPd.'
          : vendorLower.includes('zte')
            ? `Será executado "write" e upload FTP do arquivo startrun.dat via ${proto} na OLT ZTE.`
            : 'Será executado o script "/system script run netsolutions-backup" via SSH no MikroTik.';

    const ok = await confirm({
      title: 'Forçar envio de backup agora',
      description: actionDesc,
      targetLabel: `${device.name} · ${device.ipAddress}:${device.sshPort} (${proto})`,
      targetSublabel: [device.brand, device.model].filter(Boolean).join(' • ') || undefined,
      note: 'Após o envio, o sistema varre automaticamente o Pure-FTPd para atualizar a data e liberar o download .zip.',
      confirmLabel: 'Forçar Backup',
      cancelLabel: 'Cancelar',
      variant: 'primary',
      icon: 'send',
    });
    if (!ok) return;

    setForcingBackupDeviceId(device.id);
    setForceBackupLog(null);
    try {
      const res = await apiFetch<{
        success: boolean;
        message: string;
        output: string;
        backupDetected: boolean;
      }>(`/devices/${device.id}/force-backup`, { method: 'POST' });
      showToast(res.message);
      setForceBackupLog({
        deviceName: device.name,
        success: res.success,
        backupDetected: res.backupDetected,
        message: res.message,
        output: res.output || '',
      });
      await loadDetail();
    } catch (err) {
      const msg = (err as Error).message;
      showToast(`Erro ao forçar backup: ${msg}`);
      setForceBackupLog({
        deviceName: device.name,
        success: false,
        backupDetected: false,
        message: msg,
        output: '',
      });
    } finally {
      setForcingBackupDeviceId(null);
    }
  };

  const handleDeleteDevice = async (device: Device) => {
    const confirmed = await confirm({
      title: 'Remover dispositivo',
      description:
        'O equipamento e seu histórico de checagens SSH serão removidos do cadastro desta empresa.',
      targetLabel: `${device.name} · ${device.ipAddress}`,
      targetSublabel: [device.brand, device.model].filter(Boolean).join(' • ') || undefined,
      note: 'Os arquivos de backup já salvos no servidor Pure-FTPd não serão excluídos.',
      confirmLabel: 'Remover Dispositivo',
      cancelLabel: 'Cancelar',
      variant: 'danger',
      icon: 'trash',
    });
    if (!confirmed) return;
    await apiFetch(`/devices/${device.id}`, { method: 'DELETE' });
    loadDetail();
  };

  if (loading) {
    return (
      <div className="py-20 text-center text-sm text-slate-400">
        Carregando infraestrutura da empresa...
      </div>
    );
  }

  if (!data) {
    return (
      <div className="py-16 text-center">
        <p className="text-slate-300">Empresa não encontrada.</p>
        <Link to="/companies" className="mt-3 inline-block text-cyan-400 underline">
          Voltar para Empresas
        </Link>
      </div>
    );
  }

  const { company, devices, backupFiles, ftpServer } = data;
  const devicesWithChanges = devices.filter((d) => d.hasUnseenChanges);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            to="/companies"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-cyan-300 transition-colors"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Empresas
          </Link>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-white">{company.name}</h1>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium border ${
                company.ftpSynced
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  : 'bg-amber-500/10 text-amber-300 border-amber-500/25'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  company.ftpSynced ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              {company.ftpSynced ? 'Pure-FTPd Sincronizado' : 'Conta Local'}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {company.document ? `${company.document} • ` : ''}
            {company.contactName || 'Sem contato definido'}
            {company.contactPhone ? ` • ${company.contactPhone}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleAuditAllCompany}
            disabled={auditingAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/25 bg-amber-500/[0.08] px-3.5 py-2 text-xs font-medium text-amber-300 hover:bg-amber-500/15 disabled:opacity-50 transition-all cursor-pointer"
          >
            <History className={`h-3.5 w-3.5 ${auditingAll ? 'animate-spin' : ''}`} />
            {auditingAll ? 'Checando SSH...' : 'Checar SSH'}
          </button>
          <button
            onClick={handlePingAllCompany}
            disabled={pingingAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.08] px-3.5 py-2 text-xs font-medium text-emerald-300 hover:bg-emerald-500/15 disabled:opacity-50 transition-all cursor-pointer"
          >
            <Activity className={`h-3.5 w-3.5 ${pingingAll ? 'animate-pulse' : ''}`} />
            {pingingAll ? 'Pingando...' : 'Testar Ping'}
          </button>
          <button
            onClick={handleScanBackups}
            disabled={scanning}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.07] transition-all cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
            Atualizar Backups
          </button>
          <button
            onClick={() => {
              setEditingDevice(null);
              setDeviceModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(34,211,238,0.2)] hover:brightness-110 transition-all cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Novo Dispositivo
          </button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          {toast}
        </div>
      )}

      {forceBackupLog && (
        <div
          className={`rounded-2xl border p-4 space-y-2.5 text-xs ${
            forceBackupLog.backupDetected
              ? 'border-emerald-500/35 bg-emerald-500/[0.07]'
              : forceBackupLog.success
                ? 'border-amber-500/35 bg-amber-500/[0.07]'
                : 'border-rose-500/35 bg-rose-500/[0.07]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-semibold text-white">
                Forçar Backup — {forceBackupLog.deviceName}
              </p>
              <p className="mt-0.5 text-slate-300">{forceBackupLog.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setForceBackupLog(null)}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Fechar
            </button>
          </div>
          {forceBackupLog.output && (
            <details open={!forceBackupLog.backupDetected}>
              <summary className="cursor-pointer font-medium text-indigo-400 hover:underline">
                Ver saída do terminal
              </summary>
              <pre className="mt-2 max-h-56 overflow-auto rounded-xl border border-slate-800 p-3 font-mono text-[11px] whitespace-pre-wrap">
                {forceBackupLog.output}
              </pre>
            </details>
          )}
        </div>
      )}

      {/* Unseen SSH Changes Alert Banner */}
      {devicesWithChanges.length > 0 && (
        <div className="rounded-2xl border border-amber-400/35 bg-amber-500/[0.08] px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0" />
            <div>
              <p className="text-xs font-semibold text-amber-200">
                Mudanças detectadas via checagem SSH em {devicesWithChanges.length} dispositivo(s)
              </p>
              <p className="text-[11px] text-amber-300/80">
                Clique no ícone de histórico do equipamento para revisar o antes e depois das alterações.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {devicesWithChanges.map((d) => (
              <button
                key={d.id}
                onClick={() => setHistoryDevice(d)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 cursor-pointer"
              >
                <History className="h-3.5 w-3.5" />
                {d.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Compact Pure-FTPd Bar */}
      <div className="glass-panel rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/10 border border-cyan-400/25 text-cyan-300">
            <HardDrive className="h-4 w-4" />
          </div>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                Servidor FTP
              </span>
              <span className="font-mono text-slate-200">
                {ftpServer.host}:{ftpServer.port}
              </span>
            </div>
            <div className="h-6 w-px bg-white/[0.07] hidden sm:block" />
            <div>
              <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                Usuário
              </span>
              <span className="font-mono text-cyan-300">
                {company.ftpUsername || 'Não configurado'}
              </span>
            </div>
            {company.ftpPassword && (
              <>
                <div className="h-6 w-px bg-white/[0.07] hidden sm:block" />
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                    Senha FTP
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-slate-200">
                    {showCompanyFtpPass ? company.ftpPassword : '••••••••••••'}
                    <button
                      onClick={() => setShowCompanyFtpPass((v) => !v)}
                      className="text-slate-500 hover:text-white cursor-pointer"
                    >
                      {showCompanyFtpPass ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => handleCopy('ftpPass', company.ftpPassword)}
                      className="text-slate-500 hover:text-cyan-300 cursor-pointer"
                    >
                      {copiedKey === 'ftpPass' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </span>
                </div>
              </>
            )}
            {company.alertWhatsappId && (
              <>
                <div className="h-6 w-px bg-white/[0.07] hidden sm:block" />
                <div>
                  <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                    Alertas WhatsApp (ID)
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-emerald-300">
                    <MessageSquare className="h-3 w-3" />
                    {company.alertWhatsappId}
                  </span>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b border-white/[0.07]">
        <button
          onClick={() => setActiveTab('devices')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold tracking-wide transition-colors cursor-pointer ${
            activeTab === 'devices'
              ? 'border-cyan-400 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Router className="h-3.5 w-3.5" />
          Dispositivos
          <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-mono text-slate-300">
            {devices.length}
          </span>
        </button>
        <button
          onClick={() => setActiveTab('backups')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-xs font-semibold tracking-wide transition-colors cursor-pointer ${
            activeTab === 'backups'
              ? 'border-cyan-400 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileArchive className="h-3.5 w-3.5" />
          Arquivos de Backup
          <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-mono text-slate-300">
            {backupFiles.length}
          </span>
        </button>
      </div>

      {/* Devices Table */}
      {activeTab === 'devices' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {devices.length === 0 ? (
            <div className="py-16 text-center">
              <Router className="mx-auto mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm font-medium text-slate-300">
                Nenhum dispositivo cadastrado nesta empresa
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Cadastre MikroTiks, switches ou roteadores para gerenciar acessos, GRE, SNMP e backups.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead className="border-b border-white/[0.06] bg-white/[0.015] text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                  <tr>
                    <th className="w-12 px-3 py-3.5 text-center">Up</th>
                    <th className="px-4 py-3.5">Dispositivo</th>
                    <th className="px-4 py-3.5">Endereço IP</th>
                    <th className="px-4 py-3.5">Credenciais</th>
                    <th className="px-4 py-3.5">Túnel GRE</th>
                    <th className="px-4 py-3.5">SNMP</th>
                    <th className="px-4 py-3.5">Último Backup</th>
                    <th className="px-4 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {devices.map((d) => {
                    const isRevealed = Boolean(revealedIds[d.id]);
                    const bkpStyle = getBackupFreshnessStyle(d.lastBackupAt);
                    const isPinging = pingingDeviceId === d.id;
                    const isDownloading = downloadingDeviceId === d.id;
                    const isForcingBackup = forcingBackupDeviceId === d.id;
                    const statusTooltip = isPinging
                      ? 'Testando ping...'
                      : d.isOnline === true
                        ? `ONLINE${d.lastPingMs !== null ? ` (${d.lastPingMs} ms)` : ''} • Alvo: ${d.hasGreVpn && d.greTunnelIp ? 'GRE ' : ''}${d.lastPingTarget || d.ipAddress} • Clique para pingar`
                        : d.isOnline === false
                          ? `OFFLINE • Alvo: ${d.hasGreVpn && d.greTunnelIp ? 'GRE ' : ''}${d.lastPingTarget || d.ipAddress} • Clique para testar`
                          : 'Aguardando primeiro ping • Clique para testar agora';

                    return (
                      <tr
                        key={d.id}
                        className="group hover:bg-white/[0.025] transition-colors"
                      >
                        {/* Clean minimalist status dot */}
                        <td className="px-3 py-3.5 text-center">
                          <button
                            onClick={() => handlePingDevice(d.id)}
                            disabled={isPinging}
                            title={statusTooltip}
                            aria-label={statusTooltip}
                            className="relative inline-flex h-7 w-7 items-center justify-center rounded-full hover:bg-slate-800/40 transition-colors cursor-pointer"
                          >
                            <span
                              className={`h-2.5 w-2.5 rounded-full transition-colors ${
                                isPinging
                                  ? 'bg-sky-400 animate-pulse'
                                  : d.isOnline === true
                                    ? 'bg-emerald-500'
                                    : d.isOnline === false
                                      ? 'bg-rose-500'
                                      : 'bg-slate-400'
                              }`}
                            />
                          </button>
                        </td>

                        {/* Device name + brand/model + version + RouterOS CVE/outdated indicator */}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5 whitespace-nowrap">
                            <span className="font-semibold text-white text-[13px]">
                              {d.name}
                            </span>
                            {(d.firmwareVersion || d.brand === 'MikroTik') && (
                              <span className="rounded-md bg-indigo-500/10 border border-indigo-400/20 px-1.5 py-0.5 text-[10px] font-mono text-indigo-300">
                                {d.firmwareVersion
                                  ? d.firmwareVersion.split(' ')[0]
                                  : `ROS ${d.routerOsVersion}`}
                              </span>
                            )}
                            {(() => {
                              const adv = data.firmwareAdvisories?.[d.id];
                              if (!adv || adv.status === 'unknown') return null;
                              if (adv.status === 'vulnerable') {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setAdvisoryDeviceId(d.id)}
                                    title={`Versão vulnerável (${adv.versionsBehind} release(s) atrás de ${adv.latestBranchVersion}) • ${adv.cveCount} CVE(s), ${adv.securityFixCount} correção(ões) de segurança — Clique para ver falhas`}
                                    className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-400 hover:bg-rose-500/20 transition-colors cursor-pointer"
                                  >
                                    <ShieldAlert className="h-2.5 w-2.5" />
                                    {adv.cveCount > 0
                                      ? `${adv.cveCount} CVE${adv.cveCount > 1 ? 's' : ''}`
                                      : 'Segurança'}
                                  </button>
                                );
                              }
                              if (adv.status === 'outdated') {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => setAdvisoryDeviceId(d.id)}
                                    title={`Desatualizado: última Stable é ${adv.latestBranchVersion} (${adv.versionsBehind} release(s) atrás) — Clique para ver falhas corrigidas`}
                                    className="inline-flex items-center gap-1 rounded-md border border-amber-500/35 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400 hover:bg-amber-500/20 transition-colors cursor-pointer"
                                  >
                                    <AlertTriangle className="h-2.5 w-2.5" />
                                    Desat.
                                  </button>
                                );
                              }
                              return null;
                            })()}
                          </div>
                          <p className="mt-0.5 text-[11px] text-slate-400 whitespace-nowrap">
                            {d.brand}
                            {d.model ? ` • ${d.model}` : ''}
                          </p>
                        </td>

                        {/* IP & Ports */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-mono text-xs text-slate-200">
                            {d.ipAddress}
                            <button
                              onClick={() => handleCopy(`ip-${d.id}`, d.ipAddress)}
                              title="Copiar IP"
                              className="text-slate-600 hover:text-cyan-300 transition-colors cursor-pointer"
                            >
                              {copiedKey === `ip-${d.id}` ? (
                                <Check className="h-3 w-3 text-emerald-400" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                            </button>
                          </div>
                          <p className="mt-0.5 text-[10px] text-slate-500 font-mono">
                            {d.brand === 'MikroTik' ? `WB:${d.winboxPort} • ` : ''}
                            {d.accessProtocol === 'telnet' ? 'Telnet' : 'SSH'}:{d.sshPort}
                          </p>
                        </td>

                        {/* Credentials */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <div className="font-mono text-[11px] space-y-0.5">
                            <div className="text-slate-300">
                              <span className="text-slate-500">usr </span>
                              {d.username}
                            </div>
                            <div className="flex items-center gap-1.5 text-slate-300">
                              <span className="text-slate-500">pwd </span>
                              <span>{isRevealed ? d.password : '••••••••'}</span>
                              <button
                                onClick={() =>
                                  setRevealedIds((prev) => ({
                                    ...prev,
                                    [d.id]: !prev[d.id],
                                  }))
                                }
                                title="Mostrar/Ocultar senha"
                                className="text-slate-500 hover:text-white cursor-pointer"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3 w-3" />
                                ) : (
                                  <Eye className="h-3 w-3" />
                                )}
                              </button>
                              <button
                                onClick={() => handleCopy(`pwd-${d.id}`, d.password)}
                                title="Copiar senha"
                                className="text-slate-500 hover:text-cyan-300 cursor-pointer"
                              >
                                {copiedKey === `pwd-${d.id}` ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                          </div>
                        </td>

                        {/* GRE VPN */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {d.hasGreVpn ? (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-md bg-cyan-500/10 border border-cyan-400/25 px-2 py-0.5 text-[11px] font-medium text-cyan-300">
                                <Network className="h-3 w-3" />
                                {d.greInterfaceName || 'GRE'}
                              </span>
                              {d.greTunnelIp && (
                                <p className="mt-0.5 font-mono text-[10px] text-slate-400">
                                  {d.greTunnelIp}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-xs text-slate-600">—</span>
                          )}
                        </td>

                        {/* SNMP */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {d.snmpCommunity ? (
                            <div className="flex items-center gap-1.5 font-mono text-xs text-slate-300">
                              {d.snmpCommunity}
                              <button
                                onClick={() => handleCopy(`snmp-${d.id}`, d.snmpCommunity)}
                                title="Copiar SNMP"
                                className="text-slate-600 hover:text-cyan-300 cursor-pointer"
                              >
                                {copiedKey === `snmp-${d.id}` ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-600">—</span>
                          )}
                        </td>

                        {/* Last Backup as clickable ZIP download link */}
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {d.lastBackupAt ? (
                            <button
                              type="button"
                              onClick={() => handleDownloadLatestBackup(d)}
                              disabled={isDownloading}
                              title={`Baixar último backup em .zip (${d.lastBackupFile || 'último ciclo'})`}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-mono font-medium transition-all cursor-pointer ${bkpStyle.border} ${bkpStyle.text}`}
                            >
                              {isDownloading ? (
                                <RefreshCw className="h-3 w-3 animate-spin" />
                              ) : (
                                <Download className="h-3 w-3" />
                              )}
                              <span>{formatDateCompact(d.lastBackupAt)}</span>
                              <span className="text-[9px] uppercase opacity-70">.zip</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleForceBackup(d)}
                              disabled={isForcingBackup}
                              title={`Sem backup ainda — clique para forçar envio via ${
                                d.accessProtocol === 'telnet' ? 'Telnet' : 'SSH'
                              } (${d.brand})`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-400 hover:bg-amber-500/20 disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              {isForcingBackup ? (
                                <RefreshCw className="h-3 w-3 animate-spin" />
                              ) : (
                                <UploadCloud className="h-3 w-3" />
                              )}
                              <span>{isForcingBackup ? 'Enviando...' : 'Forçar Backup'}</span>
                            </button>
                          )}
                        </td>

                        {/* Discreet Icon Actions */}
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              onClick={() => setHistoryDevice(d)}
                              title={
                                d.hasUnseenChanges
                                  ? 'Alerta: mudanças detectadas via SSH! Clique para abrir o histórico'
                                  : 'Histórico de checagens e mudanças SSH'
                              }
                              className={`relative rounded-lg p-1.5 transition-colors cursor-pointer ${
                                d.hasUnseenChanges
                                  ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
                                  : 'text-slate-400 hover:bg-white/[0.08] hover:text-amber-300'
                              }`}
                            >
                              <History className="h-4 w-4" />
                              {d.hasUnseenChanges && (
                                <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.95)]" />
                              )}
                            </button>
                            <button
                              onClick={() => setTerminalDevice(d)}
                              title={`Abrir Terminal ${
                                d.accessProtocol === 'telnet' ? 'Telnet' : 'SSH'
                              } (${d.ipAddress}:${d.sshPort})`}
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-emerald-500/15 hover:text-emerald-400 transition-colors cursor-pointer"
                            >
                              <Terminal className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => setPreConfigDevice(d)}
                              title="Pré-Config (MikroTik / Huawei / ZTE / GRE VPS)"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-500/15 hover:text-indigo-400 transition-colors cursor-pointer"
                            >
                              <FileCode2 className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => {
                                setEditingDevice(d);
                                setDeviceModalOpen(true);
                              }}
                              title="Editar dispositivo"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteDevice(d)}
                              title="Excluir dispositivo"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Backup Files Tab */}
      {activeTab === 'backups' && (
        <div className="glass-panel rounded-2xl overflow-hidden">
          {backupFiles.length === 0 ? (
            <div className="py-16 text-center">
              <FileArchive className="mx-auto mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm font-medium text-slate-300">
                Nenhum arquivo de backup encontrado na pasta FTP desta empresa
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                Assim que os equipamentos enviarem arquivos <span className="font-mono">.backup</span>, <span className="font-mono">.rsc</span> ou <span className="font-mono">.zip</span> via Pure-FTPd, eles aparecerão aqui.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/[0.06] bg-white/[0.015] text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Arquivo</th>
                    <th className="px-4 py-3">Tamanho</th>
                    <th className="px-4 py-3">Modificado em</th>
                    <th className="px-4 py-3 text-right">Download</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {backupFiles.map((file) => (
                    <tr key={file.relativePath} className="hover:bg-white/[0.025]">
                      <td className="px-4 py-3 font-mono text-xs text-slate-200">
                        {file.relativePath}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-400">
                        {formatBytes(file.size)}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono text-slate-300">
                        {formatDateCompact(file.modifiedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() =>
                            apiDownloadFile(
                              `/companies/${company.id}/backups/download?file=${encodeURIComponent(file.relativePath)}`,
                              file.fileName
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-cyan-500/15 hover:text-cyan-200 hover:border-cyan-400/30 transition-all cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Baixar
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <DeviceModal
        open={deviceModalOpen}
        companyId={company.id}
        device={editingDevice}
        defaultGreInterfaceName={data.nextGreInterfaceName || ''}
        onClose={() => setDeviceModalOpen(false)}
        onSaved={loadDetail}
      />

      <MikrotikPreConfigModal
        open={Boolean(preConfigDevice)}
        device={preConfigDevice}
        company={company}
        ftpServer={ftpServer}
        onClose={() => setPreConfigDevice(null)}
      />

      <DeviceHistoryModal
        open={Boolean(historyDevice)}
        device={historyDevice}
        onClose={() => setHistoryDevice(null)}
        onUpdated={loadDetail}
      />

      <RouterOsAdvisoryModal
        deviceId={advisoryDeviceId}
        onClose={() => setAdvisoryDeviceId(null)}
      />

      <DeviceTerminalModal
        device={terminalDevice}
        companyName={company.name}
        onClose={() => setTerminalDevice(null)}
      />
    </div>
  );
};
