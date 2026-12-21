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
  Users,
  Activity,
  ScrollText,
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
import { AdminView, type AdminSection } from './components/AdminView';
import { PublicShareView } from './components/PublicShareView';
import { InviteAcceptView } from './components/InviteAcceptView';

type AppTab =
  | 'home'
  | 'docs'
  | 'inbox'
  | 'favorites'
  | 'sharing'
  | 'collectors'
  | 'billing'
  | 'trash'
  | 'account'
  | 'hr'
  | 'admin-overview'
  | 'admin-users'
  | 'admin-orgs'
  | 'admin-audit'
  | 'admin-system';

function defaultTabFor(u: UserProfile): AppTab {
  if (u.is_admin) return 'admin-overview';
  if (u.account_type === 'hr') return 'hr';
  return 'home';
}

export default function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)$/);
  const inviteMatch = window.location.pathname.match(/^\/invite\/([^/]+)$/);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AppTab>('home');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');

  const applyUser = useCallback((u: UserProfile, resetTab: boolean) => {
    setUser(u);
    if (resetTab) {
      setTab(defaultTabFor(u));
      setSelectedFolderId(null);
      setGlobalSearch('');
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
    if (shareMatch || inviteMatch) return;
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

  if (inviteMatch) {
    return (
      <InviteAcceptView
        token={inviteMatch[1]}
        onCompleted={() => {
          window.history.replaceState({}, '', '/');
          refreshUser(true);
        }}
      />
    );
  }

  async function handleLogout() {
    await api('/api/v1/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
    setUser(null);
    setTab('home');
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

  const isAdmin = user.is_admin;
  const isHr = !isAdmin && user.account_type === 'hr';

  // Unified sidebar theme & navigation items per workspace role
  const theme = isAdmin
    ? {
        badge: 'ADMIN',
        badgeCls: 'bg-amber-500/20 text-amber-300 border border-amber-400/30',
        logoCls: 'bg-amber-500/20 text-amber-300',
        activeCls: 'bg-amber-500/20 text-amber-300',
        avatarCls: 'bg-amber-100 text-amber-900 hover:bg-amber-200',
        barCls: 'bg-amber-400',
      }
    : isHr
      ? {
          badge: 'PORTAIL RH',
          badgeCls: 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/30',
          logoCls: 'bg-indigo-500/20 text-indigo-300',
          activeCls: 'bg-indigo-600/30 text-indigo-200',
          avatarCls: 'bg-indigo-100 text-indigo-900 hover:bg-indigo-200',
          barCls: 'bg-indigo-400',
        }
      : {
          badge: 'SALARIÉ',
          badgeCls: 'bg-teal-500/20 text-teal-300 border border-teal-400/30',
          logoCls: 'bg-teal-500/20 text-teal-300',
          activeCls: 'bg-teal-600/20 text-teal-300',
          avatarCls: 'bg-teal-100 text-teal-800 hover:bg-teal-200',
          barCls: 'bg-teal-400',
        };

  const navItems: { id: AppTab; label: string; icon: typeof FolderLock; badge?: number }[] = isAdmin
    ? [
        { id: 'admin-overview', label: 'Tableau de bord', icon: LayoutDashboard },
        { id: 'admin-users', label: 'Utilisateurs', icon: Users },
        { id: 'admin-orgs', label: 'Organisations RH', icon: Building2 },
        { id: 'admin-audit', label: 'Journal & Intégrité', icon: ScrollText },
        { id: 'admin-system', label: 'Système & Worker', icon: Activity },
        { id: 'account', label: 'Mon compte', icon: Settings },
      ]
    : isHr
      ? [
          { id: 'hr', label: 'Portail RH', icon: Building2 },
          { id: 'docs', label: 'Documents sources', icon: FileStack },
          { id: 'sharing', label: 'Partages', icon: Share2 },
          { id: 'account', label: 'Mon compte', icon: Settings },
        ]
      : [
          { id: 'home', label: 'Vue d’ensemble', icon: LayoutDashboard },
          { id: 'docs', label: 'Mes documents', icon: FolderLock },
          { id: 'inbox', label: 'Réceptions', icon: Inbox, badge: user.pending_acks },
          { id: 'favorites', label: 'Favoris', icon: Star },
          { id: 'sharing', label: 'Partages et envois', icon: Share2 },
          { id: 'collectors', label: 'Collecte automatique', icon: Webhook },
          { id: 'billing', label: 'Abonnements', icon: CreditCard },
          { id: 'trash', label: 'Corbeille', icon: Trash2 },
          { id: 'account', label: 'Mon compte', icon: Settings },
        ];

  const quotaPct = Math.min(100, Math.round((user.used_bytes / Math.max(1, user.quota_bytes)) * 100));
  const activeOrgName = isHr ? user.organizations[0]?.name : undefined;

  function navigate(next: AppTab) {
    setTab(next);
    if (next !== 'docs') setSelectedFolderId(null);
    setMobileMenuOpen(false);
  }

  const adminSectionMap: Record<string, AdminSection> = {
    'admin-overview': 'overview',
    'admin-users': 'users',
    'admin-orgs': 'orgs',
    'admin-audit': 'audit',
    'admin-system': 'system',
  };

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Mobile drawer backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-slate-900/50 z-30 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Unified fixed left sidebar for ALL workspaces (Salarié, RH, Admin) */}
      <aside
        className={`fixed inset-y-0 left-0 w-60 bg-slate-900 text-slate-200 flex flex-col px-4 py-6 z-40 transition-transform lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between px-2 mb-6">
          <div className="flex items-center gap-2.5 font-bold text-white">
            <span className={`p-1.5 rounded-lg ${theme.logoCls}`}>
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

        {(isAdmin || isHr) && (
          <div className="px-2 mb-5 space-y-1.5">
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full ${theme.badgeCls}`}>
                {theme.badge}
              </span>
            </div>
            {activeOrgName && (
              <p className="text-xs font-medium text-indigo-200/80 truncate">{activeOrgName}</p>
            )}
          </div>
        )}

        <nav className="flex-1 overflow-y-auto space-y-1">
          {navItems.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              type="button"
              onClick={() => navigate(id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                tab === id
                  ? theme.activeCls
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{label}</span>
              </span>
              {badge !== undefined && badge > 0 && (
                <span className="inline-flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-teal-500 text-white text-[10px] font-bold">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="pt-4 mt-4 border-t border-slate-800 space-y-4">
          {!isAdmin && (
            <div className="px-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Stockage utilisé</span>
                <span>{quotaPct}%</span>
              </div>
              <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                <div className={`h-full rounded-full transition-all ${theme.barCls}`} style={{ width: `${quotaPct}%` }} />
              </div>
              <p className="text-[11px] text-slate-400">
                {formatBytes(user.used_bytes)} sur {formatBytes(user.quota_bytes)}
              </p>
            </div>
          )}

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

            {!isAdmin ? (
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={globalSearch}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGlobalSearch(val);
                    if (val.trim() && tab !== 'docs' && tab !== 'favorites' && tab !== 'trash') {
                      setTab('docs');
                    }
                  }}
                  placeholder="Rechercher un document, un émetteur…"
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-100 text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:ring-2 focus:ring-teal-500 focus:bg-white transition"
                />
              </div>
            ) : (
              <p className="text-sm font-semibold text-slate-700">Console d’administration Docusave</p>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-500">{user.email}</span>
            <button
              type="button"
              onClick={() => navigate('account')}
              title="Mon compte & sécurité"
              className={`w-10 h-10 rounded-full font-bold text-sm grid place-items-center transition ${theme.avatarCls}`}
            >
              {(user.full_name || user.email).charAt(0).toUpperCase()}
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 space-y-4">
          {verifyMsg && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{verifyMsg}</div>
          )}

          {isAdmin && tab in adminSectionMap && <AdminView section={adminSectionMap[tab]} />}

          {!isAdmin && !isHr && tab === 'home' && (
            <EmployeeHomeView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              onOpenFolder={(folderId) => {
                setSelectedFolderId(folderId);
                setTab('docs');
              }}
              onViewAllDocs={() => {
                setSelectedFolderId(null);
                setTab('docs');
              }}
            />
          )}

          {!isAdmin && isHr && tab === 'hr' && <HrOrgView onRefreshUser={() => refreshUser(false)} />}

          {!isAdmin && tab === 'docs' && (
            <VaultView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              embedded
              viewMode="all"
              initialFolderId={selectedFolderId}
              externalQuery={globalSearch}
            />
          )}

          {!isAdmin && !isHr && tab === 'inbox' && (
            <EmployeeInboxView user={user} onRefreshUser={() => refreshUser(false)} />
          )}

          {!isAdmin && !isHr && tab === 'favorites' && (
            <VaultView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              embedded
              viewMode="fav"
              externalQuery={globalSearch}
            />
          )}

          {!isAdmin && !isHr && tab === 'trash' && (
            <VaultView
              user={user}
              onRefreshUser={() => refreshUser(false)}
              embedded
              viewMode="trash"
              externalQuery={globalSearch}
            />
          )}

          {!isAdmin && tab === 'sharing' && <SharingView user={user} />}
          {!isAdmin && !isHr && tab === 'collectors' && <CollectorsView />}
          {!isAdmin && !isHr && tab === 'billing' && <BillingView />}
          {tab === 'account' && <AccountAuditView user={user} onRefreshUser={() => refreshUser(false)} />}
        </main>
      </div>
    </div>
  );
}
