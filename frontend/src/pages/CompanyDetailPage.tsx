import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Plus,
  RefreshCw,
  Terminal,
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
} from 'lucide-react';
import { apiDownloadFile, apiFetch } from '../api/client';
import { BackupFileInfo, Company, Device } from '../types';
import { DeviceModal } from '../components/DeviceModal';
import { MikrotikPreConfigModal } from '../components/MikrotikPreConfigModal';

interface CompanyDetailResponse {
  company: Company;
  devices: Device[];
  backupFiles: BackupFileInfo[];
  ftpServer: { host: string; port: number };
}

function formatDatePtBr(iso: string | null): string {
  if (!iso) return 'Nunca';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getBackupStatusBadge(iso: string | null) {
  if (!iso) {
    return {
      label: 'Sem backup',
      cls: 'bg-slate-800 text-slate-400 border-slate-700',
    };
  }
  const ageDays = (Date.now() - new Date(iso).getTime()) / (24 * 60 * 60 * 1000);
  if (ageDays <= 2) {
    return {
      label: formatDatePtBr(iso),
      cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    };
  }
  if (ageDays <= 7) {
    return {
      label: formatDatePtBr(iso),
      cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    };
  }
  return {
    label: formatDatePtBr(iso),
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };
}

export const CompanyDetailPage: React.FC = () => {
  const { id } = useParams();
  const [data, setData] = useState<CompanyDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'devices' | 'backups'>('devices');
  const [revealedIds, setRevealedIds] = useState<Record<number, boolean>>({});
  const [showCompanyFtpPass, setShowCompanyFtpPass] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');
  const [scanning, setScanning] = useState(false);
  const [pingingAll, setPingingAll] = useState(false);
  const [pingingDeviceId, setPingingDeviceId] = useState<number | null>(null);

  const [deviceModalOpen, setDeviceModalOpen] = useState(false);
  const [editingDevice, setEditingDevice] = useState<Device | null>(null);
  const [preConfigDevice, setPreConfigDevice] = useState<Device | null>(null);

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

  const handlePingDevice = async (deviceId: number) => {
    setPingingDeviceId(deviceId);
    try {
      await apiFetch(`/devices/${deviceId}/ping`, { method: 'POST' });
      await loadDetail();
    } finally {
      setPingingDeviceId(null);
    }
  };

  const handleDeleteDevice = async (device: Device) => {
    if (!window.confirm(`Remover dispositivo "${device.name}" (${device.ipAddress})?`)) {
      return;
    }
    await apiFetch(`/devices/${device.id}`, { method: 'DELETE' });
    loadDetail();
  };

  if (loading) {
    return <div className="py-16 text-center text-slate-400">Carregando empresa...</div>;
  }

  if (!data) {
    return (
      <div className="py-16 text-center">
        <p className="text-slate-300">Empresa não encontrada.</p>
        <Link to="/companies" className="mt-3 inline-block text-indigo-400 underline">
          Voltar para Empresas
        </Link>
      </div>
    );
  }

  const { company, devices, backupFiles, ftpServer } = data;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            to="/companies"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Voltar para Empresas
          </Link>
          <h1 className="text-2xl font-bold text-white">{company.name}</h1>
          <p className="mt-0.5 text-sm text-slate-400">
            {company.document ? `${company.document} • ` : ''}
            {company.contactName || 'Sem contato definido'}
            {company.contactPhone ? ` (${company.contactPhone})` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handlePingAllCompany}
            disabled={pingingAll}
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
          >
            <Activity className={`h-4 w-4 ${pingingAll ? 'animate-pulse' : ''}`} />
            {pingingAll ? 'Pingando...' : 'Testar Ping'}
          </button>
          <button
            onClick={handleScanBackups}
            disabled={scanning}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-700 cursor-pointer"
          >
            <RefreshCw className={`h-4 w-4 ${scanning ? 'animate-spin' : ''}`} />
            Atualizar Backups FTP
          </button>
          <button
            onClick={() => {
              setEditingDevice(null);
              setDeviceModalOpen(true);
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Novo Dispositivo
          </button>
        </div>
      </div>

      {/* Pure-FTPd Credentials Bar */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
              <HardDrive className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Credenciais Pure-FTPd desta Empresa
              </p>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                <span className="text-slate-300">
                  Servidor:{' '}
                  <strong className="font-mono text-white">
                    {ftpServer.host}:{ftpServer.port}
                  </strong>
                </span>
                <span className="text-slate-300">
                  Usuário:{' '}
                  <strong className="font-mono text-cyan-300">
                    {company.ftpUsername || 'Não configurado'}
                  </strong>
                </span>
                {company.ftpPassword && (
                  <span className="inline-flex items-center gap-1.5 text-slate-300">
                    Senha:{' '}
                    <strong className="font-mono text-white">
                      {showCompanyFtpPass ? company.ftpPassword : '••••••••••••'}
                    </strong>
                    <button
                      onClick={() => setShowCompanyFtpPass((v) => !v)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showCompanyFtpPass ? (
                        <EyeOff className="h-3.5 w-3.5" />
                      ) : (
                        <Eye className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      onClick={() => handleCopy('ftpPass', company.ftpPassword)}
                      className="text-slate-400 hover:text-white cursor-pointer"
                    >
                      {copiedKey === 'ftpPass' ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </span>
                )}
              </div>
            </div>
          </div>

          <span
            className={`rounded-full px-3 py-1 text-[11px] font-semibold border ${
              company.ftpSynced
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
            }`}
          >
            {company.ftpSynced ? 'Sincronizado MySQL Pure-FTPd' : 'Conta Local / Pendente VPS'}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800">
        <button
          onClick={() => setActiveTab('devices')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
            activeTab === 'devices'
              ? 'border-indigo-500 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Router className="h-4 w-4" />
          Dispositivos ({devices.length})
        </button>
        <button
          onClick={() => setActiveTab('backups')}
          className={`inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
            activeTab === 'backups'
              ? 'border-indigo-500 text-white'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileArchive className="h-4 w-4" />
          Arquivos de Backup ({backupFiles.length})
        </button>
      </div>

      {/* Devices Table */}
      {activeTab === 'devices' && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden">
          {devices.length === 0 ? (
            <div className="py-16 text-center">
              <Router className="mx-auto mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm font-medium text-slate-300">
                Nenhum dispositivo cadastrado nesta empresa
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Cadastre MikroTiks, switches ou firewalls para gerenciar acessos, GRE, SNMP e backups.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 bg-slate-950/70 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-4 py-3.5">Dispositivo / Marca</th>
                    <th className="px-4 py-3.5">IP</th>
                    <th className="px-4 py-3.5">Acesso (Usuário / Senha)</th>
                    <th className="px-4 py-3.5">VPN (GRE)</th>
                    <th className="px-4 py-3.5">SNMP</th>
                    <th className="px-4 py-3.5">Último Backup</th>
                    <th className="px-4 py-3.5 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {devices.map((d) => {
                    const isRevealed = Boolean(revealedIds[d.id]);
                    const bkp = getBackupStatusBadge(d.lastBackupAt);
                    return (
                      <tr key={d.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <button
                              onClick={() => handlePingDevice(d.id)}
                              disabled={pingingDeviceId === d.id}
                              title={
                                d.lastPingAt
                                  ? `Alvo: ${d.lastPingTarget || d.ipAddress} • Último check: ${formatDatePtBr(d.lastPingAt)} (clique para pingar agora)`
                                  : 'Clique para testar ping agora'
                              }
                              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-opacity cursor-pointer ${
                                pingingDeviceId === d.id
                                  ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300'
                                  : d.isOnline === true
                                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                                    : d.isOnline === false
                                      ? 'border-rose-500/30 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                                      : 'border-slate-700 bg-slate-800 text-slate-400 hover:text-white'
                              }`}
                            >
                              <span
                                className={`h-2 w-2 rounded-full ${
                                  pingingDeviceId === d.id
                                    ? 'bg-indigo-400 animate-ping'
                                    : d.isOnline === true
                                      ? 'bg-emerald-400'
                                      : d.isOnline === false
                                        ? 'bg-rose-400'
                                        : 'bg-slate-500'
                                }`}
                              />
                              {pingingDeviceId === d.id
                                ? 'Ping...'
                                : d.isOnline === true
                                  ? d.lastPingMs !== null
                                    ? `Online • ${d.lastPingMs}ms`
                                    : 'Online'
                                  : d.isOnline === false
                                    ? 'Offline'
                                    : 'Aguardando'}
                            </button>
                          </div>
                          {d.lastPingTarget && (
                            <p className="mt-1 font-mono text-[10px] text-slate-500">
                              {d.hasGreVpn && d.greTunnelIp ? 'GRE: ' : 'IP: '}
                              {d.lastPingTarget}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-white">{d.name}</p>
                          <p className="text-xs text-slate-400">
                            {d.brand} {d.model ? `• ${d.model}` : ''}
                            {(d.firmwareVersion || d.brand === 'MikroTik') && (
                              <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-indigo-300">
                                {d.firmwareVersion || `ROS ${d.routerOsVersion}`}
                              </span>
                            )}
                          </p>
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-1.5 font-mono text-xs text-slate-200">
                            {d.ipAddress}
                            <button
                              onClick={() => handleCopy(`ip-${d.id}`, d.ipAddress)}
                              title="Copiar IP"
                              className="text-slate-500 hover:text-white cursor-pointer"
                            >
                              {copiedKey === `ip-${d.id}` ? (
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          </div>
                          {d.brand === 'MikroTik' && (
                            <p className="text-[11px] text-slate-500 font-mono">
                              Winbox: {d.winboxPort} • SSH: {d.sshPort}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <div className="space-y-1 font-mono text-xs">
                            <div className="text-slate-300">
                              <span className="text-slate-500">usr:</span> {d.username}
                            </div>
                            <div className="flex items-center gap-1.5 text-slate-200">
                              <span className="text-slate-500">pwd:</span>
                              <span>{isRevealed ? d.password : '••••••••'}</span>
                              <button
                                onClick={() =>
                                  setRevealedIds((prev) => ({
                                    ...prev,
                                    [d.id]: !prev[d.id],
                                  }))
                                }
                                title="Mostrar/Ocultar senha"
                                className="text-slate-400 hover:text-white cursor-pointer"
                              >
                                {isRevealed ? (
                                  <EyeOff className="h-3.5 w-3.5" />
                                ) : (
                                  <Eye className="h-3.5 w-3.5" />
                                )}
                              </button>
                              <button
                                onClick={() => handleCopy(`pwd-${d.id}`, d.password)}
                                title="Copiar senha"
                                className="text-slate-400 hover:text-white cursor-pointer"
                              >
                                {copiedKey === `pwd-${d.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          {d.hasGreVpn ? (
                            <div>
                              <span className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 px-2.5 py-0.5 text-xs font-semibold text-cyan-300">
                                <Network className="h-3 w-3" />
                                Sim (GRE)
                              </span>
                              {d.greTunnelIp && (
                                <p className="mt-1 font-mono text-[11px] text-slate-400">
                                  {d.greTunnelIp}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="inline-flex rounded-full bg-slate-800 px-2.5 py-0.5 text-xs text-slate-400">
                              Não
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          {d.snmpCommunity ? (
                            <div className="flex items-center gap-1.5 font-mono text-xs text-slate-200">
                              {d.snmpCommunity}
                              <button
                                onClick={() => handleCopy(`snmp-${d.id}`, d.snmpCommunity)}
                                className="text-slate-500 hover:text-white cursor-pointer"
                              >
                                {copiedKey === `snmp-${d.id}` ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                            </div>
                          ) : (
                            <span className="text-xs text-slate-500">—</span>
                          )}
                        </td>

                        <td className="px-4 py-3.5">
                          <span
                            className={`inline-flex rounded-full border px-2.5 py-1 text-[11px] font-medium ${bkp.cls}`}
                          >
                            {bkp.label}
                          </span>
                          {d.lastBackupFile && (
                            <p
                              className="mt-1 max-w-[160px] truncate font-mono text-[10px] text-slate-500"
                              title={d.lastBackupFile}
                            >
                              {d.lastBackupFile}
                            </p>
                          )}
                        </td>

                        <td className="px-4 py-3.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => setPreConfigDevice(d)}
                              title="Gerar Pré-Config MikroTik (.rsc)"
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                            >
                              <Terminal className="h-3.5 w-3.5" />
                              Pré-Config
                            </button>
                            <button
                              onClick={() => {
                                setEditingDevice(d);
                                setDeviceModalOpen(true);
                              }}
                              title="Editar"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                            <button
                              onClick={() => handleDeleteDevice(d)}
                              title="Excluir"
                              className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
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
        <div className="rounded-2xl border border-slate-800 bg-slate-900 overflow-hidden">
          {backupFiles.length === 0 ? (
            <div className="py-16 text-center">
              <FileArchive className="mx-auto mb-3 h-10 w-10 text-slate-600" />
              <p className="text-sm font-medium text-slate-300">
                Nenhum arquivo de backup encontrado na pasta FTP desta empresa
              </p>
              <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
                Assim que os equipamentos enviarem arquivos <span className="font-mono">.backup</span> ou <span className="font-mono">.rsc</span> via Pure-FTPd para a pasta da empresa, eles aparecerão aqui e atualizarão automaticamente a data do último backup.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-800 bg-slate-950/70 text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Arquivo</th>
                    <th className="px-4 py-3">Tamanho</th>
                    <th className="px-4 py-3">Modificado em</th>
                    <th className="px-4 py-3 text-right">Download</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {backupFiles.map((file) => (
                    <tr key={file.relativePath} className="hover:bg-slate-800/30">
                      <td className="px-4 py-3 font-mono text-xs text-slate-200">
                        {file.relativePath}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-400">
                        {formatBytes(file.size)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-300">
                        {formatDatePtBr(file.modifiedAt)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() =>
                            apiDownloadFile(
                              `/companies/${company.id}/backups/download?file=${encodeURIComponent(file.relativePath)}`,
                              file.fileName
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-600 hover:border-indigo-500 cursor-pointer"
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
    </div>
  );
};
