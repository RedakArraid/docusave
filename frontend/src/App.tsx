import { useCallback, useEffect, useState } from 'react';
import {
  ShieldCheck,
  FolderLock,
  Share2,
  Building2,
  CreditCard,
  Webhook,
  Settings,
  LogOut,
  FileStack,
  LayoutDashboard,
  Inbox,
  Star,
  Trash2,
  Search,
  Menu,
  X,
} from 'lucide-react';
import { api, formatBytes } from './lib/api';
import type { UserProfile } from './lib/types';
import { AuthView } from './components/AuthView';
import { VaultView } from './components/VaultView';
import { EmployeeHomeView } from './components/EmployeeHomeView';
import { EmployeeInboxView } from './components/EmployeeInboxView';
import { SharingView } from './components/SharingView';
import { HrOrgView } from './components/HrOrgView';
import { BillingView } from './components/BillingView';
import { CollectorsView } from './components/CollectorsView';
import { AccountAuditView } from './components/AccountAuditView';
import { PublicShareView } from './components/PublicShareView';

type HrTab = 'hr' | 'vault' | 'sharing' | 'account';
type EmployeeTab =
  | 'home'
  | 'docs'
  | 'inbox'
  | 'favorites'
  | 'sharing'
  | 'collectors'
  | 'billing'
  | 'trash'
  | 'account';

const HR_NAV: { id: HrTab; label: string; icon: typeof FolderLock }[] = [
  { id: 'hr', label: 'Portail RH', icon: Building2 },
  { id: 'vault', label: 'Documents sources', icon: FileStack },
  { id: 'sharing', label: 'Partages', icon: Share2 },
  { id: 'account', label: 'Sécurité & Audit', icon: Settings },
];

export default function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)$/);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [hrTab, setHrTab] = useState<HrTab>('hr');
  const [empTab, setEmpTab] = useState<EmployeeTab>('home');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');

  const applyUser = useCallback((u: UserProfile, resetTab: boolean) => {
    setUser(u);
    if (resetTab) {
      if (u.account_type === 'hr') {
        setHrTab('hr');
      } else {
        setEmpTab('home');
        setSelectedFolderId(null);
        setGlobalSearch('');
      }
    }
  }, []);

  const refreshUser = useCallback(async (resetTab = false) => {
    try {
      const me = await api<UserProfile>('/api/v1/auth/me');
      applyUser(me, resetTab);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [applyUser]);

  useEffect(() => {
    if (shareMatch) return;
    const verifyToken = new URLSearchParams(window.location.search).get('verify');
    if (verifyToken) {
      api('/api/v1/auth/verify-email', { method: 'POST', body: JSON.stringify({ token: verifyToken }) }, false)
        .then(() => setVerifyMsg('Votre adresse e-mail a été confirmée avec succès.'))
        .catch(() => setVerifyMsg('Jeton de vérification invalide ou expiré.'))
        .finally(() => {
          window.history.replaceState({}, '', '/');
          refreshUser(true);
        });
    } else {
      refreshUser(true);
    }
  }, [refreshUser]);

  if (shareMatch) {
    return <PublicShareView token={shareMatch[1]} />;
  }

  async function handleLogout() {
    await api('/api/v1/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
    setUser(null);
    setHrTab('hr');
    setEmpTab('home');
    setSelectedFolderId(null);
    setGlobalSearch('');
    setMobileMenuOpen(false);
  }

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Chargement de Docusave…</div>;
  }

  if (!user) {
    return <AuthView onAuthenticated={(u) => applyUser(u, true)} />;
  }

  // ---------------------------------------------------------------------------
  // HR / Entreprise Portal (unchanged dark slate/indigo top-bar layout)
  // ---------------------------------------------------------------------------
  if (user.account_type === 'hr') {
    const activeOrgName = user.organizations[0]?.name;
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="sticky top-0 z-30 border-b bg-slate-900 text-white border-slate-800">
          <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5 font-bold min-w-0">
              <ShieldCheck className="w-6 h-6 shrink-0 text-indigo-400" />
              <span>Docusave</span>
              <span className="text-[10px] font-bold tracking-wide px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 whitespace-nowrap">
                PORTAIL RH
              </span>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700 whitespace-nowrap">
                {user.market_code}
              </span>
              {activeOrgName && (
                <span className="hidden lg:inline text-xs font-medium text-indigo-200/80 truncate max-w-[180px]">
                  · {activeOrgName}
                </span>
              )}
            </div>

            <nav className="hidden md:flex items-center gap-1">
              {HR_NAV.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  onClick={() => setHrTab(id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                    hrTab === id ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {label}
                </button>
              ))}
            </nav>

            <div className="flex items-center gap-3">
              <span className="hidden sm:inline text-xs text-slate-300">{user.email}</span>
              <button
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-700 text-slate-200 hover:bg-slate-800 transition"
              >
                <LogOut className="w-3.5 h-3.5" /> Sortir
              </button>
            </div>
          </div>
          <div className="md:hidden flex overflow-x-auto gap-1 px-4 pb-2">
            {HR_NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setHrTab(id)}
                className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                  hrTab === id ? 'bg-indigo-600 text-white' : 'text-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5" /> {label}
              </button>
            ))}
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6 space-y-4">
          {verifyMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{verifyMsg}</div>
          )}
          {hrTab === 'hr' && <HrOrgView onRefreshUser={() => refreshUser(false)} />}
          {hrTab === 'vault' && <VaultView user={user} onRefreshUser={() => refreshUser(false)} />}
          {hrTab === 'sharing' && <SharingView user={user} />}
          {hrTab === 'account' && <AccountAuditView user={user} onRefreshUser={() => refreshUser(false)} />}
        </main>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Salarié / Particulier: Classic V1 fixed left-sidebar layout with V2 palette
  // ---------------------------------------------------------------------------
  const empNav: { id: EmployeeTab; label: string; icon: typeof FolderLock; badge?: number }[] = [
    { id: 'home', label: 'Vue d’ensemble', icon: LayoutDashboard },
    { id: 'docs', label: 'Mes documents', icon: FolderLock },
    { id: 'inbox', label: 'Réceptions', icon: Inbox, badge: user.pending_acks },
    { id: 'favorites', label: 'Favoris', icon: Star },
    { id: 'sharing', label: 'Partages et envois', icon: Share2 },
    { id: 'collectors', label: 'Collecte automatique', icon: Webhook },
    { id: 'billing', label: 'Abonnements', icon: CreditCard },
    { id: 'trash', label: 'Corbeille', icon: Trash2 },
    { id: 'account', label: 'Sécurité & Audit', icon: Settings },
  ];

  const quotaPct = Math.min(100, Math.round((user.used_bytes / Math.max(1, user.quota_bytes)) * 100));

  function navigateEmp(next: EmployeeTab) {
    setEmpTab(next);
    if (next !== 'docs') {
      setSelectedFolderId(null);
    }
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Mobile drawer backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Fixed left vertical sidebar (classic V1 disposition, V2 slate/teal colors) */}
      <aside
        className={`fixed inset-y-0 left-0 w-60 bg-slate-900 text-slate-200 flex flex-col px-4 py-6 z-40 transition-transform lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-2 mb-7">
          <div className="flex items-center gap-2.5 font-bold text-white">
            <span className="p-1.5 rounded-lg bg-teal-500/20 text-teal-300">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <span className="text-lg tracking-tight">Docusave</span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            aria-label="Fermer le menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-2 mb-5 flex items-center gap-2">
          <span className="text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 border border-teal-400/30">
            SALARIÉ
          </span>
          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
            {user.market_code}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto space-y-1">
          {empNav.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              type="button"
              onClick={() => navigateEmp(id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                empTab === id
                  ? 'bg-teal-600/20 text-teal-300'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </span>
              {badge !== undefined && badge > 0 && (
                <span className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="pt-4 mt-4 border-t border-slate-800 space-y-4">
          <div className="px-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Stockage utilisé</span>
              <span>{quotaPct}%</span>
            </div>
            <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
              <div className="h-full bg-teal-400 rounded-full transition-all" style={{ width: `${quotaPct}%` }} />
            </div>
            <p className="text-[11px] text-slate-400">
              {formatBytes(user.used_bytes)} sur {formatBytes(user.quota_bytes)}
            </p>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-sm font-medium text-slate-300 hover:bg-slate-800 hover:text-white transition"
          >
            <LogOut className="w-4 h-4" /> Déconnexion
          </button>
        </div>
      </aside>

      {/* Right Workspace */}
      <div className="lg:pl-60 min-h-screen flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 h-16 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 hover:bg-slate-100"
              aria-label="Ouvrir le menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => {
                  const val = e.target.value;
                  setGlobalSearch(val);
                  if (empTab === 'home' && val.trim()) {
                    setEmpTab('docs');
                  }
                }}
                placeholder="Rechercher un document, un émetteur…"
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-teal-500 focus:bg-white transition"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-500">{user.email}</span>
            <button
              type="button"
              onClick={() => navigateEmp('account')}
              title="Mon compte & sécurité"
              className="w-10 h-10 rounded-full bg-teal-100 text-teal-800 font-bold text-sm grid place-items-center hover:bg-teal-200 transition"
            >
              {(user.full_name || user.email).charAt(0).toUpperCase()}
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 space-y-4">
          {verifyMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{verifyMsg}</div>
          )}

          {empTab === 'home' && (
            <EmployeeHomeView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              onOpenFolder={(folderId) => {
                setSelectedFolderId(folderId);
                setEmpTab('docs');
              }}
              onViewAllDocs={() => {
                setSelectedFolderId(null);
                setEmpTab('docs');
              }}
            />
          )}

          {empTab === 'docs' && (
            <VaultView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              embedded
              viewMode="all"
              initialFolderId={selectedFolderId}
              externalQuery={globalSearch}
            />
          )}

          {empTab === 'inbox' && (
            <EmployeeInboxView user={user} onRefreshUser={() => refreshUser(false)} />
          )}

          {empTab === 'favorites' && (
            <VaultView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              embedded
              viewMode="fav"
              externalQuery={globalSearch}
            />
          )}

          {empTab === 'trash' && (
            <VaultView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              embedded
              viewMode="trash"
              externalQuery={globalSearch}
            />
          )}

          {empTab === 'sharing' && <SharingView user={user} />}
          {empTab === 'collectors' && <CollectorsView />}
          {empTab === 'billing' && <BillingView />}
          {empTab === 'account' && <AccountAuditView user={user} onRefreshUser={() => refreshUser(false)} />}
        </main>
      </div>
    </div>
  );
}
