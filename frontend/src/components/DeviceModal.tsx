import React, { useEffect, useState } from 'react';
import { X, Eye, EyeOff, Network } from 'lucide-react';
import { apiFetch } from '../api/client';
import { Device } from '../types';

interface DeviceModalProps {
  open: boolean;
  companyId: number;
  device?: Device | null;
  onClose: () => void;
  onSaved: () => void;
}

const BRAND_PRESETS = [
  'MikroTik',
  'Ubiquiti',
  'Cisco',
  'Huawei',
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
  const [hasGreVpn, setHasGreVpn] = useState(false);
  const [greRemoteIp, setGreRemoteIp] = useState('');
  const [greVpsIp, setGreVpsIp] = useState('45.224.128.87');
  const [greVpsTunnelIp, setGreVpsTunnelIp] = useState('');
  const [greTunnelIp, setGreTunnelIp] = useState('');
  const [greInterfaceName, setGreInterfaceName] = useState('');
  const [greRoutes, setGreRoutes] = useState('');
  const [provisionGreOnVps, setProvisionGreOnVps] = useState(false);
  const [snmpCommunity, setSnmpCommunity] = useState('');
  const [winboxPort, setWinboxPort] = useState(8291);
  const [sshPort, setSshPort] = useState(22);
  const [lastBackupAt, setLastBackupAt] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setShowPass(false);
    if (device) {
      setName(device.name);
      setIpAddress(device.ipAddress);
      setUsername(device.username);
      setPassword(device.password || '');
      setBrand(device.brand || 'MikroTik');
      setModel(device.model || '');
      setRouterOsVersion(device.routerOsVersion === 'v6' ? 'v6' : 'v7');
      setHasGreVpn(Boolean(device.hasGreVpn));
      setGreRemoteIp(device.greRemoteIp || '');
      setGreVpsIp(device.greVpsIp || '45.224.128.87');
      setGreVpsTunnelIp(device.greVpsTunnelIp || '');
      setGreTunnelIp(device.greTunnelIp || '');
      setGreInterfaceName(device.greInterfaceName || '');
      setGreRoutes(device.greRoutes || '');
      setProvisionGreOnVps(false);
      setSnmpCommunity(device.snmpCommunity || '');
      setWinboxPort(device.winboxPort || 8291);
      setSshPort(device.sshPort || 22);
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
      setHasGreVpn(false);
      setGreRemoteIp('');
      setGreVpsIp('45.224.128.87');
      setGreVpsTunnelIp('');
      setGreTunnelIp('');
      setGreInterfaceName('');
      setGreRoutes('');
      setProvisionGreOnVps(false);
      setSnmpCommunity('consultoria-ro');
      setWinboxPort(8291);
      setSshPort(22);
      setLastBackupAt('');
      setNotes('');
    }
  }, [open, device]);

  if (!open) return null;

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
        hasGreVpn,
        greRemoteIp: hasGreVpn ? greRemoteIp : '',
        greVpsIp: hasGreVpn ? greVpsIp : '',
        greVpsTunnelIp: hasGreVpn ? greVpsTunnelIp : '',
        greTunnelIp: hasGreVpn ? greTunnelIp : '',
        greInterfaceName: hasGreVpn ? greInterfaceName : '',
        greRoutes: hasGreVpn ? greRoutes : '',
        provisionGreOnVps: hasGreVpn && provisionGreOnVps,
        snmpCommunity,
        winboxPort: Number(winboxPort) || 8291,
        sshPort: Number(sshPort) || 22,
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

        <form onSubmit={handleSubmit} className="overflow-y-auto p-6 space-y-5">
          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Identificação / Nome *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: RB-Borda-Matriz"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Endereço IP / Host *
              </label>
              <input
                type="text"
                required
                value={ipAddress}
                onChange={(e) => setIpAddress(e.target.value)}
                placeholder="Ex: 192.168.88.1 ou 177.x.x.x"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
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
                Usuário de Acesso *
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Senha de Acesso *
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required={!device}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 pr-10 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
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
                    Versão RouterOS (para Pré-Config)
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

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Porta Winbox
                    </label>
                    <input
                      type="number"
                      value={winboxPort}
                      onChange={(e) => setWinboxPort(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Porta SSH
                    </label>
                    <input
                      type="number"
                      value={sshPort}
                      onChange={(e) => setSshPort(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>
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
                      IP Público Cliente/MikroTik (remote)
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
                      IP do Túnel no MikroTik (auto-calculado)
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

                <label className="flex items-center gap-2.5 rounded-lg border border-cyan-500/30 bg-cyan-950/30 px-3 py-2.5 text-xs text-cyan-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={provisionGreOnVps}
                    onChange={(e) => setProvisionGreOnVps(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-cyan-500 focus:ring-cyan-500"
                  />
                  <span>
                    <strong>Subir túnel GRE na VPS automaticamente ao salvar</strong> (grava em{' '}
                    <code className="text-cyan-300">/etc/network/interfaces.d/</code> e executa{' '}
                    <code className="text-cyan-300">ifup</code>)
                  </span>
                </label>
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
