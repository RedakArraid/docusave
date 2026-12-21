import { useEffect, useState } from 'react';
import { Download, Lock, FileText } from 'lucide-react';
import { api, formatBytes, formatDate } from '../lib/api';
import { SecupapperMark } from './SecupapperLogo';

interface SharePreview {
  document_name: string;
  ext: string;
  size_bytes: number;
  pin_required: boolean;
  remaining_downloads: number;
  expires_at: string;
}

export function PublicShareView({ token }: { token: string }) {
  const [preview, setPreview] = useState<SharePreview | null>(null);
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<SharePreview>(`/api/v1/public/shares/${token}`, {}, false)
      .then(setPreview)
      .catch((err) => setError(err instanceof Error ? err.message : 'Lien invalide'));
  }, [token]);

  async function handleDownload() {
    if (!preview) return;
    setError('');
    setBusy(true);
    try {
      const blob = await api<Blob>(
        `/api/v1/public/shares/${token}/download`,
        {
          method: 'POST',
          body: JSON.stringify({ pin }),
        },
        false,
      );
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${preview.document_name}.${preview.ext}`;
      a.click();
      URL.revokeObjectURL(url);
      setPreview({ ...preview, remaining_downloads: Math.max(0, preview.remaining_downloads - 1) });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Téléchargement impossible');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-lg max-w-md w-full p-8 border border-slate-200">
        <div className="flex items-center gap-2.5 text-slate-900 font-bold mb-6">
          <SecupapperMark size={28} variant="color" className="shrink-0" />
          <span>
            Secupapper <span className="font-normal text-slate-400">·</span>{' '}
            <span className="text-teal-700 font-medium text-sm">Partage sécurisé</span>
          </span>
        </div>

        {error && !preview && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">{error}</div>
        )}

        {preview && (
          <div className="space-y-5">
            <div className="flex items-start gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <FileText className="w-8 h-8 text-teal-700 shrink-0" />
              <div className="min-w-0">
                <p className="font-semibold text-slate-900 truncate">
                  {preview.document_name}.{preview.ext}
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {formatBytes(preview.size_bytes)} · Expire le {formatDate(preview.expires_at)}
                </p>
                <p className="text-xs text-teal-700 mt-1 font-medium">
                  {preview.remaining_downloads} téléchargement(s) restant(s)
                </p>
              </div>
            </div>

            {preview.pin_required && (
              <div>
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1">
                  <Lock className="w-3.5 h-3.5" /> Code PIN requis
                </label>
                <input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Saisir le code PIN"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            )}

            {error && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>}

            <button
              onClick={handleDownload}
              disabled={busy || preview.remaining_downloads <= 0}
              className="w-full py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              {busy ? 'Déchiffrement…' : 'Télécharger le document'}
            </button>
            <p className="text-xs text-slate-400 text-center">
              L’aperçu de cette page ne consomme pas le lien. Seul le clic ci-dessus décrémente le compteur.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
