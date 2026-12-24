import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Building2,
  Plus,
  Search,
  Edit2,
  Trash2,
  ArrowRight,
  Router,
  HardDrive,
} from 'lucide-react';
import { apiFetch } from '../api/client';
import { Company } from '../types';
import { CompanyModal } from '../components/CompanyModal';
import { useConfirm } from '../context/ConfirmContext';

export const CompaniesPage: React.FC = () => {
  const confirm = useConfirm();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Company | null>(null);

  const loadCompanies = async (query = '') => {
    setLoading(true);
    try {
      const res = await apiFetch<Company[]>(
        `/companies${query ? `?search=${encodeURIComponent(query)}` : ''}`
      );
      setCompanies(res);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      loadCompanies(search);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  const handleDelete = async (company: Company) => {
    const confirmed = await confirm({
      title: 'Excluir empresa',
      description:
        'Esta ação removerá permanentemente a empresa, todos os seus dispositivos cadastrados e a conta Pure-FTPd vinculada.',
      targetLabel: company.name,
      targetSublabel: company.ftpUsername ? `Conta FTP: ${company.ftpUsername}` : undefined,
      note: 'Esta operação não pode ser desfeita.',
      confirmLabel: 'Excluir Empresa',
      cancelLabel: 'Cancelar',
      variant: 'danger',
      icon: 'trash',
    });
    if (!confirmed) return;
    await apiFetch(`/companies/${company.id}?deleteFtpUser=true`, {
      method: 'DELETE',
    });
    loadCompanies(search);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Empresas</h1>
          <p className="text-sm text-slate-400">
            Cadastre seus clientes de consultoria e acesse os dispositivos e backups de cada empresa.
          </p>
        </div>
        <button
          onClick={() => {
            setEditing(null);
            setModalOpen(true);
          }}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(34,211,238,0.2)] hover:brightness-110 transition-all cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Nova Empresa
        </button>
      </div>

      {/* Search */}
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-500" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nome, CNPJ ou usuário FTP..."
          className="w-full rounded-xl border border-slate-800 bg-slate-900 py-2.5 pl-10 pr-4 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
        />
      </div>

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-400">Carregando empresas...</div>
      ) : companies.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/50 py-16 text-center">
          <Building2 className="mx-auto mb-3 h-10 w-10 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">Nenhuma empresa encontrada</p>
          <p className="mt-1 text-xs text-slate-500">
            Clique em "Nova Empresa" para cadastrar seu primeiro cliente.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {companies.map((c) => (
            <div
              key={c.id}
              className="glass-panel flex flex-col justify-between rounded-2xl p-5 hover:border-cyan-400/30 transition-all"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-white">{c.name}</h2>
                    {c.document && (
                      <p className="text-xs text-slate-400 mt-0.5">{c.document}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => {
                        setEditing(c);
                        setModalOpen(true);
                      }}
                      title="Editar empresa"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(c)}
                      title="Excluir empresa"
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {(c.contactName || c.contactPhone) && (
                  <p className="mt-3 text-xs text-slate-400">
                    Contato: <span className="text-slate-200">{c.contactName || '—'}</span>
                    {c.contactPhone ? ` • ${c.contactPhone}` : ''}
                  </p>
                )}

                <div className="mt-4 flex flex-wrap gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-xs text-slate-300">
                    <Router className="h-3.5 w-3.5 text-indigo-400" />
                    {c.deviceCount ?? 0} dispositivo(s)
                  </span>
                  {c.ftpUsername && (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-xs font-mono text-cyan-300">
                      <HardDrive className="h-3.5 w-3.5" />
                      {c.ftpUsername}
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-5 pt-4 border-t border-white/[0.06]">
                <Link
                  to={`/companies/${c.id}`}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] py-2 text-xs font-semibold text-slate-200 hover:bg-cyan-500/15 hover:text-cyan-200 hover:border-cyan-400/30 transition-all"
                >
                  Acessar Empresa
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <CompanyModal
        open={modalOpen}
        company={editing}
        onClose={() => setModalOpen(false)}
        onSaved={() => loadCompanies(search)}
      />
    </div>
  );
};
