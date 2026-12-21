import { useState, type FormEvent } from 'react';
import { ShieldCheck, Lock, Globe, User, Building2 } from 'lucide-react';
import { api } from '../lib/api';
import type { UserProfile } from '../lib/types';

interface Props {
  onAuthenticated: (user: UserProfile) => void;
}

export function AuthView({ onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [accountType, setAccountType] = useState<'employee' | 'hr'>('employee');
  const [organizationName, setOrganizationName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [marketCode, setMarketCode] = useState('CI');
  const [otp, setOtp] = useState('');
  const [needsOtp, setNeedsOtp] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const endpoint = mode === 'login' ? '/api/v1/auth/login' : '/api/v1/auth/register';
      const payload =
        mode === 'login'
          ? { email, password, otp, client_kind: 'web' }
          : {
              email,
              password,
              full_name: fullName,
              market_code: marketCode,
              account_type: accountType,
              organization_name: accountType === 'hr' ? organizationName.trim() : '',
              client_kind: 'web',
            };
      const res = await api<{ user: UserProfile }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      onAuthenticated(res.user);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur de connexion';
      if (msg.toLowerCase().includes('double authentification')) {
        setNeedsOtp(true);
      }
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-teal-950 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-2 bg-white rounded-2xl shadow-2xl overflow-hidden">
        <div className="bg-slate-900 text-white p-8 md:p-10 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2.5 text-teal-400 font-semibold text-lg mb-8">
              <ShieldCheck className="w-7 h-7" />
              <span>Docusave</span>
              <span className="text-xs px-2 py-0.5 rounded-full bg-teal-500/20 text-teal-300 font-medium">V2</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold leading-tight mb-4">
              Votre coffre-fort documentaire personnel et RH, chiffré dès l’origine.
            </h1>
            <p className="text-slate-300 text-sm leading-relaxed">
              Deux expériences dédiées : un espace <strong>Salarié</strong> pour recevoir, classer et conserver
              vos justificatifs, et un <strong>Portail RH</strong> pour distribuer vos bulletins en masse.
            </p>
          </div>
          <div className="mt-8 space-y-3 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-teal-400 shrink-0" />
              <span>Argon2id, rotation de tokens, 2FA TOTP & codes de secours</span>
            </div>
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-teal-400 shrink-0" />
              <span>Côte d’Ivoire (XOF), Sénégal (XOF) & France / Europe (EUR)</span>
            </div>
          </div>
        </div>

        <div className="p-8 md:p-10 flex flex-col justify-center">
          <div className="flex rounded-lg bg-slate-100 p-1 mb-6">
            <button
              type="button"
              onClick={() => { setMode('login'); setError(''); }}
              className={`flex-1 py-2 text-sm font-medium rounded-md transition ${
                mode === 'login' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Connexion
            </button>
            <button
              type="button"
              onClick={() => { setMode('register'); setError(''); }}
              className={`flex-1 py-2 text-sm font-medium rounded-md transition ${
                mode === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'
              }`}
            >
              Créer un compte
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'register' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Type de compte</label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setAccountType('employee')}
                      className={`p-3 rounded-xl border text-left transition ${
                        accountType === 'employee'
                          ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold text-xs text-slate-900">
                        <User className={`w-4 h-4 ${accountType === 'employee' ? 'text-teal-700' : 'text-slate-400'}`} />
                        <span>Salarié / Particulier</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                        Coffre personnel & réception de bulletins
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => setAccountType('hr')}
                      className={`p-3 rounded-xl border text-left transition ${
                        accountType === 'hr'
                          ? 'border-indigo-600 bg-indigo-50/70 ring-1 ring-indigo-600'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-semibold text-xs text-slate-900">
                        <Building2 className={`w-4 h-4 ${accountType === 'hr' ? 'text-indigo-700' : 'text-slate-400'}`} />
                        <span>Entreprise / RH</span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-1 leading-snug">
                        Portail employeur & distribution de paie
                      </p>
                    </button>
                  </div>
                </div>

                {accountType === 'hr' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Nom de l’entreprise</label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      value={organizationName}
                      onChange={(e) => setOrganizationName(e.target.value)}
                      placeholder="Ex. Abidjan Tech SA"
                      className="w-full px-3 py-2 rounded-lg border border-indigo-300 text-sm focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Nom complet</label>
                  <input
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Kader Koné"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Pays / Profil</label>
                  <select
                    value={marketCode}
                    onChange={(e) => setMarketCode(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 outline-none bg-white"
                  >
                    <option value="CI">Côte d’Ivoire (XOF · Africa/Abidjan)</option>
                    <option value="SN">Sénégal (XOF · Africa/Dakar)</option>
                    <option value="FR">France / Europe (EUR · Europe/Paris)</option>
                  </select>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Adresse e-mail</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="vous@exemple.org"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mot de passe {mode === 'register' && <span className="text-slate-400">(12 caractères min.)</span>}
              </label>
              <input
                type="password"
                required
                minLength={mode === 'register' ? 12 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none"
              />
            </div>

            {mode === 'login' && needsOtp && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Code TOTP ou code de secours</label>
                <input
                  type="text"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  placeholder="123456"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                />
              </div>
            )}

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className={`w-full py-2.5 rounded-lg text-white text-sm font-semibold transition disabled:opacity-50 ${
                mode === 'register' && accountType === 'hr'
                  ? 'bg-indigo-700 hover:bg-indigo-800'
                  : 'bg-teal-700 hover:bg-teal-800'
              }`}
            >
              {busy
                ? 'Traitement…'
                : mode === 'login'
                  ? 'Se connecter'
                  : accountType === 'hr'
                    ? 'Ouvrir mon Portail RH'
                    : 'Ouvrir mon coffre salarié'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
