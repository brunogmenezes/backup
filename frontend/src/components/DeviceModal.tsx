import React, { useEffect, useState } from 'react';
import {
  X,
  Eye,
  EyeOff,
  Network,
  Terminal,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Layers,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { Device, GreSubnetSuggestion } from '../types';

interface DeviceModalProps {
  open: boolean;
  companyId: number;
  device?: Device | null;
  defaultGreInterfaceName?: string;
  onClose: () => void;
  onSaved: () => void;
}

interface SshDiscoveryResponse {
  connected: boolean;
  identity: string;
  brand: string;
  model: string;
  firmwareVersion: string;
  routerOsVersion: 'v6' | 'v7';
  architecture: string;
  serialNumber: string;
  uptime: string;
  snmpCommunity: string;
  winboxPort: number | null;
  rawSummary: string;
}

const BRAND_PRESETS = [
  'MikroTik',
  'Huawei',
  'ZTE',
  'VSOL',
  'Ubiquiti',
  'Cisco',
  'Fortinet',
  'Intelbras',
  'TP-Link',
  'Juniper',
  'Outro',
];

export const DeviceModal: React.FC<DeviceModalProps> = ({
  open,
  companyId,
  device,
  defaultGreInterfaceName = '',
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [ipAddress, setIpAddress] = useState('');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [brand, setBrand] = useState('MikroTik');
  const [model, setModel] = useState('');
  const [routerOsVersion, setRouterOsVersion] = useState<'v6' | 'v7'>('v7');
  const [firmwareVersion, setFirmwareVersion] = useState('');
  const [hasGreVpn, setHasGreVpn] = useState(false);
  const [greRemoteIp, setGreRemoteIp] = useState('');
  const [greVpsIp, setGreVpsIp] = useState('45.224.128.87');
  const [greVpsTunnelIp, setGreVpsTunnelIp] = useState('');
  const [greTunnelIp, setGreTunnelIp] = useState('');
  const [greInterfaceName, setGreInterfaceName] = useState('');
  const [greRoutes, setGreRoutes] = useState('');
  const [snmpCommunity, setSnmpCommunity] = useState('');
  const [winboxPort, setWinboxPort] = useState(8291);
  const [sshPort, setSshPort] = useState(22);
  const [accessProtocol, setAccessProtocol] = useState<'ssh' | 'telnet'>('ssh');
  const [enablePassword, setEnablePassword] = useState('');
  const [showEnablePass, setShowEnablePass] = useState(false);
  const [lastBackupAt, setLastBackupAt] = useState('');
  const [notes, setNotes] = useState('');

  const [discovering, setDiscovering] = useState(false);
  const [sshStatus, setSshStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // IPAM automatic suggestions for GRE tunnels
  const [ipamSuggestions, setIpamSuggestions] = useState<GreSubnetSuggestion[]>([]);
  const [ipamMask, setIpamMask] = useState<30 | 31 | null>(null);
  const [selectedPoolId, setSelectedPoolId] = useState<number | null>(null);
  const [loadingIpam, setLoadingIpam] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setSshStatus(null);
    setShowPass(false);
    if (device) {
      setName(device.name);
      setIpAddress(device.ipAddress);
      setUsername(device.username);
      setPassword(device.password || '');
      setBrand(device.brand || 'MikroTik');
      setModel(device.model || '');
      setRouterOsVersion(device.routerOsVersion === 'v6' ? 'v6' : 'v7');
      setFirmwareVersion(device.firmwareVersion || '');
      setHasGreVpn(Boolean(device.hasGreVpn));
      setGreRemoteIp(device.greRemoteIp || '');
      setGreVpsIp(device.greVpsIp || '45.224.128.87');
      setGreVpsTunnelIp(device.greVpsTunnelIp || '');
      setGreTunnelIp(device.greTunnelIp || '');
      setGreInterfaceName(device.greInterfaceName || defaultGreInterfaceName || '');
      setGreRoutes(device.greRoutes || '');
      setSnmpCommunity(device.snmpCommunity || '');
      setWinboxPort(device.winboxPort || 8291);
      setSshPort(device.sshPort || (device.accessProtocol === 'telnet' ? 23 : 22));
      setAccessProtocol(device.accessProtocol === 'telnet' ? 'telnet' : 'ssh');
      setEnablePassword(device.enablePassword || '');
      setShowEnablePass(false);
      setLastBackupAt(
        device.lastBackupAt ? device.lastBackupAt.slice(0, 16) : ''
      );
      setNotes(device.notes || '');
    } else {
      setName('');
      setIpAddress('');
      setUsername('admin');
      setPassword('');
      setBrand('MikroTik');
      setModel('');
      setRouterOsVersion('v7');
      setFirmwareVersion('');
      setHasGreVpn(false);
      setGreRemoteIp('');
      setGreVpsIp('45.224.128.87');
      setGreVpsTunnelIp('');
      setGreTunnelIp('');
      setGreInterfaceName(defaultGreInterfaceName || '');
      setGreRoutes('');
      setSnmpCommunity('consultoria-ro');
      setWinboxPort(8291);
      setSshPort(22);
      setAccessProtocol('ssh');
      setEnablePassword('');
      setShowEnablePass(false);
      setLastBackupAt('');
      setNotes('');
    }
  }, [open, device, defaultGreInterfaceName]);

  useEffect(() => {
    if (!open || !hasGreVpn) return;
    let cancelled = false;
    setLoadingIpam(true);
    const qs = ipamMask ? `?mask=${ipamMask}` : '';
    apiFetch<GreSubnetSuggestion[]>(`/ipam/gre-suggestions${qs}`)
      .then((list) => {
        if (cancelled) return;
        setIpamSuggestions(list);
        if (list.length > 0) {
          const activePool =
            list.find((s) => s.prefixId === selectedPoolId) || list[0];
          setSelectedPoolId(activePool.prefixId);
          // Auto-fill tunnel IPs automatically when enabling GRE on a device without tunnel IPs yet
          if (!greVpsTunnelIp.trim() && !device?.greVpsTunnelIp) {
            setGreVpsTunnelIp(activePool.vpsTunnelIp);
            setGreTunnelIp(activePool.remoteTunnelIp);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setIpamSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingIpam(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, hasGreVpn, ipamMask]);

  if (!open) return null;

  const activeSuggestion =
    ipamSuggestions.find((s) => s.prefixId === selectedPoolId) ||
    ipamSuggestions[0] ||
    null;

  const applyIpamSuggestion = (sug: GreSubnetSuggestion) => {
    setGreVpsTunnelIp(sug.vpsTunnelIp);
    setGreTunnelIp(sug.remoteTunnelIp);
  };

  const handleToggleProtocol = (next: 'ssh' | 'telnet') => {
    setAccessProtocol(next);
    if (next === 'telnet' && sshPort === 22) {
      setSshPort(23);
    } else if (next === 'ssh' && sshPort === 23) {
      setSshPort(22);
    }
  };

  const handleSshDiscover = async () => {
    setSshStatus(null);
    setError('');
    const protoLabel = accessProtocol === 'telnet' ? 'Telnet' : 'SSH';
    if (!ipAddress.trim() || !username.trim() || !password) {
      setSshStatus({
        type: 'error',
        message: `Preencha IP, Porta ${protoLabel}, Usuário e Senha antes de buscar via ${protoLabel}.`,
      });
      return;
    }

    setDiscovering(true);
    try {
      const info = await apiFetch<SshDiscoveryResponse>('/devices/ssh-discover', {
        method: 'POST',
        body: JSON.stringify({
          ipAddress: ipAddress.trim(),
          sshPort: Number(sshPort) || (accessProtocol === 'telnet' ? 23 : 22),
          protocol: accessProtocol,
          username: username.trim(),
          password,
          enablePassword: enablePassword.trim(),
        }),
      });

      if (info.identity) setName(info.identity);
      if (info.brand) setBrand(info.brand);
      if (info.model) setModel(info.model);
      if (info.firmwareVersion) setFirmwareVersion(info.firmwareVersion);
      if (info.routerOsVersion) setRouterOsVersion(info.routerOsVersion);
      if (info.snmpCommunity) setSnmpCommunity(info.snmpCommunity);
      if (info.winboxPort) setWinboxPort(info.winboxPort);

      const extras = [
        info.brand,
        info.model,
        info.firmwareVersion ? `v${info.firmwareVersion}` : '',
        info.uptime ? `Uptime: ${info.uptime}` : '',
        info.serialNumber ? `S/N: ${info.serialNumber}` : '',
      ]
        .filter(Boolean)
        .join(' • ');

      setSshStatus({
        type: 'success',
        message: `Acesso ${protoLabel} validado! ${extras || info.rawSummary}`,
      });
    } catch (err) {
      setSshStatus({
        type: 'error',
        message: (err as Error).message,
      });
    } finally {
      setDiscovering(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        companyId,
        name,
        ipAddress,
        username,
        password,
        brand,
        model,
        routerOsVersion,
        firmwareVersion,
        hasGreVpn,
        greRemoteIp: hasGreVpn ? greRemoteIp : '',
        greVpsIp: hasGreVpn ? greVpsIp : '',
        greVpsTunnelIp: hasGreVpn ? greVpsTunnelIp : '',
        greTunnelIp: hasGreVpn ? greTunnelIp : '',
        greInterfaceName: hasGreVpn ? greInterfaceName : '',
        greRoutes: hasGreVpn ? greRoutes : '',
        provisionGreOnVps: hasGreVpn,
        snmpCommunity,
        winboxPort: Number(winboxPort) || 8291,
        sshPort: Number(sshPort) || (accessProtocol === 'telnet' ? 23 : 22),
        accessProtocol,
        enablePassword,
        lastBackupAt: lastBackupAt ? new Date(lastBackupAt).toISOString() : null,
        notes,
      };
      if (device) {
        await apiFetch(`/devices/${device.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/devices', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      onSaved();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs">
      <div className="w-full max-w-3xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 className="text-lg font-semibold text-white">
            {device ? 'Editar Dispositivo' : 'Cadastrar Novo Dispositivo'}
          </h2>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} autoComplete="off" className="overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              {error}
            </div>
          )}

          {/* Step 1: SSH / Telnet Credentials & Auto-Discovery */}
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2 text-indigo-300">
                  <Terminal className="h-4 w-4" />
                  <span className="text-sm font-semibold">
                    Acesso Remoto & Descoberta Automática
                  </span>
                </div>

                {/* Protocol Toggle: SSH vs Telnet */}
                <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
                  <button
                    type="button"
                    onClick={() => handleToggleProtocol('ssh')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      accessProtocol === 'ssh'
                        ? 'ns-btn-accent'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    SSH
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleProtocol('telnet')}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                      accessProtocol === 'telnet'
                        ? 'ns-btn-accent'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Telnet
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleSshDiscover}
                disabled={discovering}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${discovering ? 'animate-spin' : ''}`} />
                {discovering
                  ? `Conectando via ${accessProtocol === 'telnet' ? 'Telnet' : 'SSH'}...`
                  : `Buscar Informações via ${accessProtocol === 'telnet' ? 'Telnet' : 'SSH'}`}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
              <div className="sm:col-span-5">
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Endereço IP / Host *
                </label>
                <input
                  type="text"
                  name="dev_host_ip"
                  autoComplete="off"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  required
                  value={ipAddress}
                  onChange={(e) => setIpAddress(e.target.value)}
                  placeholder="Ex: 172.16.70.6 ou 172.16.196.2"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  {accessProtocol === 'telnet' ? 'Porta Telnet *' : 'Porta SSH *'}
                </label>
                <input
                  type="number"
                  name="dev_ssh_port"
                  autoComplete="off"
                  required
                  min={1}
                  max={65535}
                  value={sshPort}
                  onChange={(e) => setSshPort(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Usuário *
                </label>
                <input
                  type="text"
                  name="dev_ssh_usr"
                  autoComplete="new-password"
                  data-lpignore="true"
                  data-1p-ignore="true"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder={accessProtocol === 'telnet' ? 'zte' : 'admin'}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Senha *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    name="dev_ssh_secret"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    spellCheck={false}
                    required={!device}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className={`w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none ${
                      showPass ? '' : 'secret-mask'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white cursor-pointer"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>

            {(accessProtocol === 'telnet' ||
              brand === 'ZTE' ||
              brand === 'VSOL' ||
              brand === 'Cisco') && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 pt-0.5">
                <div className="sm:col-span-5">
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Senha Enable (opcional — p/ OLT ZTE / Cisco sem privilege 15)
                  </label>
                  <div className="relative">
                    <input
                      type="text"
                      name="dev_enable_secret"
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      spellCheck={false}
                      value={enablePassword}
                      onChange={(e) => setEnablePassword(e.target.value)}
                      placeholder="Deixe vazio se o usuário já entra em #"
                      className={`w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 pr-9 text-xs font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none ${
                        showEnablePass ? '' : 'secret-mask'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowEnablePass((v) => !v)}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      {showEnablePass ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {sshStatus && (
              <div
                className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${
                  sshStatus.type === 'success'
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                    : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                }`}
              >
                {sshStatus.type === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <span>{sshStatus.message}</span>
              </div>
            )}
          </div>

          {/* Step 2: Equipment Details (auto-filled by SSH or manual) */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Identity / Nome do Dispositivo *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: RB-Borda-Matriz (preenchido via SSH)"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Marca *
              </label>
              <select
                value={BRAND_PRESETS.includes(brand) ? brand : 'Outro'}
                onChange={(e) => setBrand(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              >
                {BRAND_PRESETS.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Modelo
              </label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="Ex: CCR2004-1G-12S+2XS, RB750Gr3..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Versão (Firmware / RouterOS)
              </label>
              <input
                type="text"
                value={firmwareVersion}
                onChange={(e) => {
                  const v = e.target.value;
                  setFirmwareVersion(v);
                  if (v.trim().startsWith('6.')) setRouterOsVersion('v6');
                  else if (v.trim().startsWith('7.')) setRouterOsVersion('v7');
                }}
                placeholder="Ex: 7.16.2 (stable) — preenchido via SSH"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Community SNMP
              </label>
              <input
                type="text"
                value={snmpCommunity}
                onChange={(e) => setSnmpCommunity(e.target.value)}
                placeholder="Ex: public ou consultoria-ro"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Data do Último Backup
              </label>
              <input
                type="datetime-local"
                value={lastBackupAt}
                onChange={(e) => setLastBackupAt(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {brand === 'MikroTik' && (
              <>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Geração RouterOS (para Pré-Config)
                  </label>
                  <select
                    value={routerOsVersion}
                    onChange={(e) => setRouterOsVersion(e.target.value as 'v6' | 'v7')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="v7">RouterOS v7 (Recomendado)</option>
                    <option value="v6">RouterOS v6 (Legado)</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Porta Winbox
                  </label>
                  <input
                    type="number"
                    value={winboxPort}
                    onChange={(e) => setWinboxPort(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </>
            )}
          </div>

          {/* VPN GRE Section */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-cyan-300">
                <Network className="h-4 w-4" />
                <span className="text-sm font-medium">Possui VPN (Túnel GRE)?</span>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasGreVpn}
                  onChange={(e) => setHasGreVpn(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                />
                <span className="text-sm font-medium text-slate-200">
                  {hasGreVpn ? 'Sim (GRE Ativo)' : 'Não'}
                </span>
              </label>
            </div>

            {hasGreVpn && (
              <div className="space-y-3 pt-1">
                {/* IPAM Next Free Subnet Suggestion Bar */}
                <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>IPAM — Próxima Sub-rede Disponível</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-slate-400 mr-1">Máscara:</span>
                      {([null, 30, 31] as Array<30 | 31 | null>).map((m) => (
                        <button
                          key={String(m)}
                          type="button"
                          onClick={() => setIpamMask(m)}
                          className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-medium cursor-pointer ${
                            ipamMask === m
                              ? 'ns-nav-active'
                              : 'border-slate-700 text-slate-400 hover:text-white'
                          }`}
                        >
                          {m === null ? 'Padrão' : `/${m}`}
                        </button>
                      ))}
                    </div>
                  </div>

                  {loadingIpam ? (
                    <p className="text-[11px] text-slate-400">
                      Consultando blocos livres no IPAM...
                    </p>
                  ) : activeSuggestion ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        {ipamSuggestions.length > 1 && (
                          <select
                            value={activeSuggestion.prefixId}
                            onChange={(e) => {
                              const nextId = Number(e.target.value);
                              setSelectedPoolId(nextId);
                              const chosen = ipamSuggestions.find(
                                (s) => s.prefixId === nextId
                              );
                              if (chosen) applyIpamSuggestion(chosen);
                            }}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-mono text-white focus:border-emerald-500 focus:outline-none"
                          >
                            {ipamSuggestions.map((s) => (
                              <option key={s.prefixId} value={s.prefixId}>
                                {s.prefixCidr} — {s.prefixName} ({s.availableBlocks} livres)
                              </option>
                            ))}
                          </select>
                        )}
                        <div className="text-[11px] text-slate-300">
                          <span className="font-mono font-bold text-white">
                            {activeSuggestion.subnetCidr}
                          </span>{' '}
                          <span className="font-mono text-slate-400">
                            (VPS {activeSuggestion.vpsTunnelIp} ↔ Remoto{' '}
                            {activeSuggestion.remoteTunnelIp})
                          </span>
                          <span className="ml-1.5 text-slate-400">
                            • {activeSuggestion.prefixName} ({activeSuggestion.availableBlocks}{' '}
                            livre{activeSuggestion.availableBlocks === 1 ? '' : 's'})
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => applyIpamSuggestion(activeSuggestion)}
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
                      >
                        <Layers className="h-3 w-3" />
                        Aplicar Livre
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Nenhuma rede com blocos livres no IPAM. Cadastre uma faixa (ex:{' '}
                      <code className="text-slate-300">172.16.0.0/24</code>) na aba{' '}
                      <strong className="text-slate-200">IPAM & Redes</strong> para sugestão
                      automática.
                    </p>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      Nome Interface GRE (máx. 15 chars)
                    </label>
                    <input
                      type="text"
                      maxLength={15}
                      value={greInterfaceName}
                      onChange={(e) => setGreInterfaceName(e.target.value.toLowerCase())}
                      placeholder="Ex: bjnet04"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      IP Público VPS (local)
                    </label>
                    <input
                      type="text"
                      value={greVpsIp}
                      onChange={(e) => setGreVpsIp(e.target.value)}
                      placeholder="45.224.128.87"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      IP Público Remoto (remote)
                    </label>
                    <input
                      type="text"
                      value={greRemoteIp}
                      onChange={(e) => setGreRemoteIp(e.target.value)}
                      placeholder="170.239.140.255"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      IP do Túnel na VPS (CIDR /30 ou /31)
                    </label>
                    <input
                      type="text"
                      value={greVpsTunnelIp}
                      onChange={(e) => {
                        const val = e.target.value;
                        setGreVpsTunnelIp(val);
                        const m = val.trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(30|31)$/);
                        if (m) {
                          const d = Number(m[4]);
                          const p = Number(m[5]);
                          let peer = '';
                          if (p === 30 && d % 4 === 1) peer = `${m[1]}.${m[2]}.${m[3]}.${d + 1}/30`;
                          else if (p === 30 && d % 4 === 2) peer = `${m[1]}.${m[2]}.${m[3]}.${d - 1}/30`;
                          else if (p === 31 && d % 2 === 0) peer = `${m[1]}.${m[2]}.${m[3]}.${d + 1}/31`;
                          else if (p === 31 && d % 2 === 1) peer = `${m[1]}.${m[2]}.${m[3]}.${d - 1}/31`;
                          if (peer) setGreTunnelIp(peer);
                        }
                      }}
                      placeholder="Ex: 172.16.196.1/30 ou 172.16.201.0/31"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-400">
                      IP do Túnel no Lado Remoto (auto-calculado)
                    </label>
                    <input
                      type="text"
                      value={greTunnelIp}
                      onChange={(e) => setGreTunnelIp(e.target.value)}
                      placeholder="Ex: 172.16.196.2/30 ou 172.16.201.1/31"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs text-slate-400">
                    Rotas adicionais na VPS (opcional, 1 por linha — ex: 172.16.101.0/29 ou 172.16.10.2/32 via 172.16.201.1)
                  </label>
                  <textarea
                    rows={2}
                    value={greRoutes}
                    onChange={(e) => setGreRoutes(e.target.value)}
                    placeholder="172.16.101.0/29"
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-mono text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Observações do Dispositivo
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Rack, link principal, VLANs, particularidades..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-3 border-t border-slate-800 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Salvando...' : device ? 'Salvar Alterações' : 'Cadastrar Dispositivo'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
