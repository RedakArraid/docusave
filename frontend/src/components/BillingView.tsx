import { useEffect, useState } from 'react';
import { CreditCard, Check } from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { MarketProfile } from '../lib/types';

interface PlansResponse {
  market: MarketProfile;
  current_plan: string;
  expires_at: string | null;
  checkout_configured: boolean;
}

interface OrderItem {
  id: string;
  reference: string;
  plan_name: string;
  amount: number;
  currency: string;
  status: string;
  created_at: string;
}

export function BillingView() {
  const [data, setData] = useState<PlansResponse | null>(null);
  const [orders, setOrders] = useState<OrderItem[]>([]);
  const [msg, setMsg] = useState('');

  async function load() {
    const [p, o] = await Promise.all([
      api<PlansResponse>('/api/v1/billing/plans'),
      api<OrderItem[]>('/api/v1/billing/orders'),
    ]);
    setData(p);
    setOrders(o);
  }

  useEffect(() => { load(); }, []);

  async function handleSelect(planName: string) {
    setMsg('');
    const res = await api<{ payment_url: string | null; message?: string }>('/api/v1/billing/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan_name: planName }),
    });
    if (res.payment_url) {
      window.location.href = res.payment_url;
    } else if (res.message) {
      setMsg(res.message);
    }
    load();
  }

  if (!data) return <div className="text-sm text-slate-400">Chargement des offres…</div>;

  return (
    <div className="space-y-6">
      <div className="bg-white rounded-xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold text-slate-900 flex items-center gap-2"><CreditCard className="w-4 h-4 text-teal-700" /> Offres · {data.market.label}</h2>
          <p className="text-xs text-slate-500 mt-1">
            Offre active : <strong>{data.current_plan}</strong> · Moyens pris en charge : {data.market.wallets.join(', ') || 'Sur devis'}
          </p>
        </div>
        <span className={`text-xs px-2.5 py-1 rounded-full font-medium ${data.checkout_configured ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>
          {data.checkout_configured ? 'Paiement actif' : 'Guichet en mode sandbox'}
        </span>
      </div>

      {msg && <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs">{msg}</div>}

      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {Object.entries(data.market.plans).map(([name, plan]) => {
          const isCurrent = data.current_plan === name;
          return (
            <div key={name} className={`bg-white rounded-xl border p-5 flex flex-col justify-between ${isCurrent ? 'border-teal-600 ring-1 ring-teal-600' : 'border-slate-200'}`}>
              <div>
                <p className="font-semibold text-slate-900">{name}</p>
                <p className="text-2xl font-bold text-slate-900 mt-2">
                  {plan.price === 0 ? 'Gratuit' : `${plan.price.toLocaleString('fr-FR')} ${data.market.currency}`}
                </p>
                <p className="text-xs text-slate-500 mt-1">{Math.round(plan.quota_mb / 1024) || `${plan.quota_mb} Mo`} {plan.quota_mb >= 1024 ? 'Go' : ''}</p>
                <p className="text-xs text-slate-600 mt-3">{plan.description}</p>
              </div>
              <button
                disabled={isCurrent || plan.price === 0}
                onClick={() => handleSelect(name)}
                className="mt-5 w-full py-2 rounded-lg text-xs font-semibold border border-slate-200 bg-teal-700 text-white hover:bg-teal-800 disabled:bg-slate-100 disabled:text-slate-500"
              >
                {isCurrent ? <span className="inline-flex items-center gap-1"><Check className="w-3.5 h-3.5" /> Actuelle</span> : 'Choisir'}
              </button>
            </div>
          );
        })}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="font-semibold text-sm mb-3">Commandes récentes</h3>
        {orders.length === 0 ? <p className="text-xs text-slate-400">Aucune commande.</p> : (
          <div className="divide-y divide-slate-100 text-xs">
            {orders.map((o) => (
              <div key={o.id} className="py-2 flex items-center justify-between">
                <span><strong>{o.reference}</strong> · {o.plan_name} ({formatDate(o.created_at)})</span>
                <span>{o.amount.toLocaleString('fr-FR')} {o.currency} · <strong>{o.status}</strong></span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
