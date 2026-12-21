import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Plus,
  Folder,
  FolderPlus,
  Star,
  Download,
  Eye,
  Trash2,
  ArrowRight,
  X,
  UploadCloud,
} from 'lucide-react';
import { api, formatBytes, formatDate, uploadFileResumable } from '../lib/api';
import type { DocumentItem, FolderItem, Paginated, UserProfile } from '../lib/types';

interface Props {
  user: UserProfile;
  onRefreshUser: () => void;
  onOpenFolder: (folderId: string) => void;
  onViewAllDocs: () => void;
}

const FOLDER_TONES = [
  'bg-teal-50 text-teal-700',
  'bg-violet-50 text-violet-700',
  'bg-amber-50 text-amber-700',
  'bg-sky-50 text-sky-700',
  'bg-rose-50 text-rose-700',
];

export function EmployeeHomeView({ user, onRefreshUser, onOpenFolder, onViewAllDocs }: Props) {
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [recentDocs, setRecentDocs] = useState<DocumentItem[]>([]);
  const [totalDocs, setTotalDocs] = useState(0);
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentItem; url: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const loadData = useCallback(async () => {
    const [fRes, dRes] = await Promise.all([
      api<FolderItem[]>('/api/v1/folders'),
      api<Paginated<DocumentItem>>('/api/v1/documents?page=1&page_size=6&trashed=false'),
    ]);
    setFolders(fRes);
    setRecentDocs(dRes.items);
    setTotalDocs(dRes.total);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    if (showFolderForm) {
      folderInputRef.current?.focus();
    }
  }, [showFolderForm]);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError('');
    setNotice('');
    try {
      for (const file of Array.from(files)) {
        setUploadPct(0);
        await uploadFileResumable(file, null, 'Import web', '', (pct) => setUploadPct(pct));
      }
      setUploadPct(null);
      setNotice('Document envoyé en quarantaine pour vérification et chiffrement.');
      await Promise.all([loadData(), onRefreshUser()]);
    } catch (err) {
      setUploadPct(null);
      setError(err instanceof Error ? err.message : 'Échec de l’envoi');
    }
  }

  async function handleCreateFolder() {
    const name = newFolderName.trim();
    if (!name || creatingFolder) return;
    setError('');
    setNotice('');
    setCreatingFolder(true);
    try {
      await api('/api/v1/folders', { method: 'POST', body: JSON.stringify({ name }) });
      setNewFolderName('');
      setShowFolderForm(false);
      setNotice(`Dossier « ${name} » créé.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur lors de la création du dossier');
    } finally {
      setCreatingFolder(false);
    }
  }

  async function handleDeleteFolder(folder: FolderItem) {
    if (folder.is_system) return;
    setError('');
    setNotice('');
    try {
      await api(`/api/v1/folders/${folder.id}`, { method: 'DELETE' });
      setNotice(`Dossier « ${folder.name} » supprimé.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible');
    }
  }

  async function toggleFavorite(doc: DocumentItem) {
    await api(`/api/v1/documents/${doc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ favorite: !doc.favorite }),
    });
    loadData();
  }

  async function handlePreview(doc: DocumentItem) {
    const blob = await api<Blob>(`/api/v1/documents/${doc.id}/download?preview=true`);
    setPreviewDoc({ doc, url: URL.createObjectURL(blob) });
  }

  async function handleDownload(doc: DocumentItem) {
    const blob = await api<Blob>(`/api/v1/documents/${doc.id}/download`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${doc.name}.${doc.ext}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-8">
      {/* Classic Hero Banner with V2 colors */}
      <section className="bg-gradient-to-r from-teal-50 to-emerald-50 border border-teal-200/80 rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div className="space-y-3">
          <p className="text-[11px] font-bold tracking-widest uppercase text-teal-700">
            Mon espace personnel{user.market?.label ? ` · ${user.market.label}` : ''}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            Mon coffre documentaire
          </h1>
          <p className="text-sm text-slate-600">
            {totalDocs} document{totalDocs > 1 ? 's' : ''} ·{' '}
            {user.pending_acks > 0
              ? `${user.pending_acks} nouveau${user.pending_acks > 1 ? 'x' : ''} document${user.pending_acks > 1 ? 's' : ''} reçu${user.pending_acks > 1 ? 's' : ''}`
              : 'Tous les documents reçus ont été consultés'}
          </p>
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold shadow-sm transition"
            >
              <Plus className="w-4 h-4" /> Ajouter un document
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept=".pdf,.jpg,.jpeg,.png"
              className="hidden"
              onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }}
            />
            <button
              type="button"
              onClick={() => setShowFolderForm((v) => !v)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white hover:bg-teal-50 text-teal-800 border border-teal-200 text-sm font-semibold transition"
            >
              <FolderPlus className="w-4 h-4" /> Nouveau dossier
            </button>
          </div>
        </div>
        <div className="hidden sm:flex items-center justify-center w-28 h-28 rounded-2xl bg-white/80 border border-teal-200/70 shadow-sm shrink-0">
          <UploadCloud className="w-12 h-12 text-teal-700/80" />
        </div>
      </section>

      {uploadPct !== null && (
        <div className="bg-teal-50 border border-teal-200 rounded-xl p-3">
          <div className="flex justify-between text-xs text-teal-800 mb-1">
            <span>Envoi résumable chiffré en cours…</span>
            <span>{uploadPct}%</span>
          </div>
          <div className="h-1.5 bg-teal-100 rounded-full overflow-hidden">
            <div className="h-full bg-teal-600 transition-all" style={{ width: `${uploadPct}%` }} />
          </div>
        </div>
      )}

      {showFolderForm && (
        <div className="bg-white rounded-xl border border-teal-200 shadow-sm p-3 flex flex-wrap items-center gap-2">
          <FolderPlus className="w-4 h-4 text-teal-700 shrink-0 ml-1" />
          <input
            ref={folderInputRef}
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateFolder();
              if (e.key === 'Escape') setShowFolderForm(false);
            }}
            placeholder="Nom du nouveau dossier (ex. Impôts 2027, Contrats bail…)"
            maxLength={80}
            className="flex-1 min-w-[200px] px-3 py-1.5 text-sm border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            type="button"
            onClick={handleCreateFolder}
            disabled={creatingFolder || !newFolderName.trim()}
            className="px-4 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium disabled:opacity-40"
          >
            {creatingFolder ? 'Création…' : 'Créer'}
          </button>
          <button
            type="button"
            onClick={() => setShowFolderForm(false)}
            className="px-3 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100 text-sm"
          >
            Annuler
          </button>
        </div>
      )}

      {notice && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{notice}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>}

      {/* Mes dossiers tiles */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Mes dossiers</h2>
          <span className="text-xs text-slate-500">{folders.length} dossier{folders.length > 1 ? 's' : ''}</span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {folders.map((f, idx) => {
            const tone = FOLDER_TONES[idx % FOLDER_TONES.length];
            return (
              <div
                key={f.id}
                onClick={() => onOpenFolder(f.id)}
                className="group bg-white rounded-2xl border border-slate-200 hover:border-teal-500 hover:bg-teal-50/20 p-4 cursor-pointer transition flex flex-col justify-between gap-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className={`p-2.5 rounded-xl ${tone}`}>
                    <Folder className="w-5 h-5" />
                  </div>
                  {!f.is_system && (
                    <div className="flex items-center gap-1">
                      <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                        Perso
                      </span>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); handleDeleteFolder(f); }}
                        className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                        title={`Supprimer « ${f.name} »`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="font-semibold text-sm text-slate-900 truncate" title={f.name}>{f.name}</p>
                  <p className="text-xs text-slate-500 mt-0.5">{f.doc_count} document{f.doc_count > 1 ? 's' : ''}</p>
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => setShowFolderForm(true)}
            className="rounded-2xl border border-dashed border-slate-300 hover:border-teal-500 hover:bg-teal-50/40 p-4 flex flex-col items-center justify-center gap-2 text-slate-500 hover:text-teal-700 transition min-h-[118px]"
          >
            <FolderPlus className="w-6 h-6" />
            <span className="text-xs font-semibold">+ Nouveau dossier</span>
          </button>
        </div>
      </section>

      {/* Documents récents clean V1 row panel */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Documents récents</h2>
          <button
            type="button"
            onClick={onViewAllDocs}
            className="inline-flex items-center gap-1 text-sm font-semibold text-teal-700 hover:text-teal-900"
          >
            Tout voir <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          {recentDocs.length === 0 ? (
            <div className="p-10 text-center text-slate-400">
              <Folder className="w-9 h-9 mx-auto mb-2 text-teal-600/70" />
              <p className="text-sm font-medium text-slate-600">Ajoutez votre premier document pour le retrouver ici.</p>
            </div>
          ) : (
            recentDocs.map((d) => (
              <div key={d.id} className="px-4 py-3.5 flex items-center gap-3 hover:bg-slate-50/70 transition">
                <span
                  className={`shrink-0 text-[11px] font-bold px-2.5 py-2 rounded-lg uppercase ${
                    d.ext === 'pdf' ? 'bg-rose-50 text-rose-700' : 'bg-indigo-50 text-indigo-700'
                  }`}
                >
                  {d.ext}
                </span>
                <button
                  type="button"
                  onClick={() => d.status === 'ready' && handlePreview(d)}
                  className="flex-1 min-w-0 text-left"
                >
                  <p className="text-sm font-semibold text-slate-900 truncate">{d.name}</p>
                  <p className="text-xs text-slate-500 truncate">
                    {d.source} · {formatBytes(d.size_bytes)}
                    {d.ocr_status === 'done' && ' · OCR prêt'}
                  </p>
                </button>
                {d.folder_name && (
                  <span className="hidden sm:inline-flex text-xs px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-medium shrink-0">
                    {d.folder_name}
                  </span>
                )}
                <span className="hidden md:inline text-xs text-slate-400 w-24 text-right shrink-0">
                  {formatDate(d.created_at)}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleFavorite(d)}
                    className={`p-1.5 rounded-lg hover:bg-slate-100 ${d.favorite ? 'text-amber-500' : 'text-slate-400'}`}
                    title="Favori"
                  >
                    <Star className="w-4 h-4" fill={d.favorite ? 'currentColor' : 'none'} />
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePreview(d)}
                    disabled={d.status !== 'ready'}
                    className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 disabled:opacity-30"
                    title="Aperçu"
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownload(d)}
                    disabled={d.status !== 'ready'}
                    className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 disabled:opacity-30"
                    title="Télécharger"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      {previewDoc && (
        <div className="fixed inset-0 bg-slate-900/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
              <p className="font-semibold text-sm truncate">{previewDoc.doc.name}.{previewDoc.doc.ext}</p>
              <button onClick={() => { URL.revokeObjectURL(previewDoc.url); setPreviewDoc(null); }} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 bg-slate-100 p-2 overflow-auto flex items-center justify-center">
              {previewDoc.doc.ext === 'pdf' ? (
                <iframe src={previewDoc.url} className="w-full h-full rounded-lg bg-white" title="Aperçu PDF" />
              ) : (
                <img src={previewDoc.url} alt={previewDoc.doc.name} className="max-w-full max-h-full rounded-lg shadow" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
