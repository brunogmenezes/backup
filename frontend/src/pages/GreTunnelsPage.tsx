import React, { useEffect, useState } from 'react';
import {
  Network,
  RefreshCw,
  Plus,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Layers,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { GreSubnetSuggestion, ParsedVpsTunnel } from '../types';
import { useConfirm } from '../context/ConfirmContext';

interface GreListResponse {
  manageEnabled: boolean;
  vpsPublicIp: string;
  interfacesDir: string;
  tunnels: ParsedVpsTunnel[];
}

export const GreTunnelsPage: React.FC = () => {
  const confirm = useConfirm();
  const [data, setData] = useState<GreListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');

  // Quick create standalone tunnel form
  const [interfaceName, setInterfaceName] = useState('');
  const [remotePublicIp, setRemotePublicIp] = useState('');
  const [vpsTunnelIp, setVpsTunnelIp] = useState('');
  const [routes, setRoutes] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [saving, setSaving] = useState(false);

  // IPAM suggestions
  const [ipamSuggestions, setIpamSuggestions] = useState<GreSubnetSuggestion[]>([]);
  const [selectedPoolId, setSelectedPoolId] = useState<number | null>(null);
  const [ipamMask, setIpamMask] = useState<30 | 31 | null>(null);

  const loadSuggestions = async (maskOverride: 30 | 31 | null = ipamMask) => {
    try {
      const qs = maskOverride ? `?mask=${maskOverride}` : '';
      const list = await apiFetch<GreSubnetSuggestion[]>(`/ipam/gre-suggestions${qs}`);
      setIpamSuggestions(list);
      if (list.length > 0) {
        setSelectedPoolId((prev) =>
          prev && list.some((s) => s.prefixId === prev) ? prev : list[0].prefixId
        );
      }
    } catch {
      setIpamSuggestions([]);
    }
  };

  const loadTunnels = async () => {
    setLoading(true);
    try {
      const [res] = await Promise.all([
        apiFetch<GreListResponse>('/gre/tunnels'),
        loadSuggestions(),
      ]);
      setData(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTunnels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    loadSuggestions(ipamMask);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ipamMask]);

  const activeSuggestion =
    ipamSuggestions.find((s) => s.prefixId === selectedPoolId) ||
    ipamSuggestions[0] ||
    null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback('');
    try {
      const res = await apiFetch<{ applied: boolean; filePath: string; output: string }>(
        '/gre/tunnels',
        {
          method: 'POST',
          body: JSON.stringify({
            interfaceName,
            vpsPublicIp: data?.vpsPublicIp || '45.224.128.87',
            remotePublicIp,
            vpsTunnelIp,
            routes,
            companyName,
          }),
        }
      );
      setFeedback(res.applied ? `✅ ${res.output} (${res.filePath})` : res.output);
      if (res.applied) {
        setInterfaceName('');
        setRemotePublicIp('');
        setVpsTunnelIp('');
        setRoutes('');
        setCompanyName('');
      }
      await loadTunnels();
    } catch (err) {
      setFeedback(`❌ ${(err as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (iface: string) => {
    const confirmed = await confirm({
      title: 'Derrubar e remover túnel GRE',
      description:
        'A interface será encerrada na VPS e o arquivo de configuração correspondente será removido.',
      targetLabel: iface,
      targetSublabel: '/etc/network/interfaces.d/',
      note: 'A comunicação privada via túnel GRE com o equipamento remoto será interrompida.',
      confirmLabel: 'Remover Túnel',
      cancelLabel: 'Cancelar',
      variant: 'danger',
      icon: 'network',
    });
    if (!confirmed) {
      return;
    }
    setFeedback('');
    try {
      const res = await apiFetch<{ message: string }>(
        `/gre/tunnels/${encodeURIComponent(iface)}`,
        { method: 'DELETE' }
      );
      setFeedback(`✅ ${res.message}`);
      await loadTunnels();
    } catch (err) {
      setFeedback(`❌ ${(err as Error).message}`);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Túneis GRE na VPS</h1>
          <p className="text-sm text-slate-400">
            Visualize todos os túneis GRE de <code className="text-slate-300">/etc/network/interfaces</code> e gerencie novos túneis automaticamente em <code className="text-slate-300">/etc/network/interfaces.d/</code>.
          </p>
        </div>
        <button
          onClick={loadTunnels}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 cursor-pointer"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          Atualizar Status
        </button>
      </div>

      {feedback && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/30 px-4 py-3 text-sm text-cyan-200">
          {feedback}
        </div>
      )}

      {data && (
        <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            {data.manageEnabled ? (
              <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            ) : (
              <AlertCircle className="h-5 w-5 text-amber-400" />
            )}
            <div>
              <p className="text-sm font-semibold text-white">
                {data.manageEnabled
                  ? 'Provisionamento Automático GRE Ativo na VPS'
                  : 'Modo Somente Leitura / Geração (VPS_GRE_MANAGE_ENABLED=false)'}
              </p>
              <p className="text-xs text-slate-400">
                IP Público VPS: <span className="font-mono text-cyan-300">{data.vpsPublicIp}</span> • Pasta: <span className="font-mono text-slate-300">{data.interfacesDir}</span>
              </p>
            </div>
          </div>
          <span className="rounded-full bg-slate-950 border border-slate-800 px-3 py-1 text-xs font-semibold text-slate-300">
            {data.tunnels.length} túnel(is) detectado(s)
          </span>
        </div>
      )}

      {/* Quick Create Tunnel Form */}
      <form
        onSubmit={handleCreate}
        autoComplete="off"
        className="glass-panel rounded-2xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Network className="h-4 w-4 text-cyan-400" />
            Criar e Subir Novo Túnel GRE na VPS
          </div>
          {activeSuggestion && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-1">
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
              {ipamSuggestions.length > 1 && (
                <select
                  value={activeSuggestion.prefixId}
                  onChange={(e) => setSelectedPoolId(Number(e.target.value))}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-mono text-white focus:border-emerald-500 focus:outline-none"
                >
                  {ipamSuggestions.map((s) => (
                    <option key={s.prefixId} value={s.prefixId}>
                      {s.prefixCidr} ({s.availableBlocks} livres)
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => setVpsTunnelIp(activeSuggestion.vpsTunnelIp)}
                title={`Próxima rede livre em ${activeSuggestion.prefixName}: ${activeSuggestion.subnetCidr} (VPS ${activeSuggestion.vpsTunnelIp} ↔ Remoto ${activeSuggestion.remoteTunnelIp})`}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/20 transition-colors cursor-pointer"
              >
                <Sparkles className="h-3 w-3" />
                <span>
                  IPAM livre: <span className="font-mono">{activeSuggestion.vpsTunnelIp}</span>
                </span>
                <Layers className="h-3 w-3 opacity-80" />
              </button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            required
            maxLength={15}
            value={interfaceName}
            onChange={(e) => setInterfaceName(e.target.value.toLowerCase())}
            placeholder="Interface (ex: bjnet04)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
          />
          <input
            type="text"
            required
            value={remotePublicIp}
            onChange={(e) => setRemotePublicIp(e.target.value)}
            placeholder="IP Público Remoto"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
          />
          <input
            type="text"
            required
            value={vpsTunnelIp}
            onChange={(e) => setVpsTunnelIp(e.target.value)}
            placeholder="IP Túnel VPS (ex: 172.16.196.13/30)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-cyan-500 focus:outline-none"
          />
          <input
            type="text"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="Empresa (comentário)"
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={routes}
            onChange={(e) => setRoutes(e.target.value)}
            placeholder="Rota opcional (ex: 172.16.101.0/29 ou 172.16.10.2/32 via 172.16.201.1)"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-white focus:border-cyan-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 px-5 py-2 text-sm font-semibold text-white hover:bg-cyan-500 disabled:opacity-50 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {saving ? 'Subindo...' : 'Criar e Ativar (ifup)'}
          </button>
        </div>
      </form>

      {/* Tunnels Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-sm text-slate-400">
            Lendo interfaces da VPS...
          </div>
        ) : !data || data.tunnels.length === 0 ? (
          <div className="py-12 text-center text-sm text-slate-400">
            Nenhum túnel GRE encontrado em /etc/network/interfaces ou interfaces.d/.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-950/70 text-xs uppercase text-slate-400">
                <tr>
                  <th className="px-4 py-3">Interface</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">IP Túnel (VPS)</th>
                  <th className="px-4 py-3">IP Remoto (Cliente)</th>
                  <th className="px-4 py-3">Rotas</th>
                  <th className="px-4 py-3">Origem</th>
                  <th className="px-4 py-3 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {data.tunnels.map((t) => (
                  <tr key={`${t.sourceFile}-${t.interfaceName}`} className="hover:bg-slate-800/30">
                    <td className="px-4 py-3 font-mono text-xs font-bold text-white">
                      {t.interfaceName}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        title={t.isUp ? 'Interface UP' : 'Interface DOWN'}
                        className={`inline-block h-2.5 w-2.5 rounded-full ${
                          t.isUp
                            ? 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]'
                            : 'bg-rose-500 shadow-[0_0_10px_rgba(244,63,94,0.9)]'
                        }`}
                      />
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-cyan-300">
                      {t.address || '—'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-200">
                      {t.remoteIp}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                      {t.routes.length > 0 ? t.routes.join(', ') : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          t.managedByNetSolutions
                            ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {t.managedByNetSolutions ? 'NetSolutions' : 'Manual'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {t.managedByNetSolutions ? (
                        <button
                          onClick={() => handleRemove(t.interfaceName)}
                          title="Derrubar e remover túnel"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-600">Protegido</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
