import { useCallback, useEffect, useState } from 'react';
import { Copy, Check, RotateCw, CheckCircle2, Inbox, Clock } from 'lucide-react';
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

  async function handleAck(id: string) {
    await api(`/api/v1/deliveries/${id}/ack`, { method: 'POST', body: '{}' });
    await Promise.all([load(), onRefreshUser()]);
    setMsg('Réception confirmée. L’expéditeur en est informé.');
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-slate-900">Réceptions</h1>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}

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
                  <p className="text-sm font-semibold text-slate-900 truncate">{d.document_name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Expéditeur : <strong>{d.sender_label}</strong> · Reçu le {formatDate(d.created_at)}
                  </p>
                  <p className="text-[10px] font-mono text-slate-400 mt-1">SHA-256 : {d.sha256.slice(0, 24)}…</p>
                </div>
                {d.acknowledged_at ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Confirmé ({formatDate(d.acknowledged_at)})
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleAck(d.id)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold transition"
                  >
                    <Clock className="w-3.5 h-3.5" /> Confirmer la réception
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
}
