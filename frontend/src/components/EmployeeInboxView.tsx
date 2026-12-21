import { useCallback, useEffect, useState } from 'react';
import { Copy, Check, RotateCw, CheckCircle2, Inbox, Eye, Download, X, Sparkles } from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { DeliveryItem, UserProfile } from '../lib/types';

interface Props {
  user: UserProfile;
  onRefreshUser: () => void;
}

export function EmployeeInboxView({ user, onRefreshUser }: Props) {
  const [received, setReceived] = useState<DeliveryItem[]>([]);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ name: string; url: string } | null>(null);

  const load = useCallback(async () => {
    const res = await api<{ sent: DeliveryItem[]; received: DeliveryItem[] }>('/api/v1/deliveries');
    setReceived(res.received);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCopy() {
    await navigator.clipboard.writeText(user.reception_code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleRotate() {
    setRotating(true);
    setMsg('');
    try {
      await api('/api/v1/auth/rotate-code', { method: 'POST', body: '{}' });
      await onRefreshUser();
      setMsg('Nouveau code de réception généré. L’ancien code n’est plus valide.');
    } finally {
      setRotating(false);
    }
  }

  async function handlePreview(d: DeliveryItem) {
    if (!d.recipient_document_id) return;
    setError('');
    try {
      const blob = await api<Blob>(`/api/v1/documents/${d.recipient_document_id}/download?preview=true`);
      setPreview({ name: d.document_name, url: URL.createObjectURL(blob) });
      // Auto-marked as consulted on the server during preview
      await Promise.all([load(), onRefreshUser()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Aperçu indisponible');
    }
  }

  async function handleDownload(d: DeliveryItem) {
    if (!d.recipient_document_id) return;
    setError('');
    try {
      const blob = await api<Blob>(`/api/v1/documents/${d.recipient_document_id}/download`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = d.document_name;
      a.click();
      URL.revokeObjectURL(url);
      // Auto-marked as consulted on the server during download
      await Promise.all([load(), onRefreshUser()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Téléchargement indisponible');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Réceptions</h1>
        <p className="text-xs text-slate-500 mt-1">
          Les documents transmis par votre employeur sont déposés directement dans votre coffre. Aucune confirmation manuelle n’est requise : l’ouverture ou le téléchargement enregistre automatiquement la consultation.
        </p>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>}

      <section className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold text-slate-900">Mon code de réception</h2>
          <p className="text-xs text-slate-500 mt-1">
            Communiquez ce code à votre employeur RH ou un expéditeur de confiance pour recevoir des documents.
            Il ne donne aucun accès à vos fichiers existants.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <code className="flex-1 min-w-[220px] px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 font-mono text-sm font-semibold text-slate-900 break-all">
            {user.reception_code}
          </code>
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
          >
            {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copié' : 'Copier'}
          </button>
          <button
            type="button"
            disabled={rotating}
            onClick={handleRotate}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold disabled:opacity-50"
          >
            <RotateCw className={`w-4 h-4 ${rotating ? 'animate-spin' : ''}`} />
            Renouveler
          </button>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-bold text-slate-900">Documents reçus ({received.length})</h2>
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          {received.length === 0 ? (
            <div className="p-10 text-center text-slate-400">
              <Inbox className="w-9 h-9 mx-auto mb-2 text-teal-600/70" />
              <p className="text-sm font-medium text-slate-600">Aucune réception pour le moment.</p>
            </div>
          ) : (
            received.map((d) => (
              <div key={d.id} className="px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-semibold text-slate-900 truncate">{d.document_name}</p>
                    {d.acknowledged_at ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-semibold">
                        <CheckCircle2 className="w-3 h-3" /> Consulté ({formatDate(d.acknowledged_at)})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-100 text-teal-800 text-[11px] font-semibold">
                        <Sparkles className="w-3 h-3" /> Nouveau · Livré
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Expéditeur : <strong>{d.sender_label}</strong> · Reçu le {formatDate(d.created_at)}
                  </p>
                  <p className="text-[10px] font-mono text-slate-400 mt-1">SHA-256 : {d.sha256.slice(0, 24)}…</p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={!d.recipient_document_id}
                    onClick={() => handlePreview(d)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 disabled:opacity-40"
                  >
                    <Eye className="w-3.5 h-3.5" /> Aperçu
                  </button>
                  <button
                    type="button"
                    disabled={!d.recipient_document_id}
                    onClick={() => handleDownload(d)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5" /> Télécharger
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {preview && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <p className="font-semibold text-sm truncate">{preview.name}</p>
              <button onClick={() => { URL.revokeObjectURL(preview.url); setPreview(null); }} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 p-2 overflow-auto flex items-center justify-center">
              <iframe src={preview.url} className="w-full h-full rounded-lg bg-white" title="Aperçu du document" />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
