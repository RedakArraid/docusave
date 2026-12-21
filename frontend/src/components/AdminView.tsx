import { useCallback, useEffect, useState } from 'react';
import {
  Users,
  Building2,
  ShieldCheck,
  Activity,
  CheckCircle2,
  XCircle,
  Search,
  RefreshCw,
  FileJson,
  HardDrive,
  Send,
  AlertTriangle,
} from 'lucide-react';
import { api, formatBytes, formatDate } from '../lib/api';

export type AdminSection = 'overview' | 'users' | 'orgs' | 'audit' | 'system';

interface OverviewData {
  users_total: number;
  users_employees: number;
  users_hr: number;
  users_admins: number;
  users_verified: number;
  users_totp: number;
  orgs_total: number;
  orgs_verified: number;
  docs_total: number;
  docs_ready: number;
  docs_quarantine: number;
  docs_failed: number;
  storage_bytes: number;
  batches_total: number;
  deliveries_total: number;
  deliveries_consulted: number;
  outbox_pending: number;
  outbox_dead: number;
  audit_chain: { valid: boolean; total_entries: number; head_hash: string; broken_at_id: number | null };
  providers: Record<string, { configured: boolean; host?: string | null; live?: boolean }>;
}

interface AdminUserRow {
  id: string;
  email: string;
  full_name: string;
  market_code: string;
  account_type: 'employee' | 'hr';
  is_admin: boolean;
  email_verified: boolean;
  totp_enabled: boolean;
  plan_name: string;
  available_plans: string[];
  doc_count: number;
  used_bytes: number;
  created_at: string;
}

interface AdminOrgRow {
  id: string;
  name: string;
  market_code: string;
  registration_number: string;
  verified: boolean;
  member_count: number;
  batch_count: number;
  delivery_count: number;
  created_at: string;
}

interface AdminAuditRow {
  id: number;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id: string;
  ip_address: string;
  entry_hash: string;
  created_at: string;
}

interface OutboxRow {
  id: string;
  job_type: string;
  status: string;
  attempts: number;
  last_error: string;
  created_at: string;
  processed_at: string | null;
}

const PROVIDER_LABELS: Record<string, string> = {
  clamav: 'Antivirus ClamAV',
  smtp: 'Relais SMTP (Mailpit)',
  twilio_sms: 'Twilio Verify (SMS)',
  cinetpay: 'CinetPay (Mobile Money)',
  stripe_identity: 'Stripe Identity',
  dropbox_sign: 'Dropbox Sign',
  jin_extract: 'JIN Extraction',
};

export function AdminView({ section }: { section: AdminSection }) {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userQuery, setUserQuery] = useState('');
  const [userTypeFilter, setUserTypeFilter] = useState('');
  const [orgs, setOrgs] = useState<AdminOrgRow[]>([]);
  const [auditItems, setAuditItems] = useState<AdminAuditRow[]>([]);
  const [auditQuery, setAuditQuery] = useState('');
  const [outbox, setOutbox] = useState<OutboxRow[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadSection = useCallback(async () => {
    setErr('');
    try {
      if (section === 'overview') {
        setOverview(await api<OverviewData>('/api/v1/admin/overview'));
      } else if (section === 'users') {
        const params = new URLSearchParams({ page_size: '50' });
        if (userQuery.trim()) params.set('q', userQuery.trim());
        if (userTypeFilter) params.set('account_type', userTypeFilter);
        const res = await api<{ items: AdminUserRow[] }>(`/api/v1/admin/users?${params.toString()}`);
        setUsers(res.items);
      } else if (section === 'orgs') {
        setOrgs(await api<AdminOrgRow[]>('/api/v1/admin/organizations'));
      } else if (section === 'audit') {
        const params = new URLSearchParams({ page_size: '50' });
        if (auditQuery.trim()) params.set('q', auditQuery.trim());
        const res = await api<{ items: AdminAuditRow[] }>(`/api/v1/admin/audit?${params.toString()}`);
        setAuditItems(res.items);
      } else if (section === 'system') {
        setOutbox(await api<OutboxRow[]>('/api/v1/admin/outbox'));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur de chargement');
    }
  }, [section, userQuery, userTypeFilter, auditQuery]);

  useEffect(() => {
    loadSection();
  }, [loadSection]);

  async function patchUser(id: string, body: Record<string, unknown>) {
    setErr(''); setMsg('');
    try {
      await api(`/api/v1/admin/users/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
      setMsg('Utilisateur mis à jour.');
      await loadSection();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Mise à jour impossible');
    }
  }

  async function toggleOrgVerified(org: AdminOrgRow) {
    setErr(''); setMsg('');
    try {
      await api(`/api/v1/admin/organizations/${org.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ verified: !org.verified }),
      });
      setMsg(`Organisation « ${org.name} » ${!org.verified ? 'habilitée' : 'retirée des organisations habilitées'}.`);
      await loadSection();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Mise à jour impossible');
    }
  }

  async function retryJob(id: string) {
    setErr(''); setMsg('');
    try {
      await api(`/api/v1/admin/outbox/${id}/retry`, { method: 'POST', body: '{}' });
      setMsg('Tâche remise en file d’exécution.');
      await loadSection();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Impossible de relancer la tâche');
    }
  }

  async function verifyChainAndToast() {
    setErr(''); setMsg('');
    const res = await api<{ valid: boolean; total_entries: number; head_hash: string }>('/api/v1/audit/verify-chain');
    if (res.valid) {
      setMsg(`Chaîne SHA-256 valide (${res.total_entries} entrées · head ${res.head_hash.slice(0, 16)}…).`);
    } else {
      setErr('Rupture détectée dans la chaîne d’audit SHA-256 !');
    }
  }

  async function downloadSignedReport() {
    const report = await api<Record<string, unknown>>('/api/v1/audit/signed-report');
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'secupapper-audit-plateforme-ed25519.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{err}</div>}

      {/* OVERVIEW */}
      {section === 'overview' && overview && (
        <>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Tableau de bord Admin</h1>
              <p className="text-xs text-slate-500 mt-0.5">Supervision globale de la plateforme Secupapper</p>
            </div>
            <button onClick={loadSection} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700">
              <RefreshCw className="w-3.5 h-3.5" /> Actualiser
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500 flex items-center gap-1.5"><Users className="w-4 h-4 text-amber-600" /> Utilisateurs</p>
              <p className="text-3xl font-bold text-slate-900 mt-2">{overview.users_total}</p>
              <p className="text-[11px] text-slate-500 mt-1">{overview.users_employees} particuliers · {overview.users_hr} RH · {overview.users_admins} admin</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500 flex items-center gap-1.5"><Building2 className="w-4 h-4 text-indigo-600" /> Organisations RH</p>
              <p className="text-3xl font-bold text-slate-900 mt-2">{overview.orgs_total}</p>
              <p className="text-[11px] text-slate-500 mt-1">{overview.orgs_verified} habilitée(s)</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500 flex items-center gap-1.5"><HardDrive className="w-4 h-4 text-teal-600" /> Documents & Stockage</p>
              <p className="text-3xl font-bold text-slate-900 mt-2">{overview.docs_total}</p>
              <p className="text-[11px] text-slate-500 mt-1">{formatBytes(overview.storage_bytes)} · {overview.docs_ready} prêts</p>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <p className="text-xs text-slate-500 flex items-center gap-1.5"><Send className="w-4 h-4 text-emerald-600" /> Bulletins & Lectures</p>
              <p className="text-3xl font-bold text-slate-900 mt-2">{overview.deliveries_total}</p>
              <p className="text-[11px] text-slate-500 mt-1">{overview.deliveries_consulted} consulté(s) · {overview.batches_total} lot(s)</p>
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2"><ShieldCheck className="w-4 h-4 text-amber-600" /> Intégrité & Sécurité</h2>
              <div className={`p-3.5 rounded-xl border text-xs ${overview.audit_chain.valid ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
                <p className="font-semibold flex items-center gap-1.5">
                  {overview.audit_chain.valid ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                  {overview.audit_chain.valid ? 'Chaîne d’audit SHA-256 intègre' : 'Alerte d’intégrité détectée !'}
                </p>
                <p className="mt-1">{overview.audit_chain.total_entries} entrée(s) · {overview.users_totp} compte(s) avec TOTP · {overview.users_verified} e-mail(s) vérifié(s)</p>
              </div>
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between">
                <span className="flex items-center gap-2"><Activity className="w-4 h-4 text-slate-500" /> File Outbox Worker</span>
                <span><strong>{overview.outbox_pending}</strong> en attente · <strong className={overview.outbox_dead > 0 ? 'text-red-600' : ''}>{overview.outbox_dead}</strong> en échec</span>
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <h2 className="font-semibold text-sm text-slate-900">État des services & connecteurs</h2>
              <div className="divide-y divide-slate-100 text-xs">
                {Object.entries(overview.providers).map(([key, val]) => (
                  <div key={key} className="py-2 flex items-center justify-between">
                    <span className="text-slate-700 font-medium">{PROVIDER_LABELS[key] || key}</span>
                    <span className={`px-2 py-0.5 rounded-full font-semibold ${val.configured ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}>
                      {val.configured ? 'Configuré' : 'Inactif'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}

      {/* USERS */}
      {section === 'users' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold text-slate-900">Utilisateurs ({users.length})</h1>
            <div className="flex flex-wrap gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Rechercher e-mail / nom…"
                  className="pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>
              <select
                value={userTypeFilter}
                onChange={(e) => setUserTypeFilter(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs"
              >
                <option value="">Tous les profils</option>
                <option value="employee">Particulier</option>
                <option value="hr">RH / Entreprise</option>
              </select>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Compte</th>
                  <th className="px-4 py-3 text-left font-medium">Type</th>
                  <th className="px-4 py-3 text-left font-medium">Offre</th>
                  <th className="px-4 py-3 text-left font-medium">Sécurité</th>
                  <th className="px-4 py-3 text-right font-medium">Usage</th>
                  <th className="px-4 py-3 text-right font-medium">Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{u.full_name || u.email}</p>
                      <p className="text-slate-500">{u.email} · {u.market_code}</p>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={u.account_type}
                        onChange={(e) => patchUser(u.id, { account_type: e.target.value })}
                        className="px-2 py-1 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        <option value="employee">Particulier</option>
                        <option value="hr">RH</option>
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={u.plan_name}
                        onChange={(e) => patchUser(u.id, { plan_name: e.target.value })}
                        className="px-2 py-1 border border-slate-200 rounded-lg bg-white text-xs"
                      >
                        {u.available_plans.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => patchUser(u.id, { email_verified: !u.email_verified })}
                          className={`px-2 py-0.5 rounded-full font-medium ${u.email_verified ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-500'}`}
                        >
                          {u.email_verified ? 'E-mail OK' : 'Non vérifié'}
                        </button>
                        {u.totp_enabled && <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 font-medium">2FA</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right text-slate-600 whitespace-nowrap">
                      {u.doc_count} doc(s) · {formatBytes(u.used_bytes)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => patchUser(u.id, { is_admin: !u.is_admin })}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold ${u.is_admin ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'}`}
                      >
                        {u.is_admin ? 'Admin' : 'Standard'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ORGANIZATIONS */}
      {section === 'orgs' && (
        <>
          <h1 className="text-2xl font-bold text-slate-900">Organisations RH ({orgs.length})</h1>
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Entreprise</th>
                  <th className="px-4 py-3 text-left font-medium">Pays</th>
                  <th className="px-4 py-3 text-center font-medium">Membres</th>
                  <th className="px-4 py-3 text-center font-medium">Lots</th>
                  <th className="px-4 py-3 text-center font-medium">Envois</th>
                  <th className="px-4 py-3 text-right font-medium">Habilitation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {orgs.map((o) => (
                  <tr key={o.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{o.name}</p>
                      <p className="text-slate-400">Créée le {formatDate(o.created_at)}</p>
                    </td>
                    <td className="px-4 py-3 font-medium">{o.market_code}</td>
                    <td className="px-4 py-3 text-center">{o.member_count}</td>
                    <td className="px-4 py-3 text-center">{o.batch_count}</td>
                    <td className="px-4 py-3 text-center">{o.delivery_count}</td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => toggleOrgVerified(o)}
                        className={`px-3 py-1 rounded-lg text-[11px] font-semibold transition ${
                          o.verified
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                            : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                        }`}
                      >
                        {o.verified ? 'Habilitée (retirer)' : 'Habiliter'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* AUDIT */}
      {section === 'audit' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-bold text-slate-900">Journal & Intégrité</h1>
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                value={auditQuery}
                onChange={(e) => setAuditQuery(e.target.value)}
                placeholder="Filtrer action / acteur…"
                className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs"
              />
              <button onClick={verifyChainAndToast} className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800">
                Vérifier SHA-256
              </button>
              <button onClick={downloadSignedReport} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-semibold hover:bg-slate-50">
                <FileJson className="w-3.5 h-3.5" /> Rapport Ed25519
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">#</th>
                  <th className="px-4 py-3 text-left font-medium">Acteur</th>
                  <th className="px-4 py-3 text-left font-medium">Action</th>
                  <th className="px-4 py-3 text-left font-medium">Hash</th>
                  <th className="px-4 py-3 text-right font-medium">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditItems.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-2.5 text-slate-400">{ev.id}</td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{ev.actor_email || 'système'}</td>
                    <td className="px-4 py-2.5"><code className="text-[11px] bg-slate-100 px-1.5 py-0.5 rounded">{ev.action}</code></td>
                    <td className="px-4 py-2.5 font-mono text-[10px] text-slate-500">{ev.entry_hash.slice(0, 18)}…</td>
                    <td className="px-4 py-2.5 text-right text-slate-500 whitespace-nowrap">{formatDate(ev.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* SYSTEM / OUTBOX */}
      {section === 'system' && (
        <>
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-slate-900">Système & Worker Outbox</h1>
            <button onClick={loadSection} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-medium">
              <RefreshCw className="w-3.5 h-3.5" /> Actualiser
            </button>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                <tr>
                  <th className="px-4 py-3 text-left font-medium">Tâche</th>
                  <th className="px-4 py-3 text-left font-medium">Statut</th>
                  <th className="px-4 py-3 text-center font-medium">Essais</th>
                  <th className="px-4 py-3 text-left font-medium">Erreur</th>
                  <th className="px-4 py-3 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outbox.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-4 py-2.5 font-mono text-[11px] font-medium text-slate-800">{ev.job_type}</td>
                    <td className="px-4 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full font-semibold ${
                        ev.status === 'done' ? 'bg-emerald-100 text-emerald-800'
                          : ev.status === 'dead' ? 'bg-red-100 text-red-800'
                            : 'bg-amber-100 text-amber-800'
                      }`}>
                        {ev.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-center">{ev.attempts}</td>
                    <td className="px-4 py-2.5 text-red-600 max-w-[260px] truncate">
                      {ev.last_error ? <span className="inline-flex items-center gap-1"><AlertTriangle className="w-3 h-3 shrink-0" />{ev.last_error}</span> : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {ev.status !== 'done' && (
                        <button onClick={() => retryJob(ev.id)} className="px-2.5 py-1 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800">
                          Relancer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
