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
  Layers,
  ShieldAlert,
  MessageSquare,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ThemePicker } from './ThemePicker';

const navItems = [
  { to: '/', label: 'Painel Geral', icon: LayoutDashboard, end: true },
  { to: '/companies', label: 'Empresas', icon: Building2, end: false },
  { to: '/gre', label: 'Túneis GRE (VPS)', icon: Network, end: false },
  { to: '/ipam', label: 'IPAM & Redes', icon: Layers, end: false },
  { to: '/routeros', label: 'RouterOS & CVEs', icon: ShieldAlert, end: false },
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
    <div className="ns-sidebar flex h-full flex-col border-r">
      <div className="flex items-center gap-3 px-5 py-5 border-b border-slate-800">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl ns-nav-active border">
          <Server className="h-4 w-4" />
        </div>
        <div>
          <h1 className="text-sm font-bold tracking-tight text-white">NetSolutions</h1>
          <p className="text-[11px] text-slate-400">Consultoria & Backups</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4 overflow-y-auto">
        <p className="px-3 pb-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
          Menu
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
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium border transition-colors ${
                  isActive
                    ? 'ns-nav-active'
                    : 'text-slate-400 border-transparent hover:bg-slate-800/40 hover:text-white'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {item.label}
            </NavLink>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-3.5 space-y-3">
        <ThemePicker />

        <div className="rounded-xl bg-slate-950/60 p-3 border border-slate-800">
          <p className="text-xs font-semibold text-white truncate">{user?.name}</p>
          <p className="text-[11px] text-slate-400 truncate mt-0.5">{user?.email}</p>
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10px] font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/25">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {user?.twoFactorEnabled ? '2FA Google Ativo' : '2FA Pendente'}
          </div>
        </div>

        <button
          onClick={handleLogout}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 px-3 py-2 text-xs font-medium text-slate-400 hover:bg-rose-500/10 hover:text-rose-400 hover:border-rose-500/30 transition-colors cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          Encerrar Sessão
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block lg:w-64 lg:shrink-0 sticky top-0 h-screen">
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 w-64 max-w-[82vw]">{SidebarContent}</div>
          <button
            onClick={() => setMobileOpen(false)}
            className="relative z-10 m-3 h-10 w-10 rounded-xl bg-slate-900 text-slate-300 flex items-center justify-center border border-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="ns-sidebar flex items-center justify-between border-b px-4 py-3 lg:hidden">
          <div className="flex items-center gap-2">
            <Server className="h-5 w-5 text-indigo-400" />
            <span className="font-bold text-sm text-white">NetSolutions</span>
          </div>
          <button
            onClick={() => setMobileOpen(true)}
            className="rounded-lg border border-slate-800 p-2 text-slate-300"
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
