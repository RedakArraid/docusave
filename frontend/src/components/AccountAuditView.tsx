import { useEffect, useState, type FormEvent } from 'react';
import {
  KeyRound,
  Lock,
  CheckCircle2,
  LogOut,
  Mail,
  Copy,
  Check,
  ShieldOff,
  Smartphone,
} from 'lucide-react';
import { api, formatDate } from '../lib/api';
import type { SessionItem, UserProfile } from '../lib/types';

export function AccountAuditView({ user, onRefreshUser }: { user: UserProfile; onRefreshUser: () => void }) {
  const [sessions, setSessions] = useState<SessionItem[]>([]);

  // Password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdOtp, setPwdOtp] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);

  // 2FA state
  const [totpSecret, setTotpSecret] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [showDisable2fa, setShowDisable2fa] = useState(false);
  const [disablePwd, setDisablePwd] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [twoFaBusy, setTwoFaBusy] = useState(false);

  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function loadSessions() {
    setSessions(await api<SessionItem[]>('/api/v1/auth/sessions'));
  }

  useEffect(() => {
    loadSessions();
  }, []);

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    if (newPassword !== confirmPassword) {
      setErr('Les deux nouveaux mots de passe ne correspondent pas.');
      return;
    }
    if (newPassword.length < 12) {
      setErr('Le nouveau mot de passe doit contenir au moins 12 caractères.');
      return;
    }
    setPwdBusy(true);
    try {
      await api('/api/v1/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
          otp: user.totp_enabled ? pwdOtp.trim() : '',
        }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdOtp('');
      setMsg('Votre mot de passe a été modifié. Vos autres sessions ont été déconnectées.');
      await loadSessions();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Impossible de modifier le mot de passe.');
    } finally {
      setPwdBusy(false);
    }
  }

  async function handleSetupTotp() {
    setErr('');
    setMsg('');
    try {
      const res = await api<{ secret: string }>('/api/v1/auth/totp/setup', { method: 'POST', body: '{}' });
      setTotpSecret(res.secret);
      setBackupCodes([]);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Impossible de lancer la configuration 2FA.');
    }
  }

  async function handleEnableTotp(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    setTwoFaBusy(true);
    try {
      const res = await api<{ backup_codes: string[] }>('/api/v1/auth/totp/enable', {
        method: 'POST',
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      setBackupCodes(res.backup_codes);
      setTotpSecret('');
      setTotpCode('');
      setMsg('Double authentification activée avec succès.');
      onRefreshUser();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Code de vérification invalide.');
    } finally {
      setTwoFaBusy(false);
    }
  }

  async function handleDisableTotp(e: FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    setTwoFaBusy(true);
    try {
      await api('/api/v1/auth/totp/disable', {
        method: 'POST',
        body: JSON.stringify({ password: disablePwd, code: disableCode.trim() }),
      });
      setDisablePwd('');
      setDisableCode('');
      setShowDisable2fa(false);
      setBackupCodes([]);
      setMsg('Double authentification désactivée.');
      onRefreshUser();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Impossible de désactiver la 2FA.');
    } finally {
      setTwoFaBusy(false);
    }
  }

  async function handleRequestVerify() {
    setErr('');
    setMsg('');
    try {
      await api('/api/v1/auth/request-verify', { method: 'POST', body: '{}' });
      setMsg('Un e-mail de vérification vient de vous être envoyé.');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Impossible d’envoyer l’e-mail.');
    }
  }

  async function handleRevokeSession(id: string) {
    await api(`/api/v1/auth/sessions/${id}`, { method: 'DELETE' });
    loadSessions();
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Mon compte</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {user.full_name ? `${user.full_name} · ` : ''}{user.email}
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <Mail className="w-4 h-4 text-slate-400" />
          {user.email_verified ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" /> E-mail vérifié
            </span>
          ) : (
            <button
              type="button"
              onClick={handleRequestVerify}
              className="px-3 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 hover:bg-amber-100 font-medium"
            >
              Vérifier mon e-mail
            </button>
          )}
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{err}</div>}

      {/* Card 1: Password change */}
      <form onSubmit={handleChangePassword} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="p-2 rounded-lg bg-teal-50 text-teal-700">
            <Lock className="w-4 h-4" />
          </span>
          <div>
            <h2 className="font-semibold text-sm text-slate-900">Changer mon mot de passe</h2>
            <p className="text-xs text-slate-500">12 caractères minimum. Vos autres appareils seront déconnectés.</p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Mot de passe actuel</label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Nouveau mot de passe</label>
            <input
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Confirmer le nouveau</label>
            <input
              type="password"
              required
              minLength={12}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>
          {user.totp_enabled && (
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Code 2FA ou code de secours</label>
              <input
                type="text"
                required
                value={pwdOtp}
                onChange={(e) => setPwdOtp(e.target.value)}
                placeholder="123456"
                className="w-full sm:w-56 px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={pwdBusy}
          className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold disabled:opacity-50 transition"
        >
          {pwdBusy ? 'Mise à jour…' : 'Mettre à jour le mot de passe'}
        </button>
      </form>

      {/* Card 2: 2FA configuration */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-lg bg-teal-50 text-teal-700">
              <KeyRound className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-semibold text-sm text-slate-900">Double authentification (2FA)</h2>
              <p className="text-xs text-slate-500">Protégez votre compte avec une application d’authentification (Google Authenticator, Authy…).</p>
            </div>
          </div>
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
              user.totp_enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'
            }`}
          >
            {user.totp_enabled ? 'Activée' : 'Désactivée'}
          </span>
        </div>

        {!user.totp_enabled && !totpSecret && (
          <button
            type="button"
            onClick={handleSetupTotp}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition"
          >
            Configurer la 2FA
          </button>
        )}

        {totpSecret && (
          <form onSubmit={handleEnableTotp} className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3 text-xs">
            <p className="text-slate-700 font-medium">
              1. Ajoutez cette clé secrète dans votre application d’authentification :
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 p-2.5 bg-white border border-slate-200 rounded-lg font-mono text-sm break-all">
                {totpSecret}
              </code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(totpSecret);
                  setCopiedSecret(true);
                  setTimeout(() => setCopiedSecret(false), 2000);
                }}
                className="inline-flex items-center gap-1 px-3 py-2.5 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg font-medium"
              >
                {copiedSecret ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-slate-700 font-medium pt-1">
              2. Saisissez le code à 6 chiffres affiché par l’application :
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder="123456"
                className="w-44 px-3 py-2 border border-slate-300 rounded-lg bg-white text-sm font-mono outline-none focus:ring-2 focus:ring-teal-500"
              />
              <button
                type="submit"
                disabled={twoFaBusy}
                className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white rounded-lg text-sm font-semibold disabled:opacity-50"
              >
                Activer
              </button>
              <button
                type="button"
                onClick={() => { setTotpSecret(''); setTotpCode(''); }}
                className="px-3 py-2 text-slate-500 hover:bg-slate-200/70 rounded-lg text-sm"
              >
                Annuler
              </button>
            </div>
          </form>
        )}

        {backupCodes.length > 0 && (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold text-amber-900">Conservez ces 8 codes de secours en lieu sûr :</p>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(backupCodes.join('\n'));
                  setCopiedCodes(true);
                  setTimeout(() => setCopiedCodes(false), 2000);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-amber-300 rounded-lg font-medium text-amber-900 hover:bg-amber-100"
              >
                {copiedCodes ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCodes ? 'Copiés' : 'Copier'}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-amber-950">
              {backupCodes.map((c) => (
                <span key={c} className="px-2 py-1 bg-white rounded border border-amber-200 text-center">{c}</span>
              ))}
            </div>
          </div>
        )}

        {user.totp_enabled && !showDisable2fa && (
          <button
            type="button"
            onClick={() => setShowDisable2fa(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-medium"
          >
            <ShieldOff className="w-3.5 h-3.5" /> Désactiver la 2FA
          </button>
        )}

        {user.totp_enabled && showDisable2fa && (
          <form onSubmit={handleDisableTotp} className="p-4 rounded-xl bg-red-50/60 border border-red-200 space-y-3">
            <p className="text-xs font-medium text-red-900">Confirmez votre identité pour désactiver la double authentification.</p>
            <div className="grid sm:grid-cols-2 gap-3">
              <input
                type="password"
                required
                value={disablePwd}
                onChange={(e) => setDisablePwd(e.target.value)}
                placeholder="Mot de passe actuel"
                className="px-3 py-2 border border-red-200 rounded-lg bg-white text-sm outline-none"
              />
              <input
                type="text"
                required
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                placeholder="Code 2FA ou secours"
                className="px-3 py-2 border border-red-200 rounded-lg bg-white text-sm font-mono outline-none"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={twoFaBusy}
                className="px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold disabled:opacity-50"
              >
                Confirmer la désactivation
              </button>
              <button
                type="button"
                onClick={() => { setShowDisable2fa(false); setDisablePwd(''); setDisableCode(''); }}
                className="px-3 py-1.5 rounded-lg text-slate-600 hover:bg-white text-xs"
              >
                Annuler
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Card 3: Connected devices / active sessions */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <div className="flex items-center gap-2.5 mb-3">
          <span className="p-2 rounded-lg bg-slate-100 text-slate-600">
            <Smartphone className="w-4 h-4" />
          </span>
          <h2 className="font-semibold text-sm text-slate-900">Appareils connectés ({sessions.length})</h2>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          {sessions.map((s) => (
            <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <p className="font-medium text-slate-900">
                  {s.client_kind === 'mobile' ? 'Application mobile' : 'Navigateur web'}
                  {s.current && <span className="ml-2 px-1.5 py-0.5 rounded bg-teal-100 text-teal-800 text-[10px] font-semibold">Session actuelle</span>}
                </p>
                <p className="text-slate-500 mt-0.5">
                  {s.ip_address || 'locale'} · Dernière activité : {formatDate(s.last_used_at)}
                </p>
              </div>
              {!s.current && (
                <button
                  type="button"
                  onClick={() => handleRevokeSession(s.id)}
                  className="inline-flex items-center gap-1 text-red-600 hover:underline font-medium"
                >
                  <LogOut className="w-3.5 h-3.5" /> Déconnecter
                </button>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
