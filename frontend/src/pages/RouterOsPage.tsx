import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShieldAlert,
  RefreshCw,
  ExternalLink,
  Rss,
  CheckCircle2,
  AlertTriangle,
  Search,
  Building2,
  ChevronDown,
  ChevronRight,
  Bug,
  HelpCircle,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { MikrotikAdvisorOverview } from '../types';
import { RouterOsAdvisoryModal } from '../components/RouterOsAdvisoryModal';

function formatSyncDate(iso: string | null): string {
  if (!iso) return 'Nunca sincronizado';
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

export const RouterOsPage: React.FC = () => {
  const [data, setData] = useState<MikrotikAdvisorOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [activeTab, setActiveTab] = useState<'companies' | 'changelogs'>('companies');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'vulnerable' | 'outdated' | 'up_to_date' | 'unknown'
  >('all');
  const [search, setSearch] = useState('');
  const [selectedDeviceId, setSelectedDeviceId] = useState<number | null>(null);
  const [expandedRelease, setExpandedRelease] = useState<string | null>(null);

  const loadOverview = async () => {
    setLoading(true);
    try {
      const res = await apiFetch<MikrotikAdvisorOverview>('/mikrotik-advisor/overview');
      setData(res);
    } catch (err) {
      setFeedback(`Erro ao carregar dados: ${(err as Error).message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadOverview();
  }, []);

  const handleSyncNow = async () => {
    setSyncing(true);
    setFeedback('');
    try {
      const res = await apiFetch<
        MikrotikAdvisorOverview & {
          syncResult: {
            ok: boolean;
            latestV7Version: string | null;
            latestV6Version: string | null;
            fetchedChangelogs: number;
            totalCachedReleases: number;
            error?: string;
          };
        }
      >('/mikrotik-advisor/sync', { method: 'POST' });
      setData(res);
      if (res.syncResult.ok) {
        setFeedback(
          `Sincronizado com MikroTik! Última Stable: v7 ${res.syncResult.latestV7Version || '—'} / v6 ${res.syncResult.latestV6Version || '—'} (${res.syncResult.fetchedChangelogs} novo(s) changelog(s) baixado(s), total em cache: ${res.syncResult.totalCachedReleases}).`
        );
      } else {
        setFeedback(`Falha na sincronização: ${res.syncResult.error || 'erro desconhecido'}`);
      }
    } catch (err) {
      setFeedback(`Erro ao sincronizar: ${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  };

  const filteredCompanies = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.companies
      .map((comp) => {
        const devices = comp.devices.filter((d) => {
          if (statusFilter !== 'all' && d.status !== statusFilter) return false;
          if (!q) return true;
          return (
            comp.companyName.toLowerCase().includes(q) ||
            d.deviceName.toLowerCase().includes(q) ||
            d.model.toLowerCase().includes(q) ||
            (d.installedVersion || '').toLowerCase().includes(q) ||
            d.ipAddress.toLowerCase().includes(q) ||
            d.cves.some((c) => c.cve.toLowerCase().includes(q))
          );
        });
        return { ...comp, devices };
      })
      .filter((comp) => comp.devices.length > 0);
  }, [data, search, statusFilter]);

  if (loading && !data) {
    return (
      <div className="py-16 text-center text-sm text-slate-400">
        Consultando últimas versões Stable e changelogs oficiais do MikroTik...
      </div>
    );
  }

  const syncState = data?.syncState;
  const summary = data?.summary;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <ShieldAlert className="h-6 w-6 text-indigo-400" />
            RouterOS & Vulnerabilidades (CVEs)
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Monitora automaticamente os changelogs e RSS oficiais do MikroTik (canal Stable) para apontar equipamentos desatualizados e falhas por versão.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={
              syncState?.changelogsUrl ||
              'https://mikrotik.com/download/changelogs?channelFilter=stable'
            }
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            Changelogs MikroTik
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
          <a
            href={
              syncState?.rssUrl ||
              'https://cdn.mikrotik.com/routeros/latest-stable.rss'
            }
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <Rss className="h-3.5 w-3.5 text-amber-400" />
            RSS Stable
          </a>
          <button
            onClick={handleSyncNow}
            disabled={syncing}
            className="ns-btn-accent inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Sincronizando...' : 'Sincronizar MikroTik Agora'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-3 text-xs text-indigo-200">
          {feedback}
        </div>
      )}

      {/* Official Latest Versions Banner */}
      {syncState && (
        <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6">
            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                Última RouterOS v7 (Stable)
              </span>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-mono text-xl font-bold text-emerald-400">
                  {syncState.latestV7Version || '—'}
                </span>
                {syncState.latestV7Date && (
                  <span className="text-xs text-slate-400">({syncState.latestV7Date})</span>
                )}
              </div>
            </div>

            <div className="h-9 w-px bg-slate-800 hidden sm:block" />

            <div>
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 block">
                Última RouterOS v6 (Stable / Legado)
              </span>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-mono text-xl font-bold text-cyan-400">
                  {syncState.latestV6Version || '—'}
                </span>
                {syncState.latestV6Date && (
                  <span className="text-xs text-slate-400">({syncState.latestV6Date})</span>
                )}
              </div>
            </div>
          </div>

          <div className="text-right text-xs text-slate-400">
            <p>
              Última checagem:{' '}
              <span className="font-mono text-slate-200">
                {formatSyncDate(syncState.lastSyncAt)}
              </span>
            </p>
            <p className="text-[11px] text-slate-500">
              {summary?.cachedReleases || 0} releases analisados em cache • atualização automática a cada 6h
            </p>
            {syncState.lastSyncError && (
              <p className="mt-1 text-rose-400">{syncState.lastSyncError}</p>
            )}
          </div>
        </div>
      )}

      {/* KPI Cards */}
      {summary && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="glass-panel rounded-2xl p-4">
            <p className="text-xs font-medium text-slate-400">MikroTiks Monitorados</p>
            <p className="mt-1.5 text-2xl font-bold text-white">{summary.totalMikrotiks}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {summary.unknown > 0
                ? `${summary.unknown} aguardando leitura SSH`
                : 'Todos com versão identificada'}
            </p>
          </div>

          <div className="glass-panel rounded-2xl p-4 border-rose-500/25">
            <p className="text-xs font-medium text-rose-400">Com CVEs / Falhas de Segurança</p>
            <p className="mt-1.5 text-2xl font-bold text-rose-400">{summary.vulnerable}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {summary.totalUniqueCves} CVE(s) único(s) detectado(s)
            </p>
          </div>

          <div className="glass-panel rounded-2xl p-4 border-amber-500/25">
            <p className="text-xs font-medium text-amber-400">Desatualizados (Sem CVE)</p>
            <p className="mt-1.5 text-2xl font-bold text-amber-400">{summary.outdated}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Com correções de estabilidade/rede pendentes
            </p>
          </div>

          <div className="glass-panel rounded-2xl p-4 border-emerald-500/25">
            <p className="text-xs font-medium text-emerald-400">Atualizados (Última Stable)</p>
            <p className="mt-1.5 text-2xl font-bold text-emerald-400">{summary.upToDate}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Em conformidade com o canal Stable
            </p>
          </div>
        </div>
      )}

      {/* Main Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab('companies')}
            className={`rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              activeTab === 'companies'
                ? 'ns-nav-active'
                : 'border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            Equipamentos por Empresa ({summary?.totalMikrotiks || 0})
          </button>
          <button
            onClick={() => setActiveTab('changelogs')}
            className={`rounded-xl border px-3.5 py-2 text-xs font-semibold cursor-pointer ${
              activeTab === 'changelogs'
                ? 'ns-nav-active'
                : 'border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            Changelogs Oficiais ({data?.recentReleases.length || 0})
          </button>
        </div>

        {activeTab === 'companies' && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filtrar empresa, equipamento, versão ou CVE..."
                className="w-64 rounded-xl border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {[
                { key: 'all', label: 'Todos' },
                { key: 'vulnerable', label: 'Com CVEs' },
                { key: 'outdated', label: 'Desatualizados' },
                { key: 'up_to_date', label: 'Atualizados' },
                { key: 'unknown', label: 'Sem Versão' },
              ].map((f) => (
                <button
                  key={f.key}
                  onClick={() =>
                    setStatusFilter(
                      f.key as 'all' | 'vulnerable' | 'outdated' | 'up_to_date' | 'unknown'
                    )
                  }
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                    statusFilter === f.key
                      ? 'ns-nav-active'
                      : 'border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Tab 1: Devices grouped by Company */}
      {activeTab === 'companies' ? (
        filteredCompanies.length === 0 ? (
          <div className="glass-panel rounded-2xl p-12 text-center text-sm text-slate-400">
            Nenhum equipamento MikroTik encontrado para o filtro selecionado.
          </div>
        ) : (
          <div className="space-y-4">
            {filteredCompanies.map((comp) => (
              <div
                key={comp.companyId}
                className="glass-panel rounded-2xl overflow-hidden"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/60 px-5 py-3.5">
                  <div className="flex items-center gap-2.5">
                    <Building2 className="h-4 w-4 text-indigo-400" />
                    <Link
                      to={`/companies/${comp.companyId}`}
                      className="text-sm font-bold text-white hover:underline"
                    >
                      {comp.companyName}
                    </Link>
                    <span className="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-mono text-slate-300">
                      {comp.devices.length} MikroTik(s)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {comp.vulnerableCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2.5 py-0.5 font-semibold text-rose-400">
                        <ShieldAlert className="h-3 w-3" />
                        {comp.vulnerableCount} com CVEs / segurança
                      </span>
                    )}
                    {comp.outdatedCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 font-semibold text-amber-400">
                        <AlertTriangle className="h-3 w-3" />
                        {comp.outdatedCount} desatualizado(s)
                      </span>
                    )}
                    {comp.vulnerableCount === 0 && comp.outdatedCount === 0 && comp.upToDateCount > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-semibold text-emerald-400">
                        <CheckCircle2 className="h-3 w-3" />
                        Todos atualizados
                      </span>
                    )}
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800/80 text-[10px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-5 py-2.5">Dispositivo / Modelo</th>
                        <th className="px-4 py-2.5">Versão Instalada</th>
                        <th className="px-4 py-2.5">Última Stable</th>
                        <th className="px-4 py-2.5">Status & CVEs Encontrados</th>
                        <th className="px-5 py-2.5 text-right">Diagnóstico</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {comp.devices.map((d) => (
                        <tr key={d.deviceId} className="hover:bg-slate-800/30 transition-colors">
                          <td className="px-5 py-3">
                            <div className="font-semibold text-white">{d.deviceName}</div>
                            <div className="mt-0.5 text-[11px] text-slate-400">
                              {d.model || 'MikroTik'} •{' '}
                              <span className="font-mono">{d.ipAddress}</span>
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono">
                            <span className="font-semibold text-slate-100">
                              {d.installedVersion || 'Não detectada'}
                            </span>
                            {d.isLegacyV6 && (
                              <span className="ml-1.5 rounded-md border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                v6
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-emerald-400 font-semibold">
                            {d.latestBranchVersion || '—'}
                          </td>
                          <td className="px-4 py-3">
                            {d.status === 'vulnerable' ? (
                              <div className="space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-semibold text-rose-400">
                                    <ShieldAlert className="h-3 w-3" />
                                    {d.cves.length > 0
                                      ? `${d.cves.length} CVE(s)`
                                      : `${d.securityFixCount} falha(s) seg.`}
                                  </span>
                                  <span className="text-[11px] text-slate-400">
                                    {d.versionsBehind} versão(ões) atrás • {d.totalFixesPending}{' '}
                                    correções
                                  </span>
                                </div>
                                {d.cves.length > 0 && (
                                  <div className="flex flex-wrap gap-1">
                                    {d.cves.slice(0, 4).map((c) => (
                                      <span
                                        key={c.cve}
                                        className="rounded-md border border-rose-500/25 bg-rose-500/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-rose-300"
                                      >
                                        {c.cve}
                                      </span>
                                    ))}
                                    {d.cves.length > 4 && (
                                      <span className="text-[10px] text-slate-400 self-center">
                                        +{d.cves.length - 4}
                                      </span>
                                    )}
                                  </div>
                                )}
                              </div>
                            ) : d.status === 'outdated' ? (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-400">
                                  <AlertTriangle className="h-3 w-3" />
                                  Desatualizado
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  {d.versionsBehind} release(s) atrás •{' '}
                                  {d.criticalFixCount + d.networkFixCount} bug(s) de estabilidade/rede
                                </span>
                              </div>
                            ) : d.status === 'up_to_date' ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                                <CheckCircle2 className="h-3 w-3" />
                                Atualizado
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-slate-400">
                                <HelpCircle className="h-3.5 w-3.5" />
                                Execute Checagem SSH
                              </span>
                            )}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <button
                              onClick={() => setSelectedDeviceId(d.deviceId)}
                              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                                d.status === 'vulnerable'
                                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20'
                                  : d.status === 'outdated'
                                    ? 'border-amber-500/35 bg-amber-500/10 text-amber-400 hover:bg-amber-500/20'
                                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
                              }`}
                            >
                              <Bug className="h-3.5 w-3.5" />
                              Ver Falhas
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* Tab 2: Official Changelogs (Stable v7 & v6) */
        <div className="space-y-3">
          {(data?.recentReleases || []).map((rel) => {
            const isOpen = expandedRelease === rel.version;
            return (
              <div
                key={rel.version}
                className="glass-panel rounded-2xl overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedRelease(isOpen ? null : rel.version)}
                  className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left hover:bg-slate-800/30 transition-colors cursor-pointer"
                >
                  <div className="flex flex-wrap items-center gap-2.5">
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 text-slate-400" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    )}
                    <span className="font-mono text-sm font-bold text-white">
                      RouterOS {rel.version}
                    </span>
                    <span
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                        rel.majorBranch === 7
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                          : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400'
                      }`}
                    >
                      v{rel.majorBranch} Stable
                    </span>
                    {rel.releaseDate && (
                      <span className="text-xs text-slate-400">{rel.releaseDate}</span>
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
                  <span className="text-xs text-slate-400 shrink-0">
                    {rel.securityFixesCount > 0 ? `${rel.securityFixesCount} seg. • ` : ''}
                    {rel.allFixesCount} correção(ões)
                  </span>
                </button>

                {isOpen && (
                  <div className="border-t border-slate-800 p-4">
                    <pre className="max-h-96 overflow-auto rounded-xl border border-slate-800 p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap">
                      {rel.changelogRaw || 'Changelog indisponível.'}
                    </pre>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <RouterOsAdvisoryModal
        deviceId={selectedDeviceId}
        onClose={() => setSelectedDeviceId(null)}
      />
    </div>
  );
};
