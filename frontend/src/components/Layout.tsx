import React, { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Building2,
  HardDrive,
  LayoutDashboard,
  LogOut,
  Menu,
  ShieldCheck,
  X,
  Server,
  Network,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const navItems = [
  { to: '/', label: 'Painel Geral', icon: LayoutDashboard, end: true },
  { to: '/companies', label: 'Empresas', icon: Building2, end: false },
  { to: '/gre', label: 'Túneis GRE (VPS)', icon: Network, end: false },
  { to: '/pureftp', label: 'Pure-FTPd & Backups', icon: HardDrive, end: false },
  { to: '/evolution', label: 'Evolution (Alertas)', icon: MessageSquare, end: false },
  { to: '/security', label: 'Segurança & 2FA', icon: ShieldCheck, end: false },
];

export const Layout: React.FC = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#070c18]/90 backdrop-blur-xl border-r border-white/[0.06]">
      <div className="flex items-center gap-3 px-5 py-5 border-b border-white/[0.06]">
        <div className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/20 via-indigo-500/20 to-indigo-600/30 border border-cyan-400/30 text-cyan-300 shadow-[0_0_20px_rgba(34,211,238,0.15)]">
          <Server className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-sm font-bold tracking-wide text-white flex items-center gap-1.5">
            NetSolutions
            <span className="h-1.5 w-1.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.9)]" />
          </h1>
          <p className="text-[11px] text-slate-400 tracking-tight">NOC • Infra & Backups</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-5">
        <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
          Navegação
        </p>
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-all ${
                  isActive
                    ? 'bg-gradient-to-r from-cyan-500/15 via-indigo-500/15 to-transparent text-white border border-cyan-400/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                    : 'text-slate-400 border border-transparent hover:bg-white/[0.03] hover:text-slate-100'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  {isActive && (
                    <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r-full bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
                  )}
                  <Icon
                    className={`h-4 w-4 shrink-0 transition-colors ${
                      isActive ? 'text-cyan-300' : 'text-slate-500 group-hover:text-slate-300'
                    }`}
                  />
                  {item.label}
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-white/[0.06] p-4">
        <div className="mb-3 rounded-xl bg-white/[0.025] p-3 border border-white/[0.06]">
          <p className="text-xs font-semibold text-white truncate">{user?.name}</p>
          <p className="text-[11px] text-slate-400 truncate mt-0.5">{user?.email}</p>
          <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium bg-emerald-500/10 text-emerald-300 border border-emerald-500/25">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            {user?.twoFactorEnabled ? '2FA Google Ativo' : '2FA Pendente'}
          </div>
        </div>
        <button
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2 text-xs font-medium text-slate-400 hover:bg-rose-500/10 hover:text-rose-300 hover:border-rose-500/30 transition-all cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          Encerrar Sessão
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[80vw]">{SidebarContent}</div>
          <button
            onClick={() => setMobileOpen(false)}
            className="relative z-10 m-3 h-10 w-10 rounded-xl bg-slate-900 text-slate-300 flex items-center justify-center border border-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex items-center justify-between border-b border-white/[0.06] bg-[#070c18]/85 backdrop-blur-md px-4 py-3 lg:hidden">
          <div className="flex items-center gap-2">
            <Server className="h-5 w-5 text-cyan-400" />
            <span className="font-bold text-sm text-white">NetSolutions</span>
          </div>
          <button
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/5"
          >
            <Menu className="h-5 w-5" />
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};
