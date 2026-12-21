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
  Link2,
  Copy,
  Check,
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

interface OrgEmployeeItem {
  id: string;
  invited_email: string;
  employee_name: string;
  employee_ref: string;
  linked_email: string | null;
  invite_code: string;
  invite_url_path: string;
  status: 'pending' | 'linked' | 'former' | 'revoked';
  linked_at: string | null;
  ended_at: string | null;
  expires_at: string;
  created_at: string;
}

interface RecipientRow {
  document_id: string;
  employee_link_id: string;
  manual: boolean;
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
  const [employees, setEmployees] = useState<OrgEmployeeItem[]>([]);
  const [docs, setDocs] = useState<DocumentItem[]>([]);

  // Invite form state
  const [invName, setInvName] = useState('');
  const [invEmail, setInvEmail] = useState('');
  const [invRef, setInvRef] = useState('');
  const [lastInvite, setLastInvite] = useState<{ code: string; url: string; email: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');

  const [campaign, setCampaign] = useState('');
  const [rows, setRows] = useState<RecipientRow[]>([
    { document_id: '', employee_link_id: '', manual: false, recipient_email: '', recipient_code: '' },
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
    const [b, d, m, emps] = await Promise.all([
      api<BatchSummary[]>(`/api/v1/orgs/${orgId}/payroll`),
      api<OrgDelivery[]>(`/api/v1/orgs/${orgId}/deliveries`),
      api<MemberItem[]>(`/api/v1/orgs/${orgId}/members`),
      api<OrgEmployeeItem[]>(`/api/v1/orgs/${orgId}/employees`),
    ]);
    setBatches(b);
    setDeliveries(d);
    setMembers(m);
    setEmployees(emps);
  }, []);

  useEffect(() => {
    loadOrgs();
    api<Paginated<DocumentItem>>('/api/v1/documents?page_size=100').then((r) => {
      const ready = r.items.filter((d) => d.status === 'ready');
      setDocs(ready);
      if (ready[0]) {
        setRows([{ document_id: ready[0].id, employee_link_id: '', manual: false, recipient_email: '', recipient_code: '' }]);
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
  const linkedEmployees = employees.filter((e) => e.status === 'linked');
  const totalDelivered = batches.reduce((acc, b) => acc + b.succeeded_items, 0);
  const totalAcks = deliveries.filter((d) => Boolean(d.acknowledged_at)).length;

  function copyValue(key: string, val: string) {
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 2000);
  }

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

  async function handleInviteEmployee(e: FormEvent) {
    e.preventDefault();
    if (!selectedOrg) return;
    setErr('');
    setMsg('');
    setLastInvite(null);
    try {
      const res = await api<{ invite_code: string; invite_url_path: string; invited_email: string }>(
        `/api/v1/orgs/${selectedOrg}/employees/invite`,
        {
          method: 'POST',
          body: JSON.stringify({
            email: invEmail.trim(),
            employee_name: invName.trim(),
            employee_ref: invRef.trim(),
          }),
        },
      );
      setLastInvite({
        code: res.invite_code,
        url: `${window.location.origin}${res.invite_url_path}`,
        email: res.invited_email,
      });
      setInvName('');
      setInvEmail('');
      setInvRef('');
      setMsg(`Invitation envoyée par e-mail à ${res.invited_email}.`);
      await loadOrgDetails(selectedOrg);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur lors de l’invitation');
    }
  }

  async function handleRevokeEmployee(id: string) {
    if (!selectedOrg) return;
    await api(`/api/v1/orgs/${selectedOrg}/employees/${id}`, { method: 'DELETE' });
    await loadOrgDetails(selectedOrg);
  }

  function addRecipientRow() {
    setRows((prev) => [
      ...prev,
      {
        document_id: docs[0]?.id || '',
        employee_link_id: linkedEmployees[0]?.id || '',
        manual: linkedEmployees.length === 0,
        recipient_email: '',
        recipient_code: '',
      },
    ]);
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
      const items = rows
        .map((r) => {
          if (!r.document_id) return null;
          if (!r.manual && r.employee_link_id) {
            return { document_id: r.document_id, employee_link_id: r.employee_link_id };
          }
          if (r.recipient_email.trim() && r.recipient_code.trim()) {
            return {
              document_id: r.document_id,
              recipient_email: r.recipient_email.trim(),
              recipient_code: r.recipient_code.trim(),
            };
          }
          return null;
        })
        .filter(Boolean);
      if (items.length === 0) {
        setErr('Sélectionnez au moins un salarié lié ou saisissez un e-mail et un code.');
        return;
      }
      await api(`/api/v1/orgs/${selectedOrg}/payroll`, {
        method: 'POST',
        body: JSON.stringify({ campaign, items }),
      });
      setCampaign('');
      setRows([{ document_id: docs[0]?.id || '', employee_link_id: '', manual: false, recipient_email: '', recipient_code: '' }]);
      setMsg(`Lot de paie (${items.length} bulletin${items.length > 1 ? 's' : ''}) mis en file asynchrone.`);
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
            <Link2 className="w-3.5 h-3.5 text-indigo-600" /> Salariés liés
          </p>
          <p className="text-2xl font-bold text-slate-900 mt-1">{linkedEmployees.length}</p>
          <p className="text-[11px] text-slate-400 mt-0.5">{employees.filter((e) => e.status === 'pending').length} en attente</p>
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

      {/* Automatic Linking: Invite Employees */}
      <section className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div>
          <h2 className="font-semibold text-slate-900 flex items-center gap-2">
            <Link2 className="w-4 h-4 text-indigo-700" /> Salariés & Invitations (liaison automatique)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Envoyez un lien direct et un code d’invitation : dès que l’employé se connecte ou crée son compte, il est relié automatiquement à votre entreprise.
          </p>
        </div>

        <form onSubmit={handleInviteEmployee} className="grid md:grid-cols-[1fr_1.2fr_0.7fr_auto] gap-2.5">
          <input
            value={invName}
            onChange={(e) => setInvName(e.target.value)}
            placeholder="Nom complet (ex. Koffi Yao)"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
          <input
            required
            type="email"
            value={invEmail}
            onChange={(e) => setInvEmail(e.target.value)}
            placeholder="E-mail professionnel ou personnel"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
          <input
            value={invRef}
            onChange={(e) => setInvRef(e.target.value)}
            placeholder="Matricule (opt.)"
            className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
          />
          <button
            disabled={!selectedOrg || currentOrg?.role === 'auditor'}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-semibold disabled:opacity-40"
          >
            <UserPlus className="w-4 h-4" /> Inviter
          </button>
        </form>

        {lastInvite && (
          <div className="p-4 rounded-xl bg-indigo-50 border border-indigo-200 text-xs space-y-2">
            <p className="font-semibold text-indigo-950">Invitation prête pour {lastInvite.email} :</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-indigo-800">Code :</span>
              <code className="px-2.5 py-1 bg-white border border-indigo-200 rounded font-mono font-bold text-indigo-950">
                {lastInvite.code}
              </code>
              <button
                type="button"
                onClick={() => copyValue('last-code', lastInvite.code)}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-indigo-200 rounded hover:bg-indigo-100 font-medium"
              >
                {copiedKey === 'last-code' ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                Copier code
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input readOnly value={lastInvite.url} className="flex-1 min-w-[200px] px-2.5 py-1 bg-white border border-indigo-200 rounded font-mono text-[11px]" />
              <button
                type="button"
                onClick={() => copyValue('last-url', lastInvite.url)}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-indigo-700 text-white rounded hover:bg-indigo-800 font-medium"
              >
                {copiedKey === 'last-url' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                Copier le lien
              </button>
            </div>
          </div>
        )}

        {employees.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 border-b border-slate-200 uppercase">
                <tr>
                  <th className="py-2 text-left font-medium">Collaborateur</th>
                  <th className="py-2 text-left font-medium">Code</th>
                  <th className="py-2 text-left font-medium">Statut</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {employees.map((emp) => (
                  <tr key={emp.id}>
                    <td className="py-2.5">
                      <p className="font-semibold text-slate-900">
                        {emp.employee_name || emp.invited_email}
                        {emp.employee_ref && <span className="ml-2 text-[10px] font-mono text-slate-400">{emp.employee_ref}</span>}
                      </p>
                      <p className="text-slate-500">{emp.linked_email || emp.invited_email}</p>
                    </td>
                    <td className="py-2.5 font-mono text-slate-700">{emp.invite_code}</td>
                    <td className="py-2.5">
                      {emp.status === 'linked' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-semibold">
                          <CheckCircle2 className="w-3 h-3" /> Lié ({formatDate(emp.linked_at)})
                        </span>
                      ) : emp.status === 'former' ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-200 text-slate-600 font-medium">
                          Ancien salarié ({formatDate(emp.ended_at)})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                          <Clock className="w-3 h-3" /> En attente
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {emp.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => copyValue(emp.id, `${window.location.origin}${emp.invite_url_path}`)}
                          className="inline-flex items-center gap-1 px-2 py-1 mr-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-700"
                        >
                          {copiedKey === emp.id ? <Check className="w-3 h-3 text-emerald-700" /> : <Copy className="w-3 h-3" />}
                          Lien
                        </button>
                      )}
                      {currentOrg?.role !== 'auditor' && (
                        <button
                          type="button"
                          onClick={() => handleRevokeEmployee(emp.id)}
                          className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50"
                          title="Révoquer / délier"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Payroll Batch Distribution Form */}
      <form onSubmit={handleLaunchBatch} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2">
            <Send className="w-4 h-4 text-indigo-700" /> Distribuer un lot de paie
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
            <div key={idx} className="grid md:grid-cols-[1.1fr_1.5fr_auto_auto] gap-2 items-center">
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

              {!row.manual && linkedEmployees.length > 0 ? (
                <select
                  required
                  value={row.employee_link_id}
                  onChange={(e) => updateRow(idx, { employee_link_id: e.target.value })}
                  className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
                >
                  <option value="">Choisir un salarié lié…</option>
                  {linkedEmployees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.employee_name || emp.linked_email} ({emp.linked_email || emp.invited_email})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2">
                  <input
                    required
                    type="email"
                    value={row.recipient_email}
                    onChange={(e) => updateRow(idx, { recipient_email: e.target.value })}
                    placeholder="E-mail"
                    className="px-3 py-2 border border-slate-300 rounded-lg text-sm"
                  />
                  <input
                    required
                    value={row.recipient_code}
                    onChange={(e) => updateRow(idx, { recipient_code: e.target.value })}
                    placeholder="Code de réception"
                    className="px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono"
                  />
                </div>
              )}

              {linkedEmployees.length > 0 && (
                <button
                  type="button"
                  onClick={() => updateRow(idx, { manual: !row.manual })}
                  className="px-2 py-2 rounded-lg text-[11px] font-medium text-slate-500 hover:bg-slate-100 whitespace-nowrap"
                >
                  {row.manual ? 'Salarié lié' : 'Saisie manuelle'}
                </button>
              )}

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

      {/* Deliveries & Consultations Table */}
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="font-semibold text-sm text-slate-900 flex items-center gap-2 mb-3">
          <CheckCircle2 className="w-4 h-4 text-indigo-700" /> Suivi des distributions & consultations ({deliveries.length})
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
