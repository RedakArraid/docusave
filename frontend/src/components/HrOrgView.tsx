import { useEffect, useState, type FormEvent } from 'react';
import { Building2, Users, Send } from 'lucide-react';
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

export function HrOrgView({ onRefreshUser }: { onRefreshUser: () => void }) {
  const [orgs, setOrgs] = useState<OrgMembership[]>([]);
  const [selectedOrg, setSelectedOrg] = useState<string>('');
  const [orgName, setOrgName] = useState('');
  const [market, setMarket] = useState('CI');
  const [batches, setBatches] = useState<BatchSummary[]>([]);
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [campaign, setCampaign] = useState('');
  const [docId, setDocId] = useState('');
  const [empEmail, setEmpEmail] = useState('');
  const [empCode, setEmpCode] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadOrgs() {
    const list = await api<OrgMembership[]>('/api/v1/orgs');
    setOrgs(list);
    if (!selectedOrg && list[0]) setSelectedOrg(list[0].id);
  }

  useEffect(() => {
    loadOrgs();
    api<Paginated<DocumentItem>>('/api/v1/documents?page_size=100').then((r) => {
      const ready = r.items.filter((d) => d.status === 'ready');
      setDocs(ready);
      if (ready[0]) setDocId(ready[0].id);
    });
  }, []);

  useEffect(() => {
    if (!selectedOrg) return;
    api<BatchSummary[]>(`/api/v1/orgs/${selectedOrg}/payroll`).then(setBatches);
  }, [selectedOrg]);

  async function handleCreateOrg(e: FormEvent) {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      const org = await api<OrgMembership>('/api/v1/orgs', {
        method: 'POST',
        body: JSON.stringify({ name: orgName, market_code: market }),
      });
      setOrgName('');
      setSelectedOrg(org.id);
      await loadOrgs();
      onRefreshUser();
      setMsg(`Organisation « ${org.name} » créée.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur création organisation');
    }
  }

  async function handleLaunchBatch(e: FormEvent) {
    e.preventDefault();
    if (!selectedOrg) return;
    setErr(''); setMsg('');
    try {
      await api(`/api/v1/orgs/${selectedOrg}/payroll`, {
        method: 'POST',
        body: JSON.stringify({
          campaign,
          items: [{ document_id: docId, recipient_email: empEmail, recipient_code: empCode }],
        }),
      });
      setCampaign(''); setEmpEmail(''); setEmpCode('');
      setMsg('Lot de paie mis en file asynchrone (worker).');
      setTimeout(() => api<BatchSummary[]>(`/api/v1/orgs/${selectedOrg}/payroll`).then(setBatches), 1200);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur envoi lot');
    }
  }

  return (
    <div className="space-y-6">
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{err}</div>}

      <div className="grid md:grid-cols-2 gap-6">
        <form onSubmit={handleCreateOrg} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Building2 className="w-4 h-4 text-teal-700" /> Créer une organisation employeur</h2>
          <input required value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Nom de l'entreprise (ex. Abidjan Tech SA)" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <select value={market} onChange={(e) => setMarket(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
            <option value="CI">Côte d’Ivoire (CI)</option>
            <option value="SN">Sénégal (SN)</option>
            <option value="FR">France / Europe (FR)</option>
          </select>
          <button className="w-full py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800">Créer l’espace RH</button>
        </form>

        <form onSubmit={handleLaunchBatch} className="bg-white rounded-xl border border-slate-200 p-5 space-y-3">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Send className="w-4 h-4 text-teal-700" /> Distribuer un bulletin (asynchrone)</h2>
          <select value={selectedOrg} onChange={(e) => setSelectedOrg(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
            <option value="">Choisir une organisation…</option>
            {orgs.map((o) => <option key={o.id} value={o.id}>{o.name} ({o.role})</option>)}
          </select>
          <input required value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="Campagne (ex. Paie Décembre 2026)" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <select value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
            {docs.map((d) => <option key={d.id} value={d.id}>{d.name}.{d.ext}</option>)}
          </select>
          <input required type="email" value={empEmail} onChange={(e) => setEmpEmail(e.target.value)} placeholder="E-mail du salarié" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <input required value={empCode} onChange={(e) => setEmpCode(e.target.value)} placeholder="Code de réception du salarié" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono" />
          <button disabled={!selectedOrg || !docId} className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium disabled:opacity-40">
            Lancer le lot RH
          </button>
        </form>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="font-semibold text-sm flex items-center gap-2 mb-3"><Users className="w-4 h-4 text-teal-700" /> Historique des lots RH</h3>
        {batches.length === 0 ? <p className="text-xs text-slate-400">Aucun lot lancé pour cette organisation.</p> : (
          <div className="divide-y divide-slate-100 text-xs">
            {batches.map((b) => (
              <div key={b.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <p className="font-medium text-slate-900">{b.campaign}</p>
                  <p className="text-slate-500">{formatDate(b.created_at)}</p>
                </div>
                <div className="text-right">
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 font-medium">{b.status}</span>
                  <p className="text-slate-500 mt-0.5">{b.succeeded_items}/{b.total_items} livrés · {b.failed_items} échec(s)</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
