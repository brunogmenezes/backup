import React, { useEffect, useState } from 'react';
import { X, RefreshCw, HardDrive, MessageSquare, Users } from 'lucide-react';
import { apiFetch } from '../api/client';
import { Company } from '../types';

interface EvolutionGroupItem {
  id: string;
  subject: string;
  size: number | null;
}

interface CompanyModalProps {
  open: boolean;
  company?: Company | null;
  onClose: () => void;
  onSaved: () => void;
}

function generatePassword(len = 14) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789@#%_-';
  let res = '';
  for (let i = 0; i < len; i++) {
    res += chars[Math.floor(Math.random() * chars.length)];
  }
  return res;
}

export const CompanyModal: React.FC<CompanyModalProps> = ({
  open,
  company,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [document, setDocument] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [alertWhatsappId, setAlertWhatsappId] = useState('');
  const [notes, setNotes] = useState('');
  const [createFtpUser, setCreateFtpUser] = useState(true);
  const [ftpUsername, setFtpUsername] = useState('');
  const [ftpPassword, setFtpPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [groups, setGroups] = useState<EvolutionGroupItem[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [groupsError, setGroupsError] = useState('');
  const [groupFilter, setGroupFilter] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setGroupsError('');
    setGroupFilter('');
    if (company) {
      setName(company.name);
      setDocument(company.document || '');
      setContactName(company.contactName || '');
      setContactEmail(company.contactEmail || '');
      setContactPhone(company.contactPhone || '');
      setAlertWhatsappId(company.alertWhatsappId || '');
      setNotes(company.notes || '');
      setCreateFtpUser(true);
      setFtpUsername(company.ftpUsername || '');
      setFtpPassword('');
    } else {
      setName('');
      setDocument('');
      setContactName('');
      setContactEmail('');
      setContactPhone('');
      setAlertWhatsappId('');
      setNotes('');
      setCreateFtpUser(true);
      setFtpUsername('');
      setFtpPassword(generatePassword());
    }
  }, [open, company]);

  if (!open) return null;

  const handleLoadGroups = async () => {
    setLoadingGroups(true);
    setGroupsError('');
    try {
      const list = await apiFetch<EvolutionGroupItem[]>('/evolution/groups');
      setGroups(list);
      if (list.length === 0) {
        setGroupsError('Nenhum grupo encontrado nesta instância.');
      }
    } catch (err) {
      setGroupsError((err as Error).message);
    } finally {
      setLoadingGroups(false);
    }
  };

  const filteredGroups = groups.filter((g) => {
    if (!groupFilter.trim()) return true;
    const q = groupFilter.toLowerCase();
    return g.subject.toLowerCase().includes(q) || g.id.toLowerCase().includes(q);
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name,
        document,
        contactName,
        contactEmail,
        contactPhone,
        alertWhatsappId,
        notes,
        createFtpUser,
        ftpUsername,
        ftpPassword,
      };
      if (company) {
        await apiFetch(`/companies/${company.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiFetch('/companies', {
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
      <div className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
          <h2 className="text-lg font-semibold text-white">
            {company ? 'Editar Empresa' : 'Nova Empresa de Consultoria'}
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

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Nome da Empresa *
              </label>
              <input
                type="text"
                name="comp_title_field"
                autoComplete="new-password"
                data-lpignore="true"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: ACME Telecom Ltda"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                CNPJ / Documento
              </label>
              <input
                type="text"
                name="comp_doc_field"
                autoComplete="off"
                value={document}
                onChange={(e) => setDocument(e.target.value)}
                placeholder="00.000.000/0001-00"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Responsável / Contato
              </label>
              <input
                type="text"
                name="comp_person_field"
                autoComplete="new-password"
                data-lpignore="true"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                placeholder="Nome do responsável de TI"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                E-mail de Contato
              </label>
              <input
                type="text"
                inputMode="email"
                name="comp_mail_field"
                autoComplete="new-password"
                data-lpignore="true"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                placeholder="ti@empresa.com.br"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Telefone / WhatsApp
              </label>
              <input
                type="text"
                name="comp_fone_field"
                autoComplete="new-password"
                data-lpignore="true"
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="(11) 99999-9999"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>
            <div className="sm:col-span-2 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-1.5 text-xs font-medium text-emerald-300">
                  <MessageSquare className="h-3.5 w-3.5" />
                  ID WhatsApp / Grupo Evolution (Alertas da Empresa)
                </label>
                <button
                  type="button"
                  onClick={handleLoadGroups}
                  disabled={loadingGroups}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer"
                >
                  {loadingGroups ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    <Users className="h-3 w-3" />
                  )}
                  {loadingGroups ? 'Buscando grupos...' : 'Buscar Grupos WhatsApp'}
                </button>
              </div>
              <input
                type="text"
                value={alertWhatsappId}
                onChange={(e) => setAlertWhatsappId(e.target.value)}
                placeholder="Ex: 120363012345678901@g.us (grupo) ou 5599981075765 (número)"
                className="w-full rounded-lg border border-emerald-500/30 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white placeholder-slate-500 focus:border-emerald-400 focus:outline-none"
              />
              {groupsError && (
                <p className="text-[11px] text-rose-300">{groupsError}</p>
              )}
              {groups.length > 0 && (
                <div className="rounded-xl border border-emerald-500/25 bg-slate-950/90 p-2.5 space-y-2">
                  <input
                    type="text"
                    value={groupFilter}
                    onChange={(e) => setGroupFilter(e.target.value)}
                    placeholder={`Filtrar entre ${groups.length} grupo(s)...`}
                    className="w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <div className="max-h-36 overflow-y-auto divide-y divide-white/[0.05]">
                    {filteredGroups.map((g) => (
                      <button
                        key={g.id}
                        type="button"
                        onClick={() => {
                          setAlertWhatsappId(g.id);
                          setGroups([]);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs hover:bg-emerald-500/10 rounded transition-colors cursor-pointer"
                      >
                        <span className="font-medium text-white truncate">{g.subject}</span>
                        <span className="font-mono text-[10px] text-slate-400 shrink-0">
                          {g.id}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Destino dos alertas automáticos de backup atrasado/sem fazer, queda de comunicação (offline) e mudanças de cenário via SSH.
              </p>
            </div>
          </div>

          {/* Pure-FTPd Integration Box */}
          <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/20 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-indigo-300">
                <HardDrive className="h-4 w-4" />
                <span className="text-sm font-medium">Conta Pure-FTPd (Backups)</span>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createFtpUser}
                  onChange={(e) => setCreateFtpUser(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-500"
                />
                Provisionar / Sincronizar no Pure-FTPd
              </label>
            </div>

            {createFtpUser && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-end">
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">
                    Usuário FTP (máx. 16 chars)
                  </label>
                  <input
                    type="text"
                    name="comp_ftp_usr"
                    autoComplete="new-password"
                    data-lpignore="true"
                    data-1p-ignore="true"
                    maxLength={16}
                    value={ftpUsername}
                    onChange={(e) => setFtpUsername(e.target.value)}
                    placeholder="Auto (vazio gera automático)"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs text-slate-400">
                    {company ? 'Nova Senha FTP (vazio mantém atual)' : 'Senha FTP'}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      name="comp_ftp_secret"
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      value={ftpPassword}
                      onChange={(e) => setFtpPassword(e.target.value)}
                      placeholder={company ? 'Manter atual' : 'Senha forte'}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-mono text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setFtpPassword(generatePassword())}
                      title="Gerar senha forte"
                      className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 text-slate-300 hover:bg-slate-700 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Observações
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Informações sobre links, SLA, horários de manutenção..."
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
              {saving ? 'Salvando...' : company ? 'Salvar Alterações' : 'Cadastrar Empresa'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
