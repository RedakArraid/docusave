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
} from 'lucide-react';
import { api } from './lib/api';
import type { UserProfile } from './lib/types';
import { AuthView } from './components/AuthView';
import { VaultView } from './components/VaultView';
import { SharingView } from './components/SharingView';
import { HrOrgView } from './components/HrOrgView';
import { BillingView } from './components/BillingView';
import { CollectorsView } from './components/CollectorsView';
import { AccountAuditView } from './components/AccountAuditView';
import { PublicShareView } from './components/PublicShareView';

type Tab = 'vault' | 'sharing' | 'hr' | 'collectors' | 'billing' | 'account';

interface NavItem {
  id: Tab;
  label: string;
  icon: typeof FolderLock;
  badge?: number;
}

function getNavForUser(user: UserProfile): NavItem[] {
  if (user.account_type === 'hr') {
    return [
      { id: 'hr', label: 'Portail RH', icon: Building2 },
      { id: 'vault', label: 'Documents sources', icon: FileStack },
      { id: 'sharing', label: 'Partages', icon: Share2 },
      { id: 'account', label: 'Sécurité & Audit', icon: Settings },
    ];
  }
  return [
    { id: 'vault', label: 'Mes documents', icon: FolderLock },
    { id: 'sharing', label: 'Réceptions & Partages', icon: Share2, badge: user.pending_acks },
    { id: 'collectors', label: 'Collecte API', icon: Webhook },
    { id: 'billing', label: 'Offres', icon: CreditCard },
    { id: 'account', label: 'Sécurité & Audit', icon: Settings },
  ];
}

export default function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)$/);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('vault');
  const [verifyMsg, setVerifyMsg] = useState('');

  const applyUser = useCallback((u: UserProfile, resetTab: boolean) => {
    setUser(u);
    if (resetTab) {
      setTab(u.account_type === 'hr' ? 'hr' : 'vault');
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
    setTab('vault');
  }

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Chargement de Docusave…</div>;
  }

  if (!user) {
    return <AuthView onAuthenticated={(u) => applyUser(u, true)} />;
  }

  const isHr = user.account_type === 'hr';
  const nav = getNavForUser(user);
  const activeOrgName = user.organizations[0]?.name;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header
        className={`sticky top-0 z-30 border-b ${
          isHr
            ? 'bg-slate-900 text-white border-slate-800'
            : 'bg-white text-slate-900 border-slate-200'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 font-bold min-w-0">
            <ShieldCheck className={`w-6 h-6 shrink-0 ${isHr ? 'text-indigo-400' : 'text-teal-700'}`} />
            <span>Docusave</span>
            {isHr ? (
              <span className="text-[10px] font-bold tracking-wide px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-200 border border-indigo-400/40 whitespace-nowrap">
                PORTAIL RH
              </span>
            ) : (
              <span className="text-[10px] font-bold tracking-wide px-2 py-0.5 rounded-full bg-teal-50 text-teal-800 border border-teal-200 whitespace-nowrap">
                SALARIÉ
              </span>
            )}
            <span
              className={`text-[10px] font-semibold px-2 py-0.5 rounded-full whitespace-nowrap ${
                isHr
                  ? 'bg-slate-800 text-slate-300 border border-slate-700'
                  : 'bg-slate-100 text-slate-600 border border-slate-200'
              }`}
            >
              {user.market_code}
            </span>
            {isHr && activeOrgName && (
              <span className="hidden lg:inline text-xs font-medium text-indigo-200/80 truncate max-w-[180px]">
                · {activeOrgName}
              </span>
            )}
          </div>

          <nav className="hidden md:flex items-center gap-1">
            {nav.map(({ id, label, icon: Icon, badge }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition whitespace-nowrap ${
                  tab === id
                    ? isHr
                      ? 'bg-indigo-600 text-white'
                      : 'bg-teal-50 text-teal-800'
                    : isHr
                      ? 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
                {badge !== undefined && badge > 0 && (
                  <span className="ml-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                    {badge}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <span className={`hidden sm:inline text-xs ${isHr ? 'text-slate-300' : 'text-slate-500'}`}>
              {user.email}
            </span>
            <button
              onClick={handleLogout}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition ${
                isHr
                  ? 'border-slate-700 text-slate-200 hover:bg-slate-800'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-100'
              }`}
            >
              <LogOut className="w-3.5 h-3.5" /> Sortir
            </button>
          </div>
        </div>
        <div className="md:hidden flex overflow-x-auto gap-1 px-4 pb-2">
          {nav.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                tab === id
                  ? isHr
                    ? 'bg-indigo-600 text-white'
                    : 'bg-teal-50 text-teal-800'
                  : isHr
                    ? 'text-slate-300'
                    : 'text-slate-600'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
              {badge !== undefined && badge > 0 && (
                <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-amber-500 text-white text-[10px] font-bold">
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-6 space-y-4">
        {verifyMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{verifyMsg}</div>
        )}
        {tab === 'vault' && <VaultView user={user} onRefreshUser={() => refreshUser(false)} />}
        {tab === 'sharing' && <SharingView user={user} />}
        {tab === 'hr' && isHr && <HrOrgView onRefreshUser={() => refreshUser(false)} />}
        {tab === 'collectors' && !isHr && <CollectorsView />}
        {tab === 'billing' && !isHr && <BillingView />}
        {tab === 'account' && <AccountAuditView user={user} onRefreshUser={() => refreshUser(false)} />}
      </main>
    </div>
  );
}
