import React, { useEffect, useState } from 'react';
import { X, Copy, Check, Download, Terminal, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api/client';
import { Company, Device } from '../types';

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
  const [routerOsVersion, setRouterOsVersion] = useState<'v6' | 'v7'>('v7');
  const [includeIdentityAndClock, setIncludeIdentityAndClock] = useState(true);
  const [includeDns, setIncludeDns] = useState(true);
  const [includeSnmp, setIncludeSnmp] = useState(true);
  const [includeScheduledBackup, setIncludeScheduledBackup] = useState(true);
  const [includeGreVpn, setIncludeGreVpn] = useState(false);
  const [includeSecurityHardening, setIncludeSecurityHardening] = useState(true);
  const [includeAdminUser, setIncludeAdminUser] = useState(false);

  const [wanInterface, setWanInterface] = useState('ether1');
  const [backupScheduleTime, setBackupScheduleTime] = useState('03:00:00');
  const [backupInterval, setBackupInterval] = useState('1d');
  const [ftpHost, setFtpHost] = useState('');
  const [ftpPort, setFtpPort] = useState(21);
  const [ftpUser, setFtpUser] = useState('');
  const [ftpPassword, setFtpPassword] = useState('');

  const [script, setScript] = useState('');
  const [fileName, setFileName] = useState('preconfig.rsc');
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !device || !company) return;
    setRouterOsVersion(device.routerOsVersion === 'v6' ? 'v6' : 'v7');
    setIncludeSnmp(Boolean(device.snmpCommunity));
    setIncludeGreVpn(Boolean(device.hasGreVpn));
    setFtpHost(ftpServer.host || 'ftp.seudominio.com.br');
    setFtpPort(ftpServer.port || 21);
    setFtpUser(device.ftpUsernameOverride || company.ftpUsername || `bkp_${company.slug}`);
    setFtpPassword(device.ftpPasswordOverride || company.ftpPassword || '');
  }, [open, device, company, ftpServer]);

  const generateScript = async () => {
    if (!device) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ script: string; fileName: string }>(
        `/devices/${device.id}/mikrotik-preconfig`,
        {
          method: 'POST',
          body: JSON.stringify({
            routerOsVersion,
            includeIdentityAndClock,
            includeDns,
            includeSnmp,
            includeScheduledBackup,
            includeGreVpn,
            includeSecurityHardening,
            includeAdminUser,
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
    routerOsVersion,
    includeIdentityAndClock,
    includeDns,
    includeSnmp,
    includeScheduledBackup,
    includeGreVpn,
    includeSecurityHardening,
    includeAdminUser,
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
    await navigator.clipboard.writeText(script);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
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
              <Terminal className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                Pré-Config MikroTik — {device.name}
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

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Blocos de Configuração
              </p>
              {[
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
                  set: setIncludeGreVpn,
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
              ].map((item) => (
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

            {includeScheduledBackup && (
              <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                <p className="text-xs font-semibold text-indigo-300">
                  Parâmetros do Backup FTP
                </p>
                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <label className="text-[11px] text-slate-400">Servidor FTP</label>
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
                      value={ftpUser}
                      onChange={(e) => setFtpUser(e.target.value)}
                      className="mt-0.5 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400">Senha FTP</label>
                    <input
                      type="text"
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

            {includeSecurityHardening && (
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
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="rounded bg-slate-800 px-2.5 py-1 text-xs font-mono text-emerald-400 border border-slate-700">
                  {fileName}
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
                      Copiar Script
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar .rsc
                </button>
              </div>
            </div>

            <pre className="flex-1 overflow-auto rounded-xl border border-slate-800 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-emerald-300 max-h-[58vh]">
              {script}
            </pre>
            <p className="mt-2.5 text-[11px] text-slate-400">
              Dica: No Winbox, abra <span className="font-mono text-slate-300">New Terminal</span> e cole o script acima, ou envie o arquivo <span className="font-mono text-slate-300">.rsc</span> em Files e execute <span className="font-mono text-slate-300">/import file-name={fileName}</span>.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
