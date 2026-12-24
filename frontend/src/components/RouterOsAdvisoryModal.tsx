import React, { useEffect, useState } from 'react';
import {
  X,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Bug,
  Layers,
  Info,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { DeviceFirmwareAdvisory, MikrotikSyncState } from '../types';

interface RouterOsAdvisoryModalProps {
  deviceId: number | null;
  onClose: () => void;
}

export const RouterOsAdvisoryModal: React.FC<RouterOsAdvisoryModalProps> = ({
  deviceId,
  onClose,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [data, setData] = useState<{
    syncState: MikrotikSyncState;
    advisory: DeviceFirmwareAdvisory;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'security' | 'bugs' | 'releases'>('security');
  const [expandedCves, setExpandedCves] = useState<Record<string, boolean>>({});

  const describeCvssVector = (vector?: string | null): string => {
    if (!vector) return '';
    const parts: string[] = [];
    if (vector.includes('AV:N')) parts.push('Acesso: Remoto (Rede)');
    else if (vector.includes('AV:A')) parts.push('Acesso: Rede Adjacente');
    else if (vector.includes('AV:L')) parts.push('Acesso: Local');
    if (vector.includes('PR:N')) parts.push('Sem autenticação');
    else if (vector.includes('PR:L')) parts.push('Requer login básico');
    else if (vector.includes('PR:H')) parts.push('Requer privilégio admin');
    return parts.join(' • ');
  };

  const severityBadge = (severity?: string, score?: number | null) => {
    const scoreStr = typeof score === 'number' ? ` ${score.toFixed(1)}` : '';
    switch (severity) {
      case 'CRITICAL':
        return {
          label: `CRÍTICA${scoreStr}`,
          cls: 'border-rose-500/45 bg-rose-500/15 text-rose-400',
        };
      case 'HIGH':
        return {
          label: `ALTA${scoreStr}`,
          cls: 'border-orange-500/45 bg-orange-500/15 text-orange-400',
        };
      case 'MEDIUM':
        return {
          label: `MÉDIA${scoreStr}`,
          cls: 'border-amber-500/45 bg-amber-500/15 text-amber-400',
        };
      case 'LOW':
        return {
          label: `BAIXA${scoreStr}`,
          cls: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
        };
      default:
        return {
          label: 'CVSS em análise',
          cls: 'border-slate-700 bg-slate-800/70 text-slate-400',
        };
    }
  };

  useEffect(() => {
    if (!deviceId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    apiFetch<{ syncState: MikrotikSyncState; advisory: DeviceFirmwareAdvisory }>(
      `/mikrotik-advisor/device/${deviceId}`
    )
      .then((res) => {
        if (cancelled) return;
        setData(res);
        if (
          res.advisory.cves.length > 0 ||
          (res.advisory.securityFixes?.length ?? 0) > 0
        ) {
          setActiveTab('security');
        } else if (
          (res.advisory.criticalFixes?.length ?? 0) +
            (res.advisory.networkFixes?.length ?? 0) >
          0
        ) {
          setActiveTab('bugs');
        } else {
          setActiveTab('releases');
        }
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [deviceId]);

  if (!deviceId) return null;

  const adv = data?.advisory;
  const securityFixes = adv?.securityFixes || [];
  const criticalAndNetFixes = [
    ...(adv?.criticalFixes || []),
    ...(adv?.networkFixes || []),
  ];
  const missingReleases = adv?.missingReleases || [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-6 py-4">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                adv?.status === 'vulnerable'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-400'
                  : adv?.status === 'outdated'
                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-400'
                    : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-400'
              }`}
            >
              {adv?.status === 'vulnerable' ? (
                <ShieldAlert className="h-5 w-5" />
              ) : adv?.status === 'outdated' ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <CheckCircle2 className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2 className="text-base font-semibold text-white">
                {adv
                  ? `Análise RouterOS — ${adv.deviceName}`
                  : 'Analisando falhas da versão RouterOS...'}
              </h2>
              {adv && (
                <p className="mt-0.5 text-xs text-slate-400">
                  {adv.companyName} • {adv.model || 'MikroTik'} •{' '}
                  <span className="font-mono">{adv.ipAddress}</span>
                </p>
              )}
            </div>
          </div>

          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Cruzando versão instalada com changelogs oficiais do MikroTik...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-300">
              {error}
            </div>
          ) : adv ? (
            <>
              {/* Version Comparison Summary */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-slate-400">
                    Versão Instalada
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold text-white">
                    {adv.installedVersion || 'Não identificada'}
                  </p>
                  {adv.installedVersionRaw && (
                    <p className="text-[11px] text-slate-500 truncate">
                      {adv.installedVersionRaw}
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-slate-400">
                    Última Stable (v{adv.majorBranch})
                  </p>
                  <p className="mt-1 font-mono text-lg font-bold text-emerald-400">
                    {adv.latestBranchVersion || '—'}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {adv.latestBranchDate ? `Lançada em ${adv.latestBranchDate}` : 'Canal Stable'}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5">
                  <p className="text-[11px] uppercase tracking-wider text-slate-400">
                    Exposição Detectada
                  </p>
                  <p
                    className={`mt-1 text-lg font-bold ${
                      adv.status === 'vulnerable'
                        ? 'text-rose-400'
                        : adv.status === 'outdated'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }`}
                  >
                    {adv.status === 'up_to_date'
                      ? 'Atualizado'
                      : adv.status === 'unknown'
                        ? 'Sem versão SSH'
                        : `${adv.versionsBehind} release(s) atrás`}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {adv.cves.length} CVE(s) • {adv.securityFixCount} seg. •{' '}
                    {adv.totalFixesPending} correções
                  </p>
                </div>
              </div>

              {adv.isLegacyV6 && adv.latestV7Version && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
                  <Info className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>
                    Este equipamento opera na linha <strong>RouterOS v6 (legado)</strong>. A análise
                    abaixo compara com a última v6 Stable (
                    <span className="font-mono font-semibold">{adv.latestBranchVersion}</span>). A
                    linha atual do fabricante é <strong>v7 ({adv.latestV7Version})</strong>.
                  </span>
                </div>
              )}

              {adv.status === 'unknown' ? (
                <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-5 text-sm text-slate-300">
                  A versão do RouterOS ainda não foi coletada neste equipamento. Clique em{' '}
                  <strong>Checar SSH</strong> ou edite o dispositivo e use{' '}
                  <strong>Buscar Informações via SSH</strong> para identificar automaticamente a
                  versão instalada.
                </div>
              ) : adv.status === 'up_to_date' ? (
                <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 text-sm text-emerald-300">
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  <span>
                    Equipamento atualizado na última versão Stable oficial (
                    <span className="font-mono font-bold">{adv.installedVersion}</span>). Nenhuma
                    falha pendente conhecida neste canal.
                  </span>
                </div>
              ) : (
                <>
                  {/* CVEs Highlight Box */}
                  {adv.cves.length > 0 && (
                    <div className="rounded-xl border border-rose-500/30 bg-rose-500/[0.07] p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-xs font-semibold text-rose-400">
                        <ShieldAlert className="h-4 w-4" />
                        <span>
                          {adv.cves.length} CVE(s) conhecido(s) presente(s) nesta versão
                        </span>
                      </div>
                      <div className="space-y-2.5">
                        {adv.cves.map((c) => {
                          const sev = severityBadge(c.severity, c.cvssScore);
                          const vectorHint = describeCvssVector(c.cvssVector);
                          const isExpanded = Boolean(expandedCves[c.cve]);
                          const cleanDesc = (c.description || '')
                            .replace(
                              /^In the Linux kernel, the following vulnerability has been resolved:\s*/i,
                              ''
                            )
                            .trim();
                          const isLongDesc = cleanDesc.length > 260;

                          return (
                            <div
                              key={c.cve}
                              className="rounded-xl border border-rose-500/20 bg-slate-950/70 px-3.5 py-3 text-xs space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <a
                                    href={`https://nvd.nist.gov/vuln/detail/${c.cve}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex items-center gap-1 font-mono text-[13px] font-bold text-rose-400 hover:underline"
                                  >
                                    {c.cve}
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                  <span
                                    className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold ${sev.cls}`}
                                  >
                                    {sev.label}
                                  </span>
                                  {c.assigner && (
                                    <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300">
                                      Origem: {c.assigner}
                                    </span>
                                  )}
                                </div>

                                <span className="rounded-md bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 font-mono text-[10px] text-emerald-400">
                                  Corrigido na v{c.fixedIn}
                                  {c.releaseDate ? ` (${c.releaseDate})` : ''}
                                </span>
                              </div>

                              {(c.cwe || vectorHint) && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                                  {c.cwe && <span className="font-medium text-amber-300">{c.cwe}</span>}
                                  {vectorHint && <span>{vectorHint}</span>}
                                </div>
                              )}

                              {c.title && (
                                <p className="font-semibold text-white leading-snug">
                                  {c.title}
                                </p>
                              )}

                              {cleanDesc ? (
                                <div className="text-slate-300 leading-relaxed whitespace-pre-line">
                                  {isLongDesc && !isExpanded
                                    ? `${cleanDesc.slice(0, 260)}...`
                                    : cleanDesc}
                                  {isLongDesc && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedCves((prev) => ({
                                          ...prev,
                                          [c.cve]: !prev[c.cve],
                                        }))
                                      }
                                      className="ml-1.5 font-medium text-indigo-400 hover:underline cursor-pointer"
                                    >
                                      {isExpanded ? 'Mostrar menos' : 'Ver detalhes completos'}
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <p className="text-slate-400">{c.summary}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Tabs */}
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-800 pb-3">
                    <button
                      onClick={() => setActiveTab('security')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        activeTab === 'security'
                          ? 'ns-nav-active'
                          : 'border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Segurança & CVEs ({securityFixes.length})
                    </button>
                    <button
                      onClick={() => setActiveTab('bugs')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        activeTab === 'bugs'
                          ? 'ns-nav-active'
                          : 'border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Bug className="h-3.5 w-3.5" />
                      Falhas Críticas & Rede ({criticalAndNetFixes.length})
                    </button>
                    <button
                      onClick={() => setActiveTab('releases')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                        activeTab === 'releases'
                          ? 'ns-nav-active'
                          : 'border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Layers className="h-3.5 w-3.5" />
                      Releases Pendentes ({missingReleases.length})
                    </button>
                  </div>

                  {/* Tab Contents */}
                  {activeTab === 'security' && (
                    <div className="space-y-2">
                      {securityFixes.length === 0 ? (
                        <p className="py-6 text-center text-xs text-slate-400">
                          Nenhuma correção específica de segurança/CVE listada nos changelogs em
                          cache para esta diferença de versão.
                        </p>
                      ) : (
                        securityFixes.map((fix, i) => (
                          <div
                            key={`${fix.fixedIn}-${i}`}
                            className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-400">
                                {fix.module}
                              </span>
                              <span className="font-mono text-[10px] text-emerald-400">
                                Corrigido em v{fix.fixedIn}
                                {fix.releaseDate ? ` (${fix.releaseDate})` : ''}
                              </span>
                              {fix.introducedIn && (
                                <span className="font-mono text-[10px] text-amber-400">
                                  introduzida na v{fix.introducedIn}
                                </span>
                              )}
                            </div>
                            <p className="text-slate-200 leading-relaxed">{fix.text}</p>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {activeTab === 'bugs' && (
                    <div className="space-y-2">
                      {criticalAndNetFixes.length === 0 ? (
                        <p className="py-6 text-center text-xs text-slate-400">
                          Nenhuma falha crítica/rede listada nos releases em cache.
                        </p>
                      ) : (
                        criticalAndNetFixes.slice(0, 120).map((fix, i) => (
                          <div
                            key={`${fix.fixedIn}-${i}`}
                            className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2 mb-1">
                              <span
                                className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  fix.category === 'critical'
                                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-400'
                                    : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400'
                                }`}
                              >
                                {fix.module}
                              </span>
                              {fix.category === 'critical' && (
                                <span className="text-[10px] font-semibold text-amber-400">
                                  Estabilidade / Crash
                                </span>
                              )}
                              <span className="font-mono text-[10px] text-slate-400">
                                Corrigido em v{fix.fixedIn}
                                {fix.releaseDate ? ` (${fix.releaseDate})` : ''}
                              </span>
                              {fix.introducedIn && (
                                <span className="font-mono text-[10px] text-amber-400">
                                  introduzida na v{fix.introducedIn}
                                </span>
                              )}
                            </div>
                            <p className="text-slate-200 leading-relaxed">{fix.text}</p>
                          </div>
                        ))
                      )}
                      {criticalAndNetFixes.length > 120 && (
                        <p className="text-center text-[11px] text-slate-500 pt-1">
                          Exibindo as 120 falhas mais recentes de {criticalAndNetFixes.length}{' '}
                          encontradas.
                        </p>
                      )}
                    </div>
                  )}

                  {activeTab === 'releases' && (
                    <div className="space-y-2.5">
                      {missingReleases.map((rel) => (
                        <div
                          key={rel.version}
                          className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-sm font-bold text-white">
                                v{rel.version}
                              </span>
                              {rel.releaseDate && (
                                <span className="text-[11px] text-slate-400">
                                  {rel.releaseDate}
                                </span>
                              )}
                              {rel.cves.map((cve) => (
                                <span
                                  key={cve}
                                  className="rounded-md border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-400"
                                >
                                  {cve}
                                </span>
                              ))}
                            </div>
                            <span className="text-[11px] text-slate-400">
                              {rel.allFixesCount} correção(ões)
                            </span>
                          </div>
                          {rel.securityFixes.length > 0 && (
                            <ul className="mt-2 space-y-1 text-rose-300">
                              {rel.securityFixes.map((f, idx) => (
                                <li key={idx}>
                                  • <strong>{f.module}:</strong> {f.text}
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          ) : null}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/60 px-6 py-3.5">
          <a
            href={
              data?.syncState.changelogsUrl ||
              'https://mikrotik.com/download/changelogs?channelFilter=stable'
            }
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-400 hover:underline"
          >
            Abrir Changelogs Oficiais MikroTik
            <ExternalLink className="h-3.5 w-3.5" />
          </a>

          <button
            onClick={onClose}
            className="rounded-xl border border-slate-700 px-4 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
