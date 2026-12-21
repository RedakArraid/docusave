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

const NAV: { id: Tab; label: string; icon: typeof FolderLock }[] = [
  { id: 'vault', label: 'Mes documents', icon: FolderLock },
  { id: 'sharing', label: 'Partages', icon: Share2 },
  { id: 'hr', label: 'Espace RH', icon: Building2 },
  { id: 'collectors', label: 'Collecte API', icon: Webhook },
  { id: 'billing', label: 'Offres', icon: CreditCard },
  { id: 'account', label: 'Sécurité & Audit', icon: Settings },
];

export default function App() {
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)$/);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('vault');
  const [verifyMsg, setVerifyMsg] = useState('');

  const refreshUser = useCallback(async () => {
    try {
      const me = await api<UserProfile>('/api/v1/auth/me');
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (shareMatch) return;
    const verifyToken = new URLSearchParams(window.location.search).get('verify');
    if (verifyToken) {
      api('/api/v1/auth/verify-email', { method: 'POST', body: JSON.stringify({ token: verifyToken }) }, false)
        .then(() => setVerifyMsg('Votre adresse e-mail a été confirmée avec succès.'))
        .catch(() => setVerifyMsg('Jeton de vérification invalide ou expiré.'))
        .finally(() => {
          window.history.replaceState({}, '', '/');
          refreshUser();
        });
    } else {
      refreshUser();
    }
  }, [refreshUser]);

  if (shareMatch) {
    return <PublicShareView token={shareMatch[1]} />;
  }

  async function handleLogout() {
    await api('/api/v1/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
    setUser(null);
  }

  if (loading) {
    return <div className="min-h-screen flex items-center justify-center text-slate-400 text-sm">Chargement de Docusave…</div>;
  }

  if (!user) {
    return <AuthView onAuthenticated={setUser} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-slate-900 font-bold">
            <ShieldCheck className="w-6 h-6 text-teal-700" />
            <span>Docusave</span>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
              {user.market_code}
            </span>
          </div>

          <nav className="hidden md:flex items-center gap-1">
            {NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition ${
                  tab === id ? 'bg-teal-50 text-teal-800' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-3">
            <span className="hidden sm:inline text-xs text-slate-500">{user.email}</span>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700"
            >
              <LogOut className="w-3.5 h-3.5" /> Sortir
            </button>
          </div>
        </div>
        <div className="md:hidden flex overflow-x-auto gap-1 px-4 pb-2">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
                tab === id ? 'bg-teal-50 text-teal-800' : 'text-slate-600'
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
        {tab === 'vault' && <VaultView user={user} onRefreshUser={refreshUser} />}
        {tab === 'sharing' && <SharingView user={user} />}
        {tab === 'hr' && <HrOrgView onRefreshUser={refreshUser} />}
        {tab === 'collectors' && <CollectorsView />}
        {tab === 'billing' && <BillingView />}
        {tab === 'account' && <AccountAuditView user={user} onRefreshUser={refreshUser} />}
      </main>
    </div>
  );
}
