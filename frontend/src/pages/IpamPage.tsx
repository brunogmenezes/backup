import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Layers,
  Plus,
  Search,
  Edit2,
  Trash2,
  RefreshCw,
  Check,
  Copy,
  Grid3X3,
  List,
  Network,
  Building2,
  X,
  Download,
  Sparkles,
  FileText,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import {
  Company,
  IpamAllocation,
  IpamBlockCell,
  IpamPrefixDetail,
  IpamPrefixSummary,
  IpamRole,
  IpamStatus,
} from '../types';
import { useConfirm } from '../context/ConfirmContext';

const ROLE_LABELS: Record<IpamRole, string> = {
  gre: 'Túnel GRE',
  p2p: 'Ponto-a-Ponto',
  management: 'Gestão',
  loopback: 'Loopback',
  clients: 'Clientes',
  other: 'Outro',
};

const ROLE_BADGE_CLASS: Record<IpamRole, string> = {
  gre: 'border-cyan-500/30 bg-cyan-500/10 text-cyan-400',
  p2p: 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400',
  management: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  loopback: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  clients: 'border-violet-500/30 bg-violet-500/10 text-violet-400',
  other: 'border-slate-500/30 bg-slate-500/10 text-slate-400',
};

const STATUS_LABELS: Record<IpamStatus, string> = {
  active: 'Em Uso',
  reserved: 'Reservado',
  deprecated: 'Descontinuado',
};

function utilizationBarColor(pct: number): string {
  if (pct >= 90) return 'bg-rose-500';
  if (pct >= 70) return 'bg-amber-500';
  return 'bg-emerald-500';
}

function previewPairFromCidr(cidr: string): { vps: string; remote: string } | null {
  const m = cidr.trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(30|31)$/);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((p) => p < 0 || p > 255)) return null;
  const mask = Number(m[5]);
  const base =
    mask === 30 ? parts[3] - (parts[3] % 4) : parts[3] - (parts[3] % 2);
  if (mask === 30) {
    return {
      vps: `${parts[0]}.${parts[1]}.${parts[2]}.${base + 1}/30`,
      remote: `${parts[0]}.${parts[1]}.${parts[2]}.${base + 2}/30`,
    };
  }
  return {
    vps: `${parts[0]}.${parts[1]}.${parts[2]}.${base}/31`,
    remote: `${parts[0]}.${parts[1]}.${parts[2]}.${base + 1}/31`,
  };
}

export const IpamPage: React.FC = () => {
  const confirm = useConfirm();

  const [prefixes, setPrefixes] = useState<IpamPrefixSummary[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedPrefixId, setSelectedPrefixId] = useState<number | null>(null);
  const [detail, setDetail] = useState<IpamPrefixDetail | null>(null);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'table'>('grid');
  const [gridMaskOverride, setGridMaskOverride] = useState<number | null>(null);
  const [showFreeGaps, setShowFreeGaps] = useState(true);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [syncingVps, setSyncingVps] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [copiedText, setCopiedText] = useState('');

  // Prefix modal state
  const [prefixModalOpen, setPrefixModalOpen] = useState(false);
  const [editingPrefix, setEditingPrefix] = useState<IpamPrefixSummary | null>(null);
  const [pCidr, setPCidr] = useState('');
  const [pName, setPName] = useState('');
  const [pRole, setPRole] = useState<IpamRole>('gre');
  const [pDefaultMask, setPDefaultMask] = useState(30);
  const [pCompanyId, setPCompanyId] = useState<string>('');
  const [pVlan, setPVlan] = useState('');
  const [pDescription, setPDescription] = useState('');
  const [pSaving, setPSaving] = useState(false);
  const [pError, setPError] = useState('');

  // Allocation modal state
  const [allocModalOpen, setAllocModalOpen] = useState(false);
  const [editingAlloc, setEditingAlloc] = useState<IpamAllocation | null>(null);
  const [aCidr, setACidr] = useState('');
  const [aStatus, setAStatus] = useState<IpamStatus>('active');
  const [aLabel, setALabel] = useState('');
  const [aCompanyId, setACompanyId] = useState<string>('');
  const [aGreIface, setAGreIface] = useState('');
  const [aNotes, setANotes] = useState('');
  const [aSaving, setASaving] = useState(false);
  const [aError, setAError] = useState('');

  const loadPrefixes = useCallback(async () => {
    setLoadingList(true);
    try {
      const params = new URLSearchParams();
      if (roleFilter !== 'all') params.set('role', roleFilter);
      if (search.trim()) params.set('search', search.trim());
      const qs = params.toString();
      const [prefixList, companyList] = await Promise.all([
        apiFetch<IpamPrefixSummary[]>(`/ipam/prefixes${qs ? `?${qs}` : ''}`),
        apiFetch<Company[]>('/companies'),
      ]);
      setPrefixes(prefixList);
      setCompanies(companyList);
      setSelectedPrefixId((prev) => {
        if (prev && prefixList.some((p) => p.id === prev)) return prev;
        return prefixList[0]?.id ?? null;
      });
    } finally {
      setLoadingList(false);
    }
  }, [roleFilter, search]);

  const loadDetail = useCallback(
    async (prefixId: number, mask?: number | null) => {
      setLoadingDetail(true);
      try {
        const qs = mask ? `?mask=${mask}` : '';
        const res = await apiFetch<IpamPrefixDetail>(`/ipam/prefixes/${prefixId}${qs}`);
        setDetail(res);
      } finally {
        setLoadingDetail(false);
      }
    },
    []
  );

  useEffect(() => {
    const t = setTimeout(() => {
      loadPrefixes();
    }, 150);
    return () => clearTimeout(t);
  }, [loadPrefixes]);

  useEffect(() => {
    if (selectedPrefixId) {
      loadDetail(selectedPrefixId, gridMaskOverride);
    } else {
      setDetail(null);
    }
  }, [selectedPrefixId, gridMaskOverride, loadDetail]);

  const handleCopy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedText(text);
    setTimeout(() => setCopiedText(''), 1800);
  };

  // --- Prefix CRUD ---
  const openCreatePrefix = () => {
    setEditingPrefix(null);
    setPCidr('');
    setPName('');
    setPRole('gre');
    setPDefaultMask(30);
    setPCompanyId('');
    setPVlan('');
    setPDescription('');
    setPError('');
    setPrefixModalOpen(true);
  };

  const openEditPrefix = (p: IpamPrefixSummary) => {
    setEditingPrefix(p);
    setPCidr(p.cidr);
    setPName(p.name);
    setPRole(p.role);
    setPDefaultMask(p.defaultSubnetMask);
    setPCompanyId(p.companyId ? String(p.companyId) : '');
    setPVlan(p.vlan || '');
    setPDescription(p.description || '');
    setPError('');
    setPrefixModalOpen(true);
  };

  const handleSavePrefix = async (e: React.FormEvent) => {
    e.preventDefault();
    setPSaving(true);
    setPError('');
    try {
      const payload = {
        cidr: pCidr.trim(),
        name: pName.trim(),
        role: pRole,
        defaultSubnetMask: Number(pDefaultMask),
        companyId: pCompanyId ? Number(pCompanyId) : null,
        vlan: pVlan.trim(),
        description: pDescription.trim(),
      };
      let savedId: number | null = null;
      if (editingPrefix) {
        const res = await apiFetch<IpamPrefixDetail>(`/ipam/prefixes/${editingPrefix.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        savedId = res.prefix.id;
      } else {
        const res = await apiFetch<IpamPrefixDetail>('/ipam/prefixes', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        savedId = res.prefix.id;
      }
      setPrefixModalOpen(false);
      await loadPrefixes();
      if (savedId) {
        setGridMaskOverride(null);
        setSelectedPrefixId(savedId);
        await loadDetail(savedId, null);
      }
    } catch (err) {
      setPError((err as Error).message);
    } finally {
      setPSaving(false);
    }
  };

  const handleDeletePrefix = async (p: IpamPrefixSummary) => {
    const ok = await confirm({
      title: 'Excluir rede / prefixo IPAM',
      description:
        'A rede e todas as documentações de alocações manuais vinculadas a ela serão removidas do IPAM.',
      targetLabel: `${p.cidr} — ${p.name}`,
      targetSublabel: `${p.allocationCount} alocação(ões) registrada(s)`,
      note: 'Os túneis GRE ativos na VPS e nos equipamentos não serão alterados.',
      confirmLabel: 'Excluir Rede',
      cancelLabel: 'Cancelar',
      variant: 'danger',
      icon: 'trash',
    });
    if (!ok) return;
    await apiFetch(`/ipam/prefixes/${p.id}`, { method: 'DELETE' });
    await loadPrefixes();
  };

  // --- Allocation CRUD ---
  const openCreateAllocation = (prefillCidr?: string, prefillFromAuto?: IpamAllocation) => {
    if (!detail) return;
    setEditingAlloc(null);
    setACidr(
      prefillFromAuto?.cidr ||
        prefillCidr ||
        detail.prefix.nextAvailable?.subnetCidr ||
        ''
    );
    setAStatus(prefillFromAuto?.status || 'active');
    setALabel(prefillFromAuto?.label || '');
    setACompanyId(prefillFromAuto?.companyId ? String(prefillFromAuto.companyId) : '');
    setAGreIface(prefillFromAuto?.greInterface || '');
    setANotes(prefillFromAuto?.notes || '');
    setAError('');
    setAllocModalOpen(true);
  };

  const openEditAllocation = (alloc: IpamAllocation) => {
    if (alloc.id === null) {
      // Auto-detected from Device/VPS: open modal pre-filled to persist & customize docs
      openCreateAllocation(alloc.cidr, alloc);
      return;
    }
    setEditingAlloc(alloc);
    setACidr(alloc.cidr);
    setAStatus(alloc.status);
    setALabel(alloc.label);
    setACompanyId(alloc.companyId ? String(alloc.companyId) : '');
    setAGreIface(alloc.greInterface || '');
    setANotes(alloc.notes || '');
    setAError('');
    setAllocModalOpen(true);
  };

  const handleSaveAllocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setASaving(true);
    setAError('');
    try {
      const payload = {
        prefixId: detail.prefix.id,
        cidr: aCidr.trim(),
        status: aStatus,
        label: aLabel.trim(),
        companyId: aCompanyId ? Number(aCompanyId) : null,
        greInterface: aGreIface.trim().toLowerCase(),
        notes: aNotes.trim(),
      };
      if (editingAlloc?.id) {
        await apiFetch(`/ipam/allocations/${editingAlloc.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/ipam/allocations', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setAllocModalOpen(false);
      await Promise.all([loadPrefixes(), loadDetail(detail.prefix.id, gridMaskOverride)]);
    } catch (err) {
      setAError((err as Error).message);
    } finally {
      setASaving(false);
    }
  };

  const handleDeleteAllocation = async (alloc: IpamAllocation) => {
    if (!alloc.id || !detail) return;
    const ok = await confirm({
      title: 'Liberar sub-rede / IP no IPAM',
      description:
        'Esta alocação será removida e o bloco voltará a ficar disponível para novos túneis ou alocações.',
      targetLabel: `${alloc.cidr} — ${alloc.label}`,
      targetSublabel: alloc.greInterface ? `Interface GRE: ${alloc.greInterface}` : undefined,
      note: 'A remoção libera apenas o registro no IPAM (não derruba túneis configurados na VPS).',
      confirmLabel: 'Liberar Bloco',
      cancelLabel: 'Cancelar',
      variant: 'danger',
      icon: 'trash',
    });
    if (!ok) return;
    await apiFetch(`/ipam/allocations/${alloc.id}`, { method: 'DELETE' });
    await Promise.all([loadPrefixes(), loadDetail(detail.prefix.id, gridMaskOverride)]);
  };

  const handleSyncDiscovered = async () => {
    setSyncingVps(true);
    setFeedback('');
    try {
      const res = await apiFetch<{
        createdPrefixes?: number;
        imported: number;
        skipped: number;
      }>('/ipam/sync-discovered', { method: 'POST' });
      const created = res.createdPrefixes ?? 0;
      if (created > 0 || res.imported > 0) {
        const parts: string[] = [];
        if (created > 0) parts.push(`${created} rede(s) (/24+) criada(s) automaticamente`);
        if (res.imported > 0) parts.push(`${res.imported} túnel(is)/rota(s) documentado(s)`);
        setFeedback(`Sincronização concluída: ${parts.join(' e ')}.`);
      } else {
        setFeedback(
          'Todos os túneis GRE e rotas dos equipamentos/VPS já estão documentados no IPAM.'
        );
      }
      await loadPrefixes();
      if (selectedPrefixId) {
        await loadDetail(selectedPrefixId, gridMaskOverride);
      }
    } catch (err) {
      setFeedback(`Erro ao sincronizar: ${(err as Error).message}`);
    } finally {
      setSyncingVps(false);
    }
  };

  // KPI calculations
  const kpis = useMemo(() => {
    const totalPrefixes = prefixes.length;
    const totalAllocations = prefixes.reduce((acc, p) => acc + p.allocationCount, 0);
    const totalFreeGreBlocks = prefixes
      .filter((p) => p.role === 'gre' || p.role === 'p2p')
      .reduce((acc, p) => acc + (p.nextAvailable?.availableBlocks ?? 0), 0);
    const avgUtil =
      totalPrefixes > 0
        ? Math.round(
            (prefixes.reduce((acc, p) => acc + p.utilizationPercent, 0) / totalPrefixes) * 10
          ) / 10
        : 0;
    return { totalPrefixes, totalAllocations, totalFreeGreBlocks, avgUtil };
  }, [prefixes]);

  // Combined ordered rows (allocations + free gaps) for NetBox-style table view
  const combinedRows = useMemo(() => {
    if (!detail) return [];
    type Row =
      | { kind: 'alloc'; sortKey: number; data: IpamAllocation }
      | { kind: 'gap'; sortKey: number; data: IpamPrefixDetail['gaps'][number] };

    const rows: Row[] = detail.allocations.map((a) => ({
      kind: 'alloc',
      sortKey: a.networkInt,
      data: a,
    }));
    if (showFreeGaps) {
      for (const g of detail.gaps) {
        rows.push({ kind: 'gap', sortKey: g.startInt, data: g });
      }
    }
    rows.sort((a, b) => a.sortKey - b.sortKey);
    return rows;
  }, [detail, showFreeGaps]);

  const allocPairPreview = useMemo(() => previewPairFromCidr(aCidr), [aCidr]);

  const handleCellClick = (cell: IpamBlockCell) => {
    if (cell.state === 'free') {
      openCreateAllocation(cell.cidr);
    } else if (cell.allocation) {
      openEditAllocation(cell.allocation);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white flex items-center gap-2.5">
            <Layers className="h-6 w-6 text-indigo-400" />
            IPAM & Documentação de Redes
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Cadastre blocos CIDR, acompanhe a ocupação em tempo real e forneça sub-redes livres automaticamente nos túneis GRE.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={handleSyncDiscovered}
            disabled={syncingVps}
            title="Sincroniza túneis GRE e rotas dos equipamentos/VPS no IPAM, criando automaticamente no mínimo o /24 de cada rede"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Download className={`h-3.5 w-3.5 ${syncingVps ? 'animate-pulse' : ''}`} />
            {syncingVps ? 'Sincronizando...' : 'Sincronizar Túneis e Rotas'}
          </button>

          <button
            onClick={openCreatePrefix}
            className="ns-btn-accent inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Nova Rede / Prefixo
          </button>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-300">
          <span>{feedback}</span>
          <button
            onClick={() => setFeedback('')}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-400">Redes / Prefixos</p>
          <p className="mt-1.5 text-2xl font-bold text-white">{kpis.totalPrefixes}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">Blocos CIDR documentados</p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-400">Alocações Ativas</p>
          <p className="mt-1.5 text-2xl font-bold text-white">{kpis.totalAllocations}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">IPAM + Dispositivos + VPS</p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-400">Blocos GRE / P2P Livres</p>
          <p className="mt-1.5 text-2xl font-bold text-emerald-400">
            {kpis.totalFreeGreBlocks}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">Prontos para novos túneis</p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs font-medium text-slate-400">Ocupação Média</p>
          <p className="mt-1.5 text-2xl font-bold text-white">{kpis.avgUtil}%</p>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all ${utilizationBarColor(kpis.avgUtil)}`}
              style={{ width: `${Math.min(100, kpis.avgUtil)}%` }}
            />
          </div>
        </div>
      </div>

      {/* Main NetBox Master-Detail Workspace */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Prefixes List */}
        <div className="xl:col-span-4 space-y-3">
          <div className="glass-panel rounded-2xl p-4 space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar CIDR, nome, VLAN ou empresa..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { key: 'all', label: 'Todas' },
                { key: 'gre', label: 'GRE' },
                { key: 'p2p', label: 'P2P' },
                { key: 'management', label: 'Gestão' },
                { key: 'loopback', label: 'Loopback' },
                { key: 'clients', label: 'Clientes' },
              ].map((item) => (
                <button
                  key={item.key}
                  onClick={() => setRoleFilter(item.key)}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-medium border transition-colors cursor-pointer ${
                    roleFilter === item.key
                      ? 'ns-nav-active'
                      : 'border-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {loadingList ? (
            <div className="glass-panel rounded-2xl p-8 text-center text-xs text-slate-400">
              Carregando redes...
            </div>
          ) : prefixes.length === 0 ? (
            <div className="glass-panel rounded-2xl border-dashed p-8 text-center space-y-3">
              <Layers className="mx-auto h-9 w-9 text-slate-500 opacity-70" />
              <div>
                <p className="text-sm font-semibold text-white">Nenhuma rede cadastrada</p>
                <p className="mt-1 text-xs text-slate-400">
                  Cadastre um bloco como <code className="text-indigo-400">172.16.204.0/24</code> para
                  gerenciar os IPs livres e automatizar a documentação dos túneis GRE.
                </p>
              </div>
              <button
                onClick={openCreatePrefix}
                className="ns-btn-accent inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Cadastrar Primeira Rede
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {prefixes.map((p) => {
                const isSelected = p.id === selectedPrefixId;
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      setGridMaskOverride(null);
                      setSelectedPrefixId(p.id);
                    }}
                    className={`glass-panel rounded-2xl p-4 transition-all cursor-pointer ${
                      isSelected
                        ? 'ring-2 ring-indigo-500/60 border-indigo-500/40'
                        : 'hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-bold text-white">
                            {p.cidr}
                          </span>
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${ROLE_BADGE_CLASS[p.role]}`}
                          >
                            {ROLE_LABELS[p.role]}
                          </span>
                          {p.vlan && (
                            <span className="rounded-md border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                              {p.vlan}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs font-medium text-slate-300 truncate">
                          {p.name}
                        </p>
                        {p.companyName && (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <Building2 className="h-3 w-3" />
                            {p.companyName}
                          </p>
                        )}
                      </div>

                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          onClick={() => openEditPrefix(p)}
                          title="Editar rede"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => handleDeletePrefix(p)}
                          title="Excluir rede"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Utilization Bar */}
                    <div className="mt-3">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-400">
                          {p.usedIps}/{p.totalIps} IPs ({p.allocationCount} uso
                          {p.allocationCount === 1 ? '' : 's'})
                        </span>
                        <span className="font-mono font-semibold text-slate-200">
                          {p.utilizationPercent}%
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className={`h-full rounded-full transition-all ${utilizationBarColor(
                            p.utilizationPercent
                          )}`}
                          style={{ width: `${Math.min(100, p.utilizationPercent)}%` }}
                        />
                      </div>
                    </div>

                    {/* Next available badge */}
                    <div className="mt-2.5 flex items-center justify-between text-[11px]">
                      {p.nextAvailable ? (
                        <span className="text-emerald-400 font-mono">
                          Próx. /{p.nextAvailable.mask}: {p.nextAvailable.subnetCidr}
                        </span>
                      ) : (
                        <span className="text-rose-400 font-medium">Bloco esgotado</span>
                      )}
                      {p.nextAvailable && (
                        <span className="text-slate-500">
                          {p.nextAvailable.availableBlocks} livre(s)
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Detailed Prefix Inspector */}
        <div className="xl:col-span-8">
          {!selectedPrefixId || (!detail && !loadingDetail) ? (
            <div className="glass-panel rounded-2xl p-12 text-center text-sm text-slate-400">
              Selecione uma rede à esquerda para visualizar o mapa de ocupação e a documentação de IPs.
            </div>
          ) : loadingDetail && !detail ? (
            <div className="glass-panel rounded-2xl p-12 text-center text-sm text-slate-400">
              Calculando ocupação da rede...
            </div>
          ) : detail ? (
            <div className="glass-panel rounded-2xl overflow-hidden">
              {/* Prefix Detail Header */}
              <div className="border-b border-slate-800 p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="font-mono text-xl font-bold text-white">
                        {detail.prefix.cidr}
                      </h2>
                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${ROLE_BADGE_CLASS[detail.prefix.role]}`}
                      >
                        {ROLE_LABELS[detail.prefix.role]}
                      </span>
                      <span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                        Padrão /{detail.prefix.defaultSubnetMask}
                      </span>
                      {detail.prefix.vlan && (
                        <span className="rounded-md border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                          {detail.prefix.vlan}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm font-medium text-slate-200">
                      {detail.prefix.name}
                      {detail.prefix.companyName ? ` • ${detail.prefix.companyName}` : ''}
                    </p>
                    <p className="mt-0.5 font-mono text-xs text-slate-400">
                      Faixa: {detail.prefix.networkIp} — {detail.prefix.broadcastIp} ({detail.prefix.totalIps} endereços • {detail.prefix.availableIps} livres)
                    </p>
                    {detail.prefix.description && (
                      <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-400">
                        <FileText className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>{detail.prefix.description}</span>
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => loadDetail(detail.prefix.id, gridMaskOverride)}
                      title="Recalcular ocupação"
                      className="rounded-xl border border-slate-700 bg-slate-900 p-2 text-slate-300 hover:bg-slate-800 cursor-pointer"
                    >
                      <RefreshCw className={`h-4 w-4 ${loadingDetail ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      onClick={() => openCreateAllocation()}
                      className="ns-btn-accent inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Alocar Sub-rede / IP
                    </button>
                  </div>
                </div>

                {/* Next Available Callout */}
                {detail.prefix.nextAvailable ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                      <div className="text-xs">
                        <span className="font-semibold text-emerald-300">
                          Próximo bloco /{detail.prefix.nextAvailable.mask} livre:{' '}
                        </span>
                        <span className="font-mono font-bold text-white">
                          {detail.prefix.nextAvailable.subnetCidr}
                        </span>
                        {detail.prefix.nextAvailable.remoteTunnelIp && (
                          <span className="ml-2 font-mono text-slate-300">
                            (VPS {detail.prefix.nextAvailable.vpsTunnelIp} ↔ Remoto{' '}
                            {detail.prefix.nextAvailable.remoteTunnelIp})
                          </span>
                        )}
                        <span className="ml-2 text-slate-400">
                          • {detail.prefix.nextAvailable.availableBlocks} bloco(s) disponível(is)
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleCopy(detail.prefix.nextAvailable!.vpsTunnelIp)
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                      >
                        {copiedText === detail.prefix.nextAvailable.vpsTunnelIp ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        Copiar IP VPS
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          openCreateAllocation(detail.prefix.nextAvailable!.subnetCidr)
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        Alocar Agora
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
                    Nenhum bloco /{detail.gridMask} livre disponível nesta rede.
                  </div>
                )}

                {/* Sub-tabs & Grid Controls */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => setViewMode('grid')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        viewMode === 'grid'
                          ? 'ns-nav-active'
                          : 'border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <Grid3X3 className="h-3.5 w-3.5" />
                      Mapa de Blocos
                    </button>
                    <button
                      onClick={() => setViewMode('table')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        viewMode === 'table'
                          ? 'ns-nav-active'
                          : 'border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <List className="h-3.5 w-3.5" />
                      Alocações & Documentação ({detail.allocations.length})
                    </button>
                  </div>

                  <div className="flex items-center gap-2.5 text-xs">
                    {viewMode === 'grid' ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-400">Visualizar em:</span>
                        {[29, 30, 31, 32]
                          .filter((m) => m >= detail.prefix.prefixLen)
                          .map((mask) => (
                            <button
                              key={mask}
                              onClick={() => setGridMaskOverride(mask)}
                              className={`rounded-md border px-2 py-1 font-mono text-[11px] font-medium cursor-pointer ${
                                detail.gridMask === mask
                                  ? 'ns-nav-active'
                                  : 'border-slate-800 text-slate-400 hover:text-white'
                              }`}
                            >
                              /{mask}
                            </button>
                          ))}
                      </div>
                    ) : (
                      <label className="inline-flex items-center gap-2 text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={showFreeGaps}
                          onChange={(e) => setShowFreeGaps(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-slate-600"
                        />
                        Mostrar faixas livres
                      </label>
                    )}
                  </div>
                </div>
              </div>

              {/* View 1: NetBox Visual Block Map */}
              {viewMode === 'grid' ? (
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                    <div className="flex flex-wrap items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-xs bg-emerald-500/25 border border-emerald-500/50" />
                        Livre (clique para alocar)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-xs bg-indigo-500/30 border border-indigo-500/60" />
                        Em Uso (IPAM / GRE)
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-xs bg-amber-500/30 border border-amber-500/60" />
                        Reservado
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-xs bg-slate-500/25 border border-slate-500/50" />
                        Descontinuado
                      </span>
                    </div>
                    {detail.gridTruncated && (
                      <span className="text-amber-400">
                        Exibindo os primeiros 256 blocos /{detail.gridMask}
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
                    {detail.gridBlocks.map((cell) => {
                      const isFree = cell.state === 'free';
                      const isReserved = cell.state === 'reserved';
                      const isDeprecated = cell.state === 'deprecated';
                      const cellStyle = isFree
                        ? 'border-emerald-500/25 bg-emerald-500/[0.06] hover:border-emerald-500/60 hover:bg-emerald-500/15'
                        : isReserved
                          ? 'border-amber-500/35 bg-amber-500/10 hover:border-amber-500/60'
                          : isDeprecated
                            ? 'border-slate-700 bg-slate-800/40 opacity-70'
                            : 'border-indigo-500/35 bg-indigo-500/10 hover:border-indigo-500/60';

                      const titleText = cell.allocation
                        ? `${cell.allocation.cidr} • ${cell.allocation.label}${
                            cell.allocation.companyName ? ` (${cell.allocation.companyName})` : ''
                          }${cell.remoteTunnelIp ? ` | VPS: ${cell.vpsTunnelIp} ↔ Remoto: ${cell.remoteTunnelIp}` : ''}`
                        : `Livre: ${cell.cidr} (VPS: ${cell.vpsTunnelIp}${
                            cell.remoteTunnelIp ? ` ↔ Remoto: ${cell.remoteTunnelIp}` : ''
                          }) — Clique para alocar`;

                      return (
                        <button
                          key={cell.cidr}
                          type="button"
                          title={titleText}
                          onClick={() => handleCellClick(cell)}
                          className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${cellStyle}`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-mono text-[11px] font-bold text-white truncate">
                              {cell.cidr}
                            </span>
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                isFree
                                  ? 'bg-emerald-400'
                                  : isReserved
                                    ? 'bg-amber-400'
                                    : isDeprecated
                                      ? 'bg-slate-500'
                                      : 'bg-indigo-400'
                              }`}
                            />
                          </div>
                          {cell.allocation ? (
                            <p className="mt-1 text-[11px] font-medium text-slate-200 truncate">
                              {cell.allocation.label}
                            </p>
                          ) : (
                            <p className="mt-1 text-[10px] text-emerald-400 font-medium">
                              Disponível
                            </p>
                          )}
                          <p className="mt-0.5 font-mono text-[10px] text-slate-400 truncate">
                            {cell.remoteTunnelIp
                              ? `${cell.vpsTunnelIp.split('/')[0]} ↔ ${cell.remoteTunnelIp.split('/')[0]}`
                              : cell.vpsTunnelIp}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                /* View 2: NetBox Table View (Allocations + Available Spaces) */
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Sub-rede / IPs</th>
                        <th className="px-4 py-3 font-semibold">Status</th>
                        <th className="px-4 py-3 font-semibold">Identificação & Documentação</th>
                        <th className="px-4 py-3 font-semibold">Empresa / Origem</th>
                        <th className="px-4 py-3 text-right font-semibold">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {combinedRows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                            Nenhuma alocação registrada nesta rede.
                          </td>
                        </tr>
                      ) : (
                        combinedRows.map((row, idx) => {
                          if (row.kind === 'gap') {
                            const g = row.data;
                            return (
                              <tr
                                key={`gap-${g.startInt}-${idx}`}
                                className="bg-emerald-500/[0.04] hover:bg-emerald-500/[0.08] transition-colors"
                              >
                                <td className="px-4 py-2.5 font-mono text-emerald-400">
                                  {g.startIp} — {g.endIp}
                                </td>
                                <td className="px-4 py-2.5">
                                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                                    Disponível
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-slate-300">
                                  {g.size} IP(s) livre(s)
                                  {g.availableBlocks > 0 && (
                                    <span className="ml-1.5 text-slate-400">
                                      ({g.availableBlocks} bloco(s) /{detail.gridMask})
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-slate-500">—</td>
                                <td className="px-4 py-2.5 text-right">
                                  {g.firstBlockCidr && (
                                    <button
                                      onClick={() => openCreateAllocation(g.firstBlockCidr!)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-400 hover:bg-emerald-500/20 cursor-pointer"
                                    >
                                      <Plus className="h-3 w-3" />
                                      Alocar {g.firstBlockCidr}
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          }

                          const a = row.data;
                          return (
                            <tr
                              key={`alloc-${a.id ?? a.cidr}-${idx}`}
                              className="hover:bg-slate-800/30 transition-colors"
                            >
                              <td className="px-4 py-3">
                                <div className="font-mono font-bold text-white">{a.cidr}</div>
                                {a.remoteTunnelIp && (
                                  <div className="mt-0.5 font-mono text-[10px] text-slate-400">
                                    VPS: {a.vpsTunnelIp.split('/')[0]} ↔ Rem:{' '}
                                    {a.remoteTunnelIp.split('/')[0]}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <span
                                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                    a.status === 'active'
                                      ? 'border-indigo-500/30 bg-indigo-500/10 text-indigo-400'
                                      : a.status === 'reserved'
                                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                                        : 'border-slate-700 bg-slate-800 text-slate-400'
                                  }`}
                                >
                                  {STATUS_LABELS[a.status]}
                                </span>
                              </td>
                              <td className="px-4 py-3">
                                <div className="font-medium text-slate-100">{a.label}</div>
                                {a.notes && (
                                  <div className="mt-0.5 text-[11px] text-slate-400">
                                    {a.notes}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <div className="space-y-1">
                                  {a.companyName && (
                                    <div className="inline-flex items-center gap-1 text-slate-200">
                                      <Building2 className="h-3 w-3 text-slate-400" />
                                      {a.companyName}
                                    </div>
                                  )}
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {a.greInterface && (
                                      <span className="inline-flex items-center gap-1 rounded-md border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] text-cyan-400">
                                        <Network className="h-2.5 w-2.5" />
                                        {a.greInterface}
                                      </span>
                                    )}
                                    <span className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400">
                                      {a.source === 'ipam'
                                        ? 'IPAM'
                                        : a.source === 'device'
                                          ? 'Dispositivo GRE'
                                          : 'VPS Interfaces'}
                                    </span>
                                  </div>
                                </div>
                              </td>
                              <td className="px-4 py-3 text-right">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    onClick={() => openEditAllocation(a)}
                                    title={a.id ? 'Editar documentação' : 'Documentar no IPAM'}
                                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                                  >
                                    <Edit2 className="h-3.5 w-3.5" />
                                  </button>
                                  {a.id !== null && (
                                    <button
                                      onClick={() => handleDeleteAllocation(a)}
                                      title="Liberar bloco"
                                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/10 hover:text-rose-400 cursor-pointer"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </div>
      </div>

      {/* Modal: Criar / Editar Rede (Prefixo) */}
      {prefixModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <h3 className="text-base font-semibold text-white">
                {editingPrefix ? 'Editar Rede / Prefixo' : 'Cadastrar Nova Rede / Prefixo'}
              </h3>
              <button
                onClick={() => setPrefixModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSavePrefix} autoComplete="off" className="p-6 space-y-4">
              {pError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {pError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Rede CIDR *
                  </label>
                  <input
                    type="text"
                    required
                    value={pCidr}
                    onChange={(e) => setPCidr(e.target.value)}
                    placeholder="Ex: 172.16.0.0/24"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Nome / Identificação *
                  </label>
                  <input
                    type="text"
                    required
                    value={pName}
                    onChange={(e) => setPName(e.target.value)}
                    placeholder="Ex: Pool Túneis GRE Clientes"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Finalidade (Role)
                  </label>
                  <select
                    value={pRole}
                    onChange={(e) => setPRole(e.target.value as IpamRole)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="gre">Túnel GRE (Sugestão automática)</option>
                    <option value="p2p">Ponto-a-Ponto (P2P)</option>
                    <option value="management">Gestão / Gerência</option>
                    <option value="loopback">Loopback</option>
                    <option value="clients">Clientes / Blocos</option>
                    <option value="other">Outro</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Sub-rede Padrão de Alocação
                  </label>
                  <select
                    value={pDefaultMask}
                    onChange={(e) => setPDefaultMask(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value={30}>/30 (2 IPs úteis — padrão GRE)</option>
                    <option value={31}>/31 (2 IPs — ponto-a-ponto RFC 3021)</option>
                    <option value={29}>/29 (6 IPs úteis)</option>
                    <option value={32}>/32 (IP único / Loopback)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Empresa (opcional)
                  </label>
                  <select
                    value={pCompanyId}
                    onChange={(e) => setPCompanyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">Global / Infraestrutura VPS</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    VLAN (opcional)
                  </label>
                  <input
                    type="text"
                    value={pVlan}
                    onChange={(e) => setPVlan(e.target.value)}
                    placeholder="Ex: VLAN 100"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Descrição / Documentação
                </label>
                <textarea
                  rows={2}
                  value={pDescription}
                  onChange={(e) => setPDescription(e.target.value)}
                  placeholder="Documentação da faixa, roteamento, POP, observações..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setPrefixModalOpen(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={pSaving}
                  className="ns-btn-accent rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {pSaving
                    ? 'Salvando...'
                    : editingPrefix
                      ? 'Salvar Alterações'
                      : 'Cadastrar Rede'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Alocar / Editar Sub-rede ou IP */}
      {allocModalOpen && detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <div>
                <h3 className="text-base font-semibold text-white">
                  {editingAlloc ? 'Editar Alocação' : 'Alocar Sub-rede / IP'}
                </h3>
                <p className="font-mono text-xs text-slate-400">
                  Rede pai: {detail.prefix.cidr} ({detail.prefix.name})
                </p>
              </div>
              <button
                onClick={() => setAllocModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAllocation} autoComplete="off" className="p-6 space-y-4">
              {aError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
                  {aError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-300">
                      Sub-rede / IP (CIDR) *
                    </label>
                    {detail.prefix.nextAvailable && !editingAlloc && (
                      <button
                        type="button"
                        onClick={() =>
                          setACidr(detail.prefix.nextAvailable!.subnetCidr)
                        }
                        className="text-[11px] font-medium text-emerald-400 hover:underline cursor-pointer"
                      >
                        Usar próximo livre
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    required
                    value={aCidr}
                    onChange={(e) => setACidr(e.target.value)}
                    placeholder="Ex: 172.16.0.0/30"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Status
                  </label>
                  <select
                    value={aStatus}
                    onChange={(e) => setAStatus(e.target.value as IpamStatus)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="active">Em Uso (Indisponível)</option>
                    <option value="reserved">Reservado (Indisponível)</option>
                    <option value="deprecated">Descontinuado</option>
                  </select>
                </div>
              </div>

              {allocPairPreview && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2 font-mono text-xs text-slate-300">
                  Par ponto-a-ponto: <span className="text-white">{allocPairPreview.vps}</span> (VPS) ↔{' '}
                  <span className="text-white">{allocPairPreview.remote}</span> (Remoto)
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Identificação / Uso *
                </label>
                <input
                  type="text"
                  required
                  value={aLabel}
                  onChange={(e) => setALabel(e.target.value)}
                  placeholder="Ex: GRE bjnet04 — CCR Borda Matriz"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Empresa (opcional)
                  </label>
                  <select
                    value={aCompanyId}
                    onChange={(e) => setACompanyId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                  >
                    <option value="">Sem vínculo de empresa</option>
                    {companies.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Interface GRE (opcional)
                  </label>
                  <input
                    type="text"
                    maxLength={32}
                    value={aGreIface}
                    onChange={(e) => setAGreIface(e.target.value.toLowerCase())}
                    placeholder="Ex: bjnet04"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Documentação / Observações
                </label>
                <textarea
                  rows={2}
                  value={aNotes}
                  onChange={(e) => setANotes(e.target.value)}
                  placeholder="Detalhes técnicos, ASN, porta, circuito, observações..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={() => setAllocModalOpen(false)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={aSaving}
                  className="ns-btn-accent rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {aSaving
                    ? 'Salvando...'
                    : editingAlloc
                      ? 'Salvar Alterações'
                      : 'Salvar Alocação'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
