import React, { useEffect, useState } from 'react';
import {
  X,
  Copy,
  Check,
  Download,
  FileCode2,
  RefreshCw,
  Server,
  Send,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { Company, Device } from '../types';
import { useConfirm } from '../context/ConfirmContext';

interface MikrotikPreConfigModalProps {
  open: boolean;
  device: Device | null;
  company: Company | null;
  ftpServer: { host: string; port: number };
  onClose: () => void;
}

export const MikrotikPreConfigModal: React.FC<MikrotikPreConfigModalProps> = ({
  open,
  device,
  company,
  ftpServer,
  onClose,
}) => {
  const confirm = useConfirm();
  const [routerOsVersion, setRouterOsVersion] = useState<'v6' | 'v7'>('v7');
  const [huaweiTunnelName, setHuaweiTunnelName] = useState('Tunnel728');
  const [includeIdentityAndClock, setIncludeIdentityAndClock] = useState(true);
  const [includeDns, setIncludeDns] = useState(true);
  const [includeSnmp, setIncludeSnmp] = useState(true);
  const [includeScheduledBackup, setIncludeScheduledBackup] = useState(true);
  const [includeGreVpn, setIncludeGreVpn] = useState(false);
  const [includeSecurityHardening, setIncludeSecurityHardening] = useState(true);
  const [includeAdminUser, setIncludeAdminUser] = useState(false);
  const [includeSilenceAlarms, setIncludeSilenceAlarms] = useState(true);

  const [wanInterface, setWanInterface] = useState('ether1');
  const [backupScheduleTime, setBackupScheduleTime] = useState('03:00:00');
  const [backupInterval, setBackupInterval] = useState('1d');
  const [ftpHost, setFtpHost] = useState('');
  const [ftpPort, setFtpPort] = useState(21);
  const [ftpUser, setFtpUser] = useState('');
  const [ftpPassword, setFtpPassword] = useState('');

  const [script, setScript] = useState('');
  const [fileName, setFileName] = useState('preconfig.rsc');
  const [vpsConfig, setVpsConfig] = useState('');
  const [vpsConfigError, setVpsConfigError] = useState('');
  const [vpsManageEnabled, setVpsManageEnabled] = useState(false);
  const [activePreview, setActivePreview] = useState<'mikrotik' | 'vps'>('mikrotik');
  const [provisioningVps, setProvisioningVps] = useState(false);
  const [vpsFeedback, setVpsFeedback] = useState('');
  const [deployingSsh, setDeployingSsh] = useState(false);
  const [deployResult, setDeployResult] = useState<{
    success: boolean;
    message: string;
    output: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const brandLower = (device?.brand || '').toLowerCase();
  const isVsol = Boolean(brandLower.includes('vsol') || brandLower.includes('v-sol'));
  const isHuawei = Boolean(brandLower.includes('huawei'));
  const isZte = Boolean(brandLower.includes('zte'));
  const vendorType: 'mikrotik' | 'huawei' | 'zte' | 'vsol' = isVsol
    ? 'vsol'
    : isHuawei
      ? 'huawei'
      : isZte
        ? 'zte'
        : 'mikrotik';
  const accessProtoLabel = device?.accessProtocol === 'telnet' ? 'Telnet' : 'SSH';

  const getGreVpsIpOnly = (dev: Device | null) =>
    dev?.greVpsTunnelIp ? dev.greVpsTunnelIp.split('/')[0].trim() : '';

  useEffect(() => {
    if (!open || !device || !company) return;
    const hasGre = Boolean(device.hasGreVpn);
    const greIpOnly = getGreVpsIpOnly(device);
    const bLower = device.brand.toLowerCase();
    const vsol = bLower.includes('vsol') || bLower.includes('v-sol');
    const huawei = bLower.includes('huawei');
    const zte = bLower.includes('zte');
    setRouterOsVersion(device.routerOsVersion === 'v6' ? 'v6' : 'v7');
    setIncludeIdentityAndClock(!huawei && !vsol);
    setIncludeSilenceAlarms(true);
    setIncludeSnmp(!huawei && !zte && !vsol && Boolean(device.snmpCommunity));
    setIncludeGreVpn(hasGre && !zte && !vsol);
    setActivePreview('mikrotik');
    setDeployResult(null);
    setVpsFeedback('');
    setFtpHost(
      hasGre && greIpOnly
        ? greIpOnly
        : ftpServer.host || '45.224.128.87'
    );
    setFtpPort(ftpServer.port || 21);
    setFtpUser(device.ftpUsernameOverride || company.ftpUsername || `bkp_${company.slug}`);
    setFtpPassword(device.ftpPasswordOverride || company.ftpPassword || '');
  }, [open, device, company, ftpServer]);

  const handleToggleGre = (checked: boolean) => {
    setIncludeGreVpn(checked);
    const greIpOnly = getGreVpsIpOnly(device);
    const publicHost = ftpServer.host || '45.224.128.87';
    if (checked && greIpOnly) {
      setFtpHost(greIpOnly);
    } else if (!checked) {
      setFtpHost(publicHost);
    }
  };

  const generateScript = async () => {
    if (!device) return;
    setLoading(true);
    try {
      const res = await apiFetch<{
        script: string;
        fileName: string;
        vpsInterfacesConfig?: string;
        vpsInterfacesError?: string;
        vpsGreManageEnabled?: boolean;
      }>(
        `/devices/${device.id}/mikrotik-preconfig`,
        {
          method: 'POST',
          body: JSON.stringify({
            vendor: vendorType,
            routerOsVersion,
            huaweiTunnelName,
            includeIdentityAndClock,
            includeDns,
            includeSnmp,
            includeScheduledBackup,
            includeGreVpn,
            includeSecurityHardening,
            includeAdminUser,
            includeSilenceAlarms,
            wanInterface,
            backupScheduleTime,
            backupInterval,
            ftpHost,
            ftpPort: Number(ftpPort) || 21,
            ftpUser,
            ftpPassword,
          }),
        }
      );
      setScript(res.script);
      setFileName(res.fileName);
      setVpsConfig(res.vpsInterfacesConfig || '');
      setVpsConfigError(res.vpsInterfacesError || '');
      setVpsManageEnabled(Boolean(res.vpsGreManageEnabled));
    } catch (err) {
      setScript(`# Erro ao gerar script: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && device && ftpHost) {
      generateScript();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    device?.id,
    isHuawei,
    routerOsVersion,
    huaweiTunnelName,
    includeIdentityAndClock,
    includeDns,
    includeSnmp,
    includeScheduledBackup,
    includeGreVpn,
    includeSecurityHardening,
    includeAdminUser,
    includeSilenceAlarms,
    wanInterface,
    backupScheduleTime,
    backupInterval,
    ftpHost,
    ftpPort,
    ftpUser,
    ftpPassword,
  ]);

  if (!open || !device) return null;

  const handleCopy = async () => {
    await navigator.clipboard.writeText(activePreview === 'vps' ? vpsConfig : script);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleProvisionOnVps = async () => {
    if (!device) return;
    setProvisioningVps(true);
    setVpsFeedback('');
    try {
      const res = await apiFetch<{ applied: boolean; filePath: string; output: string }>(
        `/devices/${device.id}/gre/provision-vps`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setVpsFeedback(res.applied ? `✅ ${res.output} (${res.filePath})` : res.output);
    } catch (err) {
      setVpsFeedback(`❌ ${(err as Error).message}`);
    } finally {
      setProvisioningVps(false);
    }
  };

  const handleDeployViaSsh = async () => {
    if (!device || !script.trim()) return;
    const selectedBlocks = isVsol
      ? [
          includeSilenceAlarms && 'Silenciar Alarmes no Terminal',
          includeScheduledBackup && 'Auto-Backup Local',
          includeIdentityAndClock && 'Hostname',
          includeSnmp && 'SNMP',
        ].filter(Boolean)
      : isZte
      ? [
          includeIdentityAndClock && 'Auto-Write Diário',
          includeScheduledBackup && 'Backup Automático FTP',
          includeSnmp && 'SNMP',
        ].filter(Boolean)
      : isHuawei
        ? [
            includeGreVpn && `Túnel GRE (${huaweiTunnelName})`,
            includeScheduledBackup && 'Backup Automático FTP',
          ].filter(Boolean)
        : [
            includeIdentityAndClock && 'Identity & NTP',
            includeDns && 'DNS',
            includeSnmp && 'SNMP',
            includeScheduledBackup && 'Backup Agendado',
            includeGreVpn && 'Túnel GRE',
            includeSecurityHardening && 'Hardening',
            includeAdminUser && 'Usuário Admin',
          ].filter(Boolean);

    const confirmed = await confirm({
      title: `Enviar pré-configuração via ${accessProtoLabel}`,
      description: 'Os comandos selecionados serão enviados e aplicados diretamente no equipamento.',
      targetLabel: `${device.name} · ${device.ipAddress}:${device.sshPort} (${accessProtoLabel})`,
      targetSublabel: `${
        isVsol
          ? 'VSOL GPON / EPON OLT'
          : isZte
            ? 'ZTE ZXAN (C300 / C320)'
            : isHuawei
              ? 'Huawei VRP'
              : `MikroTik RouterOS ${routerOsVersion}`
      }${selectedBlocks.length > 0 ? ` • ${selectedBlocks.join(', ')}` : ''}`,
      note: 'Revise os blocos selecionados no preview antes de confirmar a aplicação.',
      confirmLabel: 'Enviar e Aplicar',
      cancelLabel: 'Cancelar',
      variant: 'primary',
      icon: 'send',
    });
    if (!confirmed) return;

    setDeployingSsh(true);
    setDeployResult(null);
    try {
      const res = await apiFetch<{
        success: boolean;
        message: string;
        output: string;
      }>(`/devices/${device.id}/apply-preconfig`, {
        method: 'POST',
        body: JSON.stringify({
          vendor: vendorType,
          script,
        }),
      });
      setDeployResult(res);
    } catch (err) {
      setDeployResult({
        success: false,
        message: (err as Error).message,
        output: '',
      });
    } finally {
      setDeployingSsh(false);
    }
  };

  const handleDownload = () => {
    const blob = new Blob([script], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs">
      <div className="w-full max-w-5xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <FileCode2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Pré-Config{' '}
                {isVsol
                  ? 'VSOL (OLT)'
                  : isZte
                    ? 'ZTE ZXAN (OLT)'
                    : isHuawei
                      ? 'Huawei VRP'
                      : 'MikroTik'}{' '}
                — {device.name}
              </h2>
              <p className="text-xs text-slate-400">
                {company?.name} • {device.ipAddress} ({device.model || device.brand})
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 overflow-y-auto flex-1">
          {/* Left Controls */}
          <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-800 p-5 space-y-4 bg-slate-950/40">
            {isVsol ? (
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-300">
                Plataforma: <strong className="text-white">VSOL GPON / EPON OLT</strong> • Envio via{' '}
                <strong className="font-mono text-indigo-300">{accessProtoLabel}</strong>
              </div>
            ) : isZte ? (
              <div className="rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-300">
                Plataforma: <strong className="text-white">ZTE ZXAN C300 / C320</strong> • Envio via{' '}
                <strong className="font-mono text-indigo-300">{accessProtoLabel}</strong>
              </div>
            ) : isHuawei ? (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Interface Tunnel Huawei
                </label>
                <input
                  type="text"
                  value={huaweiTunnelName}
                  onChange={(e) => setHuaweiTunnelName(e.target.value)}
                  placeholder="Tunnel728"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white"
                />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Versão RouterOS
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['v7', 'v6'] as const).map((ver) => (
                    <button
                      key={ver}
                      type="button"
                      onClick={() => setRouterOsVersion(ver)}
                      className={`rounded-lg border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer ${
                        routerOsVersion === ver
                          ? 'border-indigo-500 bg-indigo-600/20 text-indigo-300'
                          : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
                      }`}
                    >
                      RouterOS {ver}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Blocos de Configuração
              </p>
              {(isVsol
                ? [
                    {
                      label: 'Silenciar alarmes no terminal (alarm all print disable)',
                      checked: includeSilenceAlarms,
                      set: setIncludeSilenceAlarms,
                    },
                    {
                      label: 'Auto-backup local (running-config → startup-config)',
                      checked: includeScheduledBackup,
                      set: setIncludeScheduledBackup,
                    },
                    {
                      label: `Definir Hostname (${device.name})`,
                      checked: includeIdentityAndClock,
                      set: setIncludeIdentityAndClock,
                    },
                    {
                      label: `SNMP Leitura (${device.snmpCommunity || 'consultoria-ro'})`,
                      checked: includeSnmp,
                      set: setIncludeSnmp,
                    },
                  ]
                : isZte
                ? [
                    {
                      label: 'Auto-Write Diário (salva startrun.dat)',
                      checked: includeIdentityAndClock,
                      set: setIncludeIdentityAndClock,
                    },
                    {
                      label: 'Backup Automático Pure-FTPd (file-server auto-backup)',
                      checked: includeScheduledBackup,
                      set: setIncludeScheduledBackup,
                    },
                    {
                      label: `SNMP Leitura (${device.snmpCommunity || 'consultoria-ro'})`,
                      checked: includeSnmp,
                      set: setIncludeSnmp,
                    },
                  ]
                : isHuawei
                  ? [
                    {
                      label: 'Túnel VPN GRE (interface Tunnel)',
                      checked: includeGreVpn,
                      set: handleToggleGre,
                    },
                    {
                      label: 'Backup Agendado Pure-FTPd (save-configuration)',
                      checked: includeScheduledBackup,
                      set: setIncludeScheduledBackup,
                    },
                    {
                      label: 'Sysname & NTP Brasil',
                      checked: includeIdentityAndClock,
                      set: setIncludeIdentityAndClock,
                    },
                    {
                      label: `SNMP (${device.snmpCommunity || 'consultoria-ro'})`,
                      checked: includeSnmp,
                      set: setIncludeSnmp,
                    },
                  ]
                : [
                    {
                      label: 'Identidade, Fuso & NTP Brasil',
                      checked: includeIdentityAndClock,
                      set: setIncludeIdentityAndClock,
                    },
                    { label: 'DNS (1.1.1.1 / 8.8.8.8)', checked: includeDns, set: setIncludeDns },
                    {
                      label: `SNMP (${device.snmpCommunity || 'consultoria-ro'})`,
                      checked: includeSnmp,
                      set: setIncludeSnmp,
                    },
                    {
                      label: 'Backup Agendado Pure-FTPd',
                      checked: includeScheduledBackup,
                      set: setIncludeScheduledBackup,
                    },
                    {
                      label: 'Túnel VPN GRE',
                      checked: includeGreVpn,
                      set: handleToggleGre,
                    },
                    {
                      label: 'Segurança / Hardening Inicial',
                      checked: includeSecurityHardening,
                      set: setIncludeSecurityHardening,
                    },
                    {
                      label: 'Criar/Atualizar Usuário Admin',
                      checked: includeAdminUser,
                      set: setIncludeAdminUser,
                    },
                  ]
              ).map((item) => (
                <label
                  key={item.label}
                  className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs text-slate-200 cursor-pointer hover:border-slate-700"
                >
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => item.set(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-950 text-indigo-500 focus:ring-indigo-500"
                  />
                  {item.label}
                </label>
              ))}
            </div>

            {isVsol ? (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-[11px] leading-relaxed text-slate-300">
                <p className="font-semibold text-emerald-300 mb-1">
                  Backup Remoto Automático (Pull)
                </p>
                <p>
                  OLTs VSOL salvam apenas localmente via <span className="font-mono">auto-backup</span>.
                  Por isso, o NetSolutions coleta automaticamente o{' '}
                  <span className="font-mono">show running-config</span> via {accessProtoLabel} a
                  cada 24h (e também sob demanda no botão <strong>Forçar Backup</strong>), salvando
                  o <span className="font-mono">.conf</span> limpo na pasta da empresa.
                </p>
              </div>
            ) : includeScheduledBackup && (
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                <p className="text-xs font-semibold text-indigo-300">
                  Parâmetros do Backup FTP
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-[11px] text-slate-400">
                      Servidor FTP{' '}
                      <span className="text-cyan-400">
                        {includeGreVpn && getGreVpsIpOnly(device)
                          ? '(via Túnel GRE)'
                          : '(IP Público)'}
                      </span>
                    </label>
                    <input
                      type="text"
                      value={ftpHost}
                      onChange={(e) => setFtpHost(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Porta</label>
                    <input
                      type="number"
                      value={ftpPort}
                      onChange={(e) => setFtpPort(Number(e.target.value))}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-slate-400">Usuário FTP</label>
                    <input
                      type="text"
                      name="precfg_ftp_usr"
                      autoComplete="new-password"
                      data-lpignore="true"
                      value={ftpUser}
                      onChange={(e) => setFtpUser(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Senha FTP</label>
                    <input
                      type="text"
                      name="precfg_ftp_pwd"
                      autoComplete="new-password"
                      data-lpignore="true"
                      value={ftpPassword}
                      onChange={(e) => setFtpPassword(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[11px] text-slate-400">Horário</label>
                    <input
                      type="text"
                      value={backupScheduleTime}
                      onChange={(e) => setBackupScheduleTime(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Intervalo</label>
                    <select
                      value={backupInterval}
                      onChange={(e) => setBackupInterval(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
                    >
                      <option value="12h">A cada 12h</option>
                      <option value="1d">Diário (1d)</option>
                      <option value="7d">Semanal (7d)</option>
                    </select>
                  </div>
                </div>
              </div>
            )}

            {!isVsol && !isZte && !isHuawei && includeSecurityHardening && (
              <div>
                <label className="mb-1 block text-xs text-slate-400">
                  Interface WAN (para regra de bloqueio DNS)
                </label>
                <input
                  type="text"
                  value={wanInterface}
                  onChange={(e) => setWanInterface(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-white"
                />
              </div>
            )}
          </div>

          {/* Right Script Preview */}
          <div className="lg:col-span-8 flex flex-col p-5">
            {includeGreVpn && (
              <div className="mb-3 flex items-center gap-2 border-b border-slate-800 pb-2.5">
                <button
                  type="button"
                  onClick={() => setActivePreview('mikrotik')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    activePreview === 'mikrotik'
                      ? 'bg-emerald-600/20 text-emerald-300 border border-emerald-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <FileCode2 className="h-3.5 w-3.5" />
                  {isHuawei ? 'Lado Huawei (VRP)' : 'Lado MikroTik (.rsc)'}
                </button>
                <button
                  type="button"
                  onClick={() => setActivePreview('vps')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                    activePreview === 'vps'
                      ? 'bg-cyan-600/20 text-cyan-300 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Server className="h-3.5 w-3.5" />
                  Lado VPS (GRE Debian)
                </button>
              </div>
            )}

            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-800 px-2.5 py-1 text-xs font-mono text-emerald-400 border border-slate-700">
                  {activePreview === 'vps'
                    ? `/etc/network/interfaces.d/netsolutions-gre-${device.greInterfaceName || 'tunnel'}`
                    : fileName}
                </span>
                {loading && (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin text-slate-400" />
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copiado!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar
                    </>
                  )}
                </button>
                {activePreview === 'mikrotik' ? (
                  <>
                    <button
                      type="button"
                      onClick={handleDownload}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                      {isHuawei || isZte || isVsol ? 'Baixar .txt' : 'Baixar .rsc'}
                    </button>
                    <button
                      type="button"
                      onClick={handleDeployViaSsh}
                      disabled={deployingSsh || loading || !script.trim()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-emerald-500 to-cyan-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-[0_0_15px_rgba(16,185,129,0.25)] hover:brightness-110 disabled:opacity-50 cursor-pointer"
                    >
                      {deployingSsh ? (
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                      {deployingSsh
                        ? `Enviando via ${accessProtoLabel}...`
                        : 'Enviar para Dispositivo'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={handleProvisionOnVps}
                    disabled={provisioningVps || Boolean(vpsConfigError)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 cursor-pointer"
                  >
                    <Server className="h-3.5 w-3.5" />
                    {provisioningVps ? 'Aplicando na VPS...' : 'Subir Túnel na VPS Agora (ifup)'}
                  </button>
                )}
              </div>
            </div>

            {vpsFeedback && activePreview === 'vps' && (
              <div className="mb-3 rounded-lg border border-cyan-500/30 bg-cyan-950/30 px-3.5 py-2 text-xs text-cyan-200">
                {vpsFeedback}
              </div>
            )}

            {deployResult && activePreview === 'mikrotik' && (
              <div
                className={`mb-3 rounded-xl border px-3.5 py-2.5 text-xs space-y-2 ${
                  deployResult.success
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {deployResult.success ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                  )}
                  <span>{deployResult.message}</span>
                </div>
                {deployResult.output && (
                  <details className="pt-1">
                    <summary className="cursor-pointer text-[11px] opacity-80 hover:opacity-100">
                      Ver saída do terminal ({device.ipAddress}:{device.sshPort})
                    </summary>
                    <pre className="mt-1.5 max-h-36 overflow-auto rounded-lg bg-slate-950/80 p-2.5 font-mono text-[11px] text-slate-300 border border-white/[0.06]">
                      {deployResult.output}
                    </pre>
                  </details>
                )}
              </div>
            )}

            {activePreview === 'vps' ? (
              vpsConfigError ? (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-200">
                  <p className="font-semibold mb-1">Complete os dados GRE no dispositivo para gerar a configuração da VPS:</p>
                  <p>{vpsConfigError}</p>
                </div>
              ) : (
                <>
                  <pre className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-cyan-300 max-h-[54vh]">
                    {vpsConfig}
                  </pre>
                  <p className="mt-2.5 text-[11px] text-slate-400">
                    {vpsManageEnabled
                      ? 'Gerenciamento automático ativo: clique em "Subir Túnel na VPS Agora" para gravar em /etc/network/interfaces.d/ e executar ifup automaticamente.'
                      : 'Para aplicar automaticamente pelo botão acima, adicione VPS_GRE_MANAGE_ENABLED=true no .env da VPS e reinicie o PM2.'}
                  </p>
                </>
              )
            ) : (
              <>
                <pre className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300 max-h-[58vh]">
                  {script}
                </pre>
                <p className="mt-2.5 text-[11px] text-slate-400">
                  {isVsol
                    ? `Clique em "Enviar para Dispositivo" para aplicar via ${accessProtoLabel} e já desativar o spam de alarmes no terminal da OLT.`
                    : isZte || isHuawei
                      ? `Clique em "Enviar para Dispositivo" para aplicar diretamente via ${accessProtoLabel}, ou copie e cole no terminal do equipamento.`
                      : (
                        <>
                          Dica: No Winbox, abra <span className="font-mono text-slate-300">New Terminal</span> e cole o script acima, ou envie o arquivo <span className="font-mono text-slate-300">.rsc</span> em Files e execute <span className="font-mono text-slate-300">/import file-name={fileName}</span>.
                        </>
                      )}
                </p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
