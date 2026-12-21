import { useEffect, useState, type FormEvent } from 'react';
import { Link2, Lock, Copy, Trash2, Send, CheckCircle2 } from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { DeliveryItem, DocumentItem, Paginated, ShareItem, UserProfile } from '../lib/types';

export function SharingView({ user }: { user: UserProfile }) {
  const [docs, setDocs] = useState<DocumentItem[]>([]);
  const [shares, setShares] = useState<ShareItem[]>([]);
  const [deliveries, setDeliveries] = useState<{ sent: DeliveryItem[]; received: DeliveryItem[] }>({ sent: [], received: [] });
  const [docId, setDocId] = useState('');
  const [days, setDays] = useState(7);
  const [maxDownloads, setMaxDownloads] = useState(1);
  const [pin, setPin] = useState('');
  const [createdUrl, setCreatedUrl] = useState('');
  const [recipientCode, setRecipientCode] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadAll() {
    const [dRes, sRes, delRes] = await Promise.all([
      api<Paginated<DocumentItem>>('/api/v1/documents?page_size=100'),
      api<ShareItem[]>('/api/v1/shares'),
      api<{ sent: DeliveryItem[]; received: DeliveryItem[] }>('/api/v1/deliveries'),
    ]);
    const ready = dRes.items.filter((d) => d.status === 'ready');
    setDocs(ready);
    if (!docId && ready[0]) setDocId(ready[0].id);
    setShares(sRes);
    setDeliveries(delRes);
  }

  useEffect(() => { loadAll(); }, []);

  async function handleCreateShare(e: FormEvent) {
    e.preventDefault();
    setErr(''); setMsg(''); setCreatedUrl('');
    try {
      const res = await api<{ url_path: string }>('/api/v1/shares', {
        method: 'POST',
        body: JSON.stringify({
          document_id: docId,
          expires_days: Number(days),
          max_downloads: Number(maxDownloads),
          pin: pin.trim() || null,
        }),
      });
      setCreatedUrl(`${window.location.origin}${res.url_path}`);
      setPin('');
      loadAll();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Erreur création lien');
    }
  }

  async function handleSendDelivery(e: FormEvent) {
    e.preventDefault();
    setErr(''); setMsg('');
    try {
      await api('/api/v1/deliveries', {
        method: 'POST',
        body: JSON.stringify({ document_id: docId, recipient_code: recipientCode.trim() }),
      });
      setRecipientCode('');
      setMsg('Copie chiffrée transmise au coffre du destinataire.');
      loadAll();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Envoi impossible');
    }
  }

  async function handleRevoke(id: string) {
    await api(`/api/v1/shares/${id}`, { method: 'DELETE' });
    loadAll();
  }

  async function handleAck(id: string) {
    await api(`/api/v1/deliveries/${id}/ack`, { method: 'POST', body: '{}' });
    loadAll();
  }

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">Votre code de réception personnel</p>
          <p className="font-mono text-sm font-semibold text-slate-900 mt-1">{user.reception_code}</p>
        </div>
        <button
          onClick={() => navigator.clipboard.writeText(user.reception_code)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium"
        >
          <Copy className="w-3.5 h-3.5" /> Copier
        </button>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{err}</div>}

      <div className="grid md:grid-cols-2 gap-6">
        <form onSubmit={handleCreateShare} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Link2 className="w-4 h-4 text-teal-700" /> Créer un lien sécurisé</h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Document</label>
            <select value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
              {docs.map((d) => <option key={d.id} value={d.id}>{d.name}.{d.ext}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Expiration (jours)</label>
              <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
                <option value={1}>24 heures</option>
                <option value={7}>7 jours</option>
                <option value={30}>30 jours</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Téléchargements max</label>
              <input type="number" min={1} max={20} value={maxDownloads} onChange={(e) => setMaxDownloads(Number(e.target.value))} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1 flex items-center gap-1"><Lock className="w-3 h-3" /> Code PIN optionnel (4–12 car.)</label>
            <input type="text" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="Ex. 4829" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          </div>
          <button disabled={!docId} className="w-full py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium disabled:opacity-40">
            Générer le lien
          </button>
          {createdUrl && (
            <div className="p-3 rounded-lg bg-teal-50 border border-teal-200 text-xs space-y-2">
              <p className="font-medium text-teal-900">Lien prêt (aperçu sûr anti-bots) :</p>
              <div className="flex gap-2">
                <input readOnly value={createdUrl} className="flex-1 px-2 py-1 bg-white border border-teal-200 rounded font-mono text-[11px]" />
                <button type="button" onClick={() => navigator.clipboard.writeText(createdUrl)} className="px-2.5 py-1 bg-teal-700 text-white rounded">Copier</button>
              </div>
            </div>
          )}
        </form>

        <form onSubmit={handleSendDelivery} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Send className="w-4 h-4 text-teal-700" /> Envoyer à un autre coffre Docusave</h2>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Document</label>
            <select value={docId} onChange={(e) => setDocId(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
              {docs.map((d) => <option key={d.id} value={d.id}>{d.name}.{d.ext}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Code de réception du destinataire</label>
            <input required value={recipientCode} onChange={(e) => setRecipientCode(e.target.value)} placeholder="Coller le code du proche ou salarié" className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono" />
          </div>
          <button disabled={!docId} className="w-full py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-medium disabled:opacity-40">
            Transmettre une copie chiffrée
          </button>
        </form>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="font-semibold text-sm text-slate-900 mb-3">Liens actifs ({shares.length})</h3>
        {shares.length === 0 ? <p className="text-xs text-slate-400">Aucun lien actif.</p> : (
          <div className="divide-y divide-slate-100">
            {shares.map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-medium text-slate-900">{s.document_name}.{s.ext}</span>
                  {s.pin_required && <span className="ml-2 px-1.5 py-0.5 bg-amber-100 text-amber-800 rounded">PIN</span>}
                  <p className="text-slate-500 mt-0.5">{s.download_count}/{s.max_downloads} téléchargements · expire le {formatDate(s.expires_at)}</p>
                </div>
                <button onClick={() => handleRevoke(s.id)} className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"><Trash2 className="w-4 h-4" /></button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="font-semibold text-sm mb-3">Documents reçus ({deliveries.received.length})</h3>
          {deliveries.received.length === 0 ? <p className="text-xs text-slate-400">Aucune réception.</p> : deliveries.received.map((d) => (
            <div key={d.id} className="py-2 border-b border-slate-100 last:border-0 flex items-center justify-between text-xs">
              <div>
                <p className="font-medium">{d.document_name}</p>
                <p className="text-slate-500">De : {d.sender_label} · {formatDate(d.created_at)}</p>
              </div>
              {d.acknowledged_at ? (
                <span className="text-emerald-700 inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Confirmé</span>
              ) : (
                <button onClick={() => handleAck(d.id)} className="px-2.5 py-1 rounded bg-teal-50 text-teal-800 font-medium">Confirmer</button>
              )}
            </div>
          ))}
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <h3 className="font-semibold text-sm mb-3">Envois ({deliveries.sent.length})</h3>
          {deliveries.sent.length === 0 ? <p className="text-xs text-slate-400">Aucun envoi.</p> : deliveries.sent.map((d) => (
            <div key={d.id} className="py-2 border-b border-slate-100 last:border-0 flex items-center justify-between text-xs">
              <div>
                <p className="font-medium">{d.document_name}</p>
                <p className="text-slate-500">{formatDate(d.created_at)}</p>
              </div>
              <span className={d.acknowledged_at ? 'text-emerald-700' : 'text-slate-400'}>
                {d.acknowledged_at ? 'Accusé reçu' : 'En attente'}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
