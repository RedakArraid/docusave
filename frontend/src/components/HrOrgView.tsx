import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  Users,
  Send,
  Plus,
  Trash2,
  CheckCircle2,
  Clock,
  Layers,
  UserPlus,
  Inbox,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { DocumentItem, OrgMembership, Paginated } from '../lib/types';

interface BatchSummary {
  id: string;
  campaign: string;
  status: string;
  total_items: number;
  succeeded_items: number;
  failed_items: number;
  created_at: string;
}

interface OrgDelivery {
  id: string;
  document_name: string;
  recipient_email: string;
  sha256: string;
  created_at: string;
  acknowledged_at: string | null;
}

interface MemberItem {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: 'owner' | 'hr' | 'auditor';
}

interface RecipientRow {
  document_id: string;
  recipient_email: string;
  recipient_code: string;
}

export function HrOrgView({ onRefreshUser }: { onRefreshUser: () => void }) {
  const [orgs, setOrgs] = useState<OrgMembership[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<string>('');
  const [showCreateOrg, setShowCreateOrg] = useState(false);
  const [orgName, setOrgName] = useState('');
  const [market, setMarket] = useState('CI');

  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [deliveries, setDeliveries] = useState<OrgDelivery[]>([]);
  const [members, setMembers] = useState<MemberItem[]>([]);
  const [docs, setDocs] = useState<DocumentItem[]>([]);

  const [campaign, setCampaign] = useState('');
  const [rows, setRows] = useState<RecipientRow[]>([
    { document_id: '', recipient_email: '', recipient_code: '' },
  ]);

  const [memberEmail, setMemberEmail] = useState('');
  const [memberRole, setMemberRole] = useState<'owner' | 'hr' | 'auditor'>('hr');

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const loadOrgs = useCallback(async () => {
    const list = await api<OrgMembership[]>('/api/v1/orgs');
    setOrgs(list);
    setSelectedOrg((prev) => (prev && list.some((o) => o.id === prev) ? prev : list[0]?.id || ''));
    if (list.length === 0) setShowCreateOrg(true);
  }, []);

  const loadOrgDetails = useCallback(async (orgId: string) => {
    if (!orgId) return;
    const [b, d, m] = await Promise.all([
      api<BatchSummary[]>(`/api/v1/orgs/${orgId}/payroll`),
      api<OrgDelivery[]>(`/api/v1/orgs/${orgId}/deliveries`),
      api<MemberItem[]>(`/api/v1/orgs/${orgId}/members`),
    ]);
    setBatches(b);
    setDeliveries(d);
    setMembers(m);
  }, []);

  useEffect(() => {
    loadOrgs();
    api<Paginated<DocumentItem>>('/api/v1/documents?page_size=100').then((r) => {
      const ready = r.items.filter((d) => d.status === 'ready');
      setDocs(ready);
      if (ready[0]) {
        setRows([{ document_id: ready[0].id, recipient_email: '', recipient_code: '' }]);
      }
    });
  }, [loadOrgs]);

  useEffect(() => {
    if (selectedOrg) {
      loadOrgDetails(selectedOrg);
    }
  }, [selectedOrg, loadOrgDetails]);

  const currentOrg = orgs.find((o) => o.id === selectedOrg) || null;
  const isOwner = currentOrg?.role === 'owner';
  const totalDelivered = batches.reduce((acc, b) => acc + b.succeeded_items, 0);
  const totalAcks = deliveries.filter((d) => Boolean(d.acknowledged_at)).length;

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      const org = await api<OrgMembership>('/api/v1/orgs', {
        method: 'POST',
        body: JSON.stringify({ name: orgName, market_code: market }),
      });
      setOrgName('');
      setShowCreateOrg(false);
      await loadOrgs();
      setSelectedOrg(org.id);
      onRefreshUser();
      setMsg(`Organisation « ${org.name} » créée.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur création organisation');
    }
  }

  function addRecipientRow() {
    setRows((prev) => [...prev, { document_id: docs[0]?.id || '', recipient_email: '', recipient_code: '' }]);
  }

  function updateRow(idx: number, patch: Partial<RecipientRow>) {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }

  function removeRow(idx: number) {
    setRows((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev));
  }

  async function handleLaunchBatch(e: FormEvent) {
    e.preventDefault();
    if (!selectedOrg) return;
    setErr('');
    setMsg('');
    try {
      const items = rows.filter((r) => r.document_id && r.recipient_email.trim() && r.recipient_code.trim());
      if (items.length === 0) {
        setErr('Ajoutez au moins un salarié valide.');
        return;
      }
      await api(`/api/v1/orgs/${selectedOrg}/payroll`, {
        method: 'POST',
        body: JSON.stringify({ campaign, items }),
      });
      setCampaign('');
      setRows([{ document_id: docs[0]?.id || '', recipient_email: '', recipient_code: '' }]);
      setMsg(`Lot de paie (${items.length} salarié${items.length > 1 ? 's' : ''}) mis en file asynchrone.`);
      setTimeout(() => loadOrgDetails(selectedOrg), 1500);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur envoi lot');
    }
  }

  async function handleAddMember(e: FormEvent) {
    e.preventDefault();
    if (!selectedOrg) return;
    setErr('');
    setMsg('');
    try {
      await api(`/api/v1/orgs/${selectedOrg}/members`, {
        method: 'POST',
        body: JSON.stringify({ email: memberEmail.trim(), role: memberRole }),
      });
      setMemberEmail('');
      await loadOrgDetails(selectedOrg);
      setMsg('Membre ajouté / mis à jour dans l’équipe RH.');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur ajout membre');
    }
  }

  async function handleRemoveMember(memberId: string) {
    if (!selectedOrg) return;
    setErr('');
    try {
      await api(`/api/v1/orgs/${selectedOrg}/members/${memberId}`, { method: 'DELETE' });
      await loadOrgDetails(selectedOrg);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Suppression impossible');
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Organization Selector */}
      <div className="bg-gradient-to-r from-slate-900 to-indigo-950 text-white rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-indigo-500/20 border border-indigo-400/30">
            <Building2 className="w-6 h-6 text-indigo-300" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-300">Portail Employeur / RH</p>
            <h1 className="text-lg font-bold">
              {currentOrg ? currentOrg.name : 'Aucune organisation'}
              {currentOrg && (
                <span className="ml-2 text-xs font-medium px-2 py-0.5 rounded-full bg-indigo-500/30 text-indigo-100">
                  {currentOrg.role}
                </span>
              )}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {orgs.length > 0 && (
            <select
              value={selectedOrg}
              onChange={(e) => setSelectedOrg(e.target.value)}
              className="px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-sm text-white outline-none focus:ring-2 focus:ring-indigo-400"
            >
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>{o.name} ({o.market_code})</option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => setShowCreateOrg((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold transition"
          >
            <Plus className="w-4 h-4" /> Nouvelle organisation
            {showCreateOrg ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{err}</div>}

      {/* Collapsible New Organization Form */}
      {showCreateOrg && (
        <form onSubmit={handleCreateOrg} className="bg-white rounded-xl border border-indigo-200 p-5 space-y-3">
          <h2 className="font-semibold text-sm text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-indigo-700" /> Créer une nouvelle organisation employeur
          </h2>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              required
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              placeholder="Nom de l'entreprise (ex. Abidjan Tech SA)"
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
            />
            <select
              value={market}
              onChange={(e) => setMarket(e.target.value)}
              className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="CI">Côte d’Ivoire (CI)</option>
              <option value="SN">Sénégal (SN)</option>
              <option value="FR">France / Europe (FR)</option>
            </select>
            <button className="py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-semibold">
              Créer l’organisation
            </button>
          </div>
        </form>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5 text-indigo-600" /> Organisation active
          </p>
          <p className="text-base font-bold text-slate-900 mt-1 truncate">{currentOrg?.name || '—'}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">{currentOrg ? `Profil ${currentOrg.market_code}` : 'Créez un espace'}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-indigo-600" /> Lots de paie
          </p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{batches.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <Inbox className="w-3.5 h-3.5 text-emerald-600" /> Bulletins livrés
          </p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{totalDelivered}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <p className="text-[11px] font-medium text-slate-500 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" /> Bulletins consultés
          </p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{totalAcks}</p>
        </div>
      </div>

      {/* Payroll Batch Distribution Form */}
      <form onSubmit={handleLaunchBatch} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2">
            <Send className="w-4 h-4 text-indigo-700" /> Distribuer un lot de paie (asynchrone)
          </h2>
          <button
            type="button"
            onClick={addRecipientRow}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 text-xs font-medium"
          >
            <Plus className="w-3.5 h-3.5" /> Ajouter un salarié
          </button>
        </div>

        <input
          required
          value={campaign}
          onChange={(e) => setCampaign(e.target.value)}
          placeholder="Nom de la campagne (ex. Paie Décembre 2026)"
          className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm"
        />

        <div className="space-y-2">
          {rows.map((row, idx) => (
            <div key={idx} className="grid md:grid-cols-[1.2fr_1fr_1fr_auto] gap-2 items-center">
              <select
                required
                value={row.document_id}
                onChange={(e) => updateRow(idx, { document_id: e.target.value })}
                className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="">Document source…</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}.{d.ext}</option>
                ))}
              </select>
              <input
                required
                type="email"
                value={row.recipient_email}
                onChange={(e) => updateRow(idx, { recipient_email: e.target.value })}
                placeholder="E-mail du salarié"
                className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
              />
              <input
                required
                value={row.recipient_code}
                onChange={(e) => updateRow(idx, { recipient_code: e.target.value })}
                placeholder="Code de réception"
                className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
              />
              <button
                type="button"
                disabled={rows.length <= 1}
                onClick={() => removeRow(idx)}
                className="p-2 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-30"
                title="Retirer cette ligne"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>

        <button
          disabled={!selectedOrg || docs.length === 0 || currentOrg?.role === 'auditor'}
          className="px-5 py-2.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-semibold disabled:opacity-40 transition"
        >
          Lancer le lot RH ({rows.length} bulletin{rows.length > 1 ? 's' : ''})
        </button>
      </form>

      {/* Deliveries & Acknowledgments Table */}
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="font-semibold text-sm text-slate-900 flex items-center gap-2 mb-3">
          <CheckCircle2 className="w-4 h-4 text-indigo-700" /> Suivi des distributions & accusés de réception ({deliveries.length})
        </h3>
        {deliveries.length === 0 ? (
          <p className="text-xs text-slate-400">Aucune distribution envoyée par cette organisation.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 border-b border-slate-200 uppercase">
                <tr>
                  <th className="py-2 text-left font-medium">Salarié</th>
                  <th className="py-2 text-left font-medium">Document</th>
                  <th className="py-2 text-left font-medium">Envoyé le</th>
                  <th className="py-2 text-right font-medium">Statut</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 font-medium text-slate-900">{d.recipient_email}</td>
                    <td className="py-2.5 text-slate-600">{d.document_name}</td>
                    <td className="py-2.5 text-slate-500">{formatDate(d.created_at)}</td>
                    <td className="py-2.5 text-right">
                      {d.acknowledged_at ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-medium">
                          <CheckCircle2 className="w-3 h-3" /> Consulté ({formatDate(d.acknowledged_at)})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 font-medium">
                          <Clock className="w-3 h-3" /> Livré
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Bottom grid: Batch History + RBAC Team */}
      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="font-semibold text-sm flex items-center gap-2 mb-3">
            <Layers className="w-4 h-4 text-indigo-700" /> Historique des lots RH
          </h3>
          {batches.length === 0 ? (
            <p className="text-xs text-slate-400">Aucun lot lancé pour cette organisation.</p>
          ) : (
            <div className="divide-y divide-slate-100 text-xs">
              {batches.map((b) => (
                <div key={b.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <p className="font-medium text-slate-900">{b.campaign}</p>
                    <p className="text-slate-500">{formatDate(b.created_at)}</p>
                  </div>
                  <div className="text-right">
                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 font-medium">{b.status}</span>
                    <p className="text-slate-500 mt-0.5">{b.succeeded_items}/{b.total_items} livrés · {b.failed_items} échec(s)</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h3 className="font-semibold text-sm flex items-center gap-2">
            <Users className="w-4 h-4 text-indigo-700" /> Équipe RH (RBAC)
          </h3>
          <div className="divide-y divide-slate-100 text-xs">
            {members.map((m) => (
              <div key={m.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-slate-900 truncate">{m.full_name || m.email}</p>
                  <p className="text-slate-500 truncate">{m.email}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold uppercase text-[10px]">
                    {m.role}
                  </span>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(m.id)}
                      className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                      title="Retirer ce membre"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {isOwner && (
            <form onSubmit={handleAddMember} className="pt-3 border-t border-slate-100 flex flex-wrap gap-2">
              <input
                required
                type="email"
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                placeholder="E-mail du collaborateur RH"
                className="flex-1 min-w-[160px] px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value as 'owner' | 'hr' | 'auditor')}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
              >
                <option value="hr">hr</option>
                <option value="auditor">auditor</option>
                <option value="owner">owner</option>
              </select>
              <button className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium">
                <UserPlus className="w-3.5 h-3.5" /> Ajouter
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
