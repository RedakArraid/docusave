import { useEffect, useState } from 'react';
import { ShieldCheck, KeyRound, CheckCircle2, FileJson, LogOut, Mail } from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { AuditEventItem, Paginated, SessionItem, UserProfile } from '../lib/types';

export function AccountAuditView({ user, onRefreshUser }: { user: UserProfile; onRefreshUser: () => void }) {
  const isPersonal = !user.is_admin && user.account_type !== 'hr';
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [events, setEvents] = useState<AuditEventItem[]>([]);
  const [totpSecret, setTotpSecret] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [chainResult, setChainResult] = useState<{ valid: boolean; total_entries: number; head_hash: string } | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadAll() {
    const s = await api<SessionItem[]>('/api/v1/auth/sessions');
    setSessions(s);
    if (!isPersonal) {
      const e = await api<Paginated<AuditEventItem>>('/api/v1/audit/events?page_size=20');
      setEvents(e.items);
    }
  }

  useEffect(() => { loadAll(); }, [isPersonal]);

  async function handleSetupTotp() {
    setErr('');
    const res = await api<{ secret: string }>('/api/v1/auth/totp/setup', { method: 'POST', body: '{}' });
    setTotpSecret(res.secret);
  }

  async function handleEnableTotp() {
    setErr(''); setMsg('');
    try {
      const res = await api<{ backup_codes: string[] }>('/api/v1/auth/totp/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode }),
      });
      setBackupCodes(res.backup_codes);
      setTotpSecret('');
      setTotpCode('');
      setMsg('Double authentification activée.');
      onRefreshUser();
      loadAll();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Code invalide');
    }
  }

  async function handleRequestVerify() {
    await api('/api/v1/auth/request-verify', { method: 'POST', body: '{}' });
    setMsg('Un e-mail de vérification vient de vous être envoyé.');
  }

  async function handleVerifyChain() {
    const res = await api<{ valid: boolean; total_entries: number; head_hash: string }>('/api/v1/audit/verify-chain');
    setChainResult(res);
  }

  async function handleDownloadSignedReport() {
    const report = await api<Record<string, unknown>>('/api/v1/audit/signed-report');
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'docusave-audit-signe-ed25519.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleRevokeSession(id: string) {
    await api(`/api/v1/auth/sessions/${id}`, { method: 'DELETE' });
    loadAll();
  }

  return (
    <div className="space-y-6">
      {isPersonal && (
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Mon compte</h1>
          <p className="text-xs text-slate-500 mt-0.5">{user.email}</p>
        </div>
      )}

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{err}</div>}

      <div className={isPersonal ? 'max-w-2xl space-y-6' : 'grid md:grid-cols-2 gap-6'}>
        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2"><KeyRound className="w-4 h-4 text-teal-700" /> Sécurité du compte</h2>
          <div className="flex items-center justify-between text-sm p-3 bg-slate-50 rounded-lg">
            <span className="flex items-center gap-2"><Mail className="w-4 h-4 text-slate-500" /> E-mail vérifié</span>
            {user.email_verified ? (
              <span className="text-xs font-medium text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Oui</span>
            ) : (
              <button onClick={handleRequestVerify} className="text-xs font-medium text-teal-700 hover:underline">Renvoyer le lien</button>
            )}
          </div>

          <div className="p-3 bg-slate-50 rounded-lg space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span>Double authentification</span>
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${user.totp_enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
                {user.totp_enabled ? 'Activée' : 'Désactivée'}
              </span>
            </div>
            {!user.totp_enabled && !totpSecret && (
              <button onClick={handleSetupTotp} className="text-xs px-3 py-1.5 rounded-lg bg-teal-700 text-white font-medium">Activer la double authentification</button>
            )}
            {totpSecret && (
              <div className="space-y-2 text-xs">
                <p>Ajoutez cette clé dans votre application d’authentification :</p>
                <code className="block p-2 bg-white border border-slate-200 rounded font-mono break-all">{totpSecret}</code>
                <div className="flex gap-2">
                  <input value={totpCode} onChange={(e) => setTotpCode(e.target.value)} placeholder="Code à 6 chiffres" className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white" />
                  <button onClick={handleEnableTotp} className="px-3 py-1.5 bg-teal-700 text-white rounded-lg font-medium">Activer</button>
                </div>
              </div>
            )}
            {backupCodes.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded text-xs">
                <p className="font-semibold mb-1">Conservez ces 8 codes de secours en lieu sûr :</p>
                <div className="grid grid-cols-2 gap-1 font-mono">{backupCodes.map((c) => <span key={c}>{c}</span>)}</div>
              </div>
            )}
          </div>
        </div>

        {!isPersonal && (
          <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
            <h2 className="font-semibold text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-teal-700" /> Intégrité & Preuve cryptographique</h2>
            <p className="text-xs text-slate-600">
              Chaque action est enregistrée dans un journal chaîné par SHA-256 (sérialisé via verrou transactionnel PostgreSQL)
              et exportable avec signature Ed25519.
            </p>
            <div className="flex flex-wrap gap-2">
              <button onClick={handleVerifyChain} className="px-3 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800">
                Vérifier la chaîne SHA-256
              </button>
              <button onClick={handleDownloadSignedReport} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium hover:bg-slate-50">
                <FileJson className="w-3.5 h-3.5" /> Rapport signé Ed25519
              </button>
            </div>
            {chainResult && (
              <div className={`p-3 rounded-lg text-xs border ${chainResult.valid ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
                <p className="font-semibold">{chainResult.valid ? 'Chaîne d’audit valide' : 'Rupture détectée !'}</p>
                <p className="mt-1">{chainResult.total_entries} entrée(s) vérifiée(s)</p>
                <code className="block mt-1 text-[10px] break-all opacity-80">head: {chainResult.head_hash}</code>
              </div>
            )}
          </div>
        )}
      </div>

      <div className={`bg-white rounded-xl border border-slate-200 p-5 ${isPersonal ? 'max-w-2xl' : ''}`}>
        <h3 className="font-semibold text-sm mb-3">Sessions actives ({sessions.length})</h3>
        <div className="divide-y divide-slate-100 text-xs">
          {sessions.map((s) => (
            <div key={s.id} className="py-2 flex items-center justify-between">
              <div>
                <p className="font-medium">{s.client_kind.toUpperCase()} {s.current && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-teal-100 text-teal-800">Actuelle</span>}</p>
                <p className="text-slate-500">{s.ip_address || 'locale'} · Dernière activité : {formatDate(s.last_used_at)}</p>
              </div>
              {!s.current && (
                <button onClick={() => handleRevokeSession(s.id)} className="inline-flex items-center gap-1 text-red-600 hover:underline">
                  <LogOut className="w-3.5 h-3.5" /> Révoquer
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {!isPersonal && (
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="font-semibold text-sm mb-3">Journal d’audit récent</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="py-2 text-left">#</th>
                  <th className="py-2 text-left">Action</th>
                  <th className="py-2 text-left">Empreinte SHA-256</th>
                  <th className="py-2 text-right">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 text-slate-400">{ev.id}</td>
                    <td className="py-2 font-medium text-slate-800">{ev.action}</td>
                    <td className="py-2 font-mono text-[10px] text-slate-500">{ev.entry_hash.slice(0, 20)}…</td>
                    <td className="py-2 text-right text-slate-500">{formatDate(ev.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
