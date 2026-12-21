import { useEffect, useState, type FormEvent } from 'react';
import { Building2, CheckCircle2, Link2, ArrowRightLeft } from 'lucide-react';
import { api } from '../lib/api';
import type { UserProfile } from '../lib/types';
import { SecupapperLogo } from './SecupapperLogo';

interface InvitePreview {
  org_name: string;
  org_verified: boolean;
  market_code: string;
  invited_email: string;
  employee_name: string;
  employee_ref: string;
  invite_code: string;
  status: string;
  expires_at: string;
}

interface EmployerLink {
  id: string;
  org_name: string;
  is_active: boolean;
}

interface Props {
  token: string;
  onCompleted: () => void;
}

export function InviteAcceptView({ token, onCompleted }: Props) {
  const [invite, setInvite] = useState<InvitePreview | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [activeEmployer, setActiveEmployer] = useState<EmployerLink | null>(null);
  const [mode, setMode] = useState<'new' | 'login'>('new');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [needsOtp, setNeedsOtp] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<InvitePreview>(`/api/v1/invites/${token}`, {}, false)
      .then((res) => {
        setInvite(res);
        setFullName(res.employee_name || '');
        setEmail(res.invited_email || '');
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Invitation invalide'));

    api<UserProfile>('/api/v1/auth/me', {}, false)
      .then(async (u) => {
        setCurrentUser(u);
        try {
          const list = await api<EmployerLink[]>('/api/v1/me/employers');
          setActiveEmployer(list.find((e) => e.is_active) || null);
        } catch {
          setActiveEmployer(null);
        }
      })
      .catch(() => setCurrentUser(null));
  }, [token]);

  async function handleClaim() {
    setError('');
    setBusy(true);
    try {
      await api('/api/v1/invites/claim', {
        method: 'POST',
        body: JSON.stringify({ code_or_token: token }),
      });
      onCompleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Liaison impossible');
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'new') {
        await api('/api/v1/invites/accept-new', {
          method: 'POST',
          body: JSON.stringify({ token_or_code: token, password, full_name: fullName }),
        }, false);
      } else {
        await api('/api/v1/invites/accept-login', {
          method: 'POST',
          body: JSON.stringify({ token_or_code: token, email, password, otp }),
        }, false);
      }
      onCompleted();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur';
      if (msg.toLowerCase().includes('existe déjà')) setMode('login');
      if (msg.toLowerCase().includes('double authentification')) setNeedsOtp(true);
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  const switchingEmployer = Boolean(
    invite && activeEmployer && activeEmployer.org_name !== invite.org_name,
  );

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-8 space-y-6">
        <SecupapperLogo
          size={30}
          variant="color"
          textClassName="text-slate-900 text-lg font-bold tracking-tight"
        />

        {error && !invite && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>
        )}

        {invite && (
          <>
            <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 font-bold text-slate-900">
                  <Building2 className="w-5 h-5 text-indigo-700" />
                  {invite.org_name}
                </span>
                {invite.org_verified && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">
                    <CheckCircle2 className="w-3 h-3" /> Vérifiée
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-700">
                Vous êtes invité(e) à relier votre espace Secupapper pour recevoir automatiquement vos documents.
              </p>
              <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                <span>Code : <code className="font-mono font-bold text-indigo-900 bg-white px-1.5 py-0.5 rounded border border-indigo-200">{invite.invite_code}</code></span>
                {invite.employee_ref && <span>Réf. {invite.employee_ref}</span>}
              </div>
            </div>

            {switchingEmployer && activeEmployer && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 flex items-start gap-2.5">
                <ArrowRightLeft className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <p>
                  <strong>Changement d’employeur :</strong> <strong>{activeEmployer.org_name}</strong> sera remplacé par{' '}
                  <strong>{invite.org_name}</strong> pour vos prochaines réceptions de documents.
                  Vos anciens documents restent intégralement conservés dans votre coffre.
                </p>
              </div>
            )}

            {currentUser ? (
              <div className="space-y-4">
                <p className="text-xs text-slate-600">
                  Vous êtes connecté en tant que <strong>{currentUser.email}</strong>.
                </p>
                {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>}
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleClaim}
                  className="w-full py-2.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <Link2 className="w-4 h-4" />
                  {busy
                    ? 'Liaison en cours…'
                    : switchingEmployer
                      ? `Remplacer par ${invite.org_name}`
                      : `Accepter et relier à ${invite.org_name}`}
                </button>
              </div>
            ) : (
              <>
                <div className="flex rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => { setMode('new'); setError(''); }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition ${
                      mode === 'new' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    Créer mon compte
                  </button>
                  <button
                    type="button"
                    onClick={() => { setMode('login'); setError(''); }}
                    className={`flex-1 py-2 text-xs font-semibold rounded-md transition ${
                      mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'
                    }`}
                  >
                    J’ai déjà un compte
                  </button>
                </div>

                {mode === 'login' && (
                  <p className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-2.5">
                    Si vous avez déjà un employeur actif, il sera automatiquement remplacé par{' '}
                    <strong>{invite.org_name}</strong> pour vos futures réceptions. Tous vos anciens documents restent conservés.
                  </p>
                )}

                <form onSubmit={handleSubmit} className="space-y-3">
                  {mode === 'new' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet</label>
                      <input
                        type="text"
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Adresse e-mail</label>
                    <input
                      type="email"
                      required
                      readOnly={mode === 'new'}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={`w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none ${mode === 'new' ? 'bg-slate-50 text-slate-600' : 'focus:ring-2 focus:ring-indigo-500'}`}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Mot de passe {mode === 'new' && <span className="text-slate-400">(12 car. min.)</span>}
                    </label>
                    <input
                      type="password"
                      required
                      minLength={mode === 'new' ? 12 : 1}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>

                  {mode === 'login' && needsOtp && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Code 2FA</label>
                      <input
                        type="text"
                        value={otp}
                        onChange={(e) => setOtp(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono outline-none"
                      />
                    </div>
                  )}

                  {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 text-white text-sm font-semibold transition disabled:opacity-50"
                  >
                    {busy ? 'Connexion…' : mode === 'new' ? 'Créer et relier automatiquement' : 'Se connecter et relier'}
                  </button>
                </form>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
