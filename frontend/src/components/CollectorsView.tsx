import { useEffect, useState, type FormEvent } from 'react';
import { Webhook, Plus, RotateCw, Trash2, Power } from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { CollectorItem, FolderItem } from '../lib/types';

export function CollectorsView() {
  const [items, setItems] = useState<CollectorItem[]>([]);
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [label, setLabel] = useState('');
  const [folderId, setFolderId] = useState('');
  const [revealedToken, setRevealedToken] = useState('');

  async function load() {
    const [c, f] = await Promise.all([
      api<CollectorItem[]>('/api/v1/collectors'),
      api<FolderItem[]>('/api/v1/folders'),
    ]);
    setItems(c);
    setFolders(f);
  }

  useEffect(() => { load(); }, []);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const res = await api<{ token: string }>('/api/v1/collectors', {
      method: 'POST',
      body: JSON.stringify({ label, folder_id: folderId || null }),
    });
    setLabel('');
    setRevealedToken(res.token);
    load();
  }

  async function toggle(c: CollectorItem) {
    await api(`/api/v1/collectors/${c.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !c.enabled }) });
    load();
  }

  async function rotate(id: string) {
    const res = await api<{ token: string }>(`/api/v1/collectors/${id}/rotate`, { method: 'POST', body: '{}' });
    setRevealedToken(res.token);
    load();
  }

  async function remove(id: string) {
    await api(`/api/v1/collectors/${id}`, { method: 'DELETE' });
    load();
  }

  return (
    <div className="space-y-6">
      <form onSubmit={handleCreate} className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <h2 className="font-semibold text-slate-900 flex items-center gap-2"><Webhook className="w-4 h-4 text-teal-700" /> Ajouter une source de collecte API</h2>
        <div className="grid md:grid-cols-3 gap-3">
          <input required value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Nom de l'émetteur (ex. Factures CIE)" className="px-3 py-2 border border-slate-300 rounded-lg text-sm" />
          <select value={folderId} onChange={(e) => setFolderId(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white">
            <option value="">Dossier par défaut</option>
            {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
          <button className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium">
            <Plus className="w-4 h-4" /> Créer le jeton
          </button>
        </div>
        {revealedToken && (
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs space-y-1">
            <p className="font-semibold text-amber-900">Copiez ce jeton maintenant (il ne sera plus affiché) :</p>
            <code className="block p-2 bg-white border border-amber-200 rounded font-mono break-all">{revealedToken}</code>
            <p className="text-amber-800">Endpoint : <code>POST /api/v1/deposit</code> avec <code>Authorization: Bearer &lt;token&gt;</code></p>
          </div>
        )}
      </form>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="font-semibold text-sm mb-3">Sources autorisées ({items.length})</h3>
        {items.length === 0 ? <p className="text-xs text-slate-400">Aucune source configurée.</p> : (
          <div className="divide-y divide-slate-100">
            {items.map((c) => (
              <div key={c.id} className="py-3 flex items-center justify-between text-xs">
                <div>
                  <p className="font-medium text-slate-900">{c.label} <span className={`ml-2 px-1.5 py-0.5 rounded ${c.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>{c.enabled ? 'Active' : 'Suspendue'}</span></p>
                  <p className="text-slate-500 mt-0.5">Dossier : {c.folder_name || '—'} · {c.received_count} document(s) reçu(s) · Créée le {formatDate(c.created_at)}</p>
                </div>
                <div className="flex gap-1">
                  <button onClick={() => toggle(c)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600" title="Activer/Suspendre"><Power className="w-4 h-4" /></button>
                  <button onClick={() => rotate(c.id)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600" title="Renouveler"><RotateCw className="w-4 h-4" /></button>
                  <button onClick={() => remove(c.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-600" title="Révoquer"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
