import { useCallback, useEffect, useRef, useState } from 'react';
import {
  UploadCloud,
  Search,
  Star,
  Trash2,
  RotateCcw,
  Download,
  Eye,
  FolderPlus,
  FileText,
  ScanText,
  Archive,
  X,
  Folder,
  RefreshCw,
  ArrowLeft,
  ChevronRight,
  Copy,
  Check,
  Building2,
  Inbox,
} from 'lucide-react';
import { api, formatBytes, formatDate, uploadFileResumable } from '../lib/api';
import type { DocumentItem, ExportJobItem, FolderItem, Paginated, UserProfile } from '../lib/types';

interface Props {
  user: UserProfile;
  onRefreshUser: () => void;
  embedded?: boolean;
  viewMode?: 'all' | 'fav' | 'trash';
  initialFolderId?: string | null;
  externalQuery?: string;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  quarantine: { label: 'Quarantaine', cls: 'bg-amber-100 text-amber-800' },
  scanning: { label: 'Analyse AV…', cls: 'bg-blue-100 text-blue-800' },
  ready: { label: 'Chiffré · Prêt', cls: 'bg-emerald-100 text-emerald-800' },
  infected: { label: 'Menace bloquée', cls: 'bg-red-100 text-red-800' },
  failed: { label: 'Échec', cls: 'bg-red-100 text-red-800' },
};

export function VaultView({
  user,
  onRefreshUser,
  embedded = false,
  viewMode,
  initialFolderId = null,
  externalQuery,
}: Props) {
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [activeFolder, setActiveFolder] = useState<string | null>(initialFolderId);
  const [mode, setMode] = useState<'all' | 'fav' | 'trash'>(viewMode ?? 'all');
  const [query, setQuery] = useState(externalQuery ?? '');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (viewMode) {
      setMode(viewMode);
      setPage(1);
    }
  }, [viewMode]);

  useEffect(() => {
    setActiveFolder(initialFolderId);
    setPage(1);
  }, [initialFolderId]);

  useEffect(() => {
    if (externalQuery !== undefined) {
      setQuery(externalQuery);
      setPage(1);
    }
  }, [externalQuery]);
  const [data, setData] = useState<Paginated<DocumentItem>>({ items: [], total: 0, page: 1, pages: 1 });
  const [newFolderName, setNewFolderName] = useState('');
  const [showFolderForm, setShowFolderForm] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentItem; url: string } | null>(null);
  const [exportsList, setExportsList] = useState<ExportJobItem[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const loadFolders = useCallback(async () => {
    setFolders(await api<FolderItem[]>('/api/v1/folders'));
  }, []);

  const loadDocs = useCallback(async () => {
    const params = new URLSearchParams();
    params.set('page', String(page));
    params.set('page_size', '20');
    params.set('trashed', String(mode === 'trash'));
    if (mode === 'fav') params.set('favorite', 'true');
    if (activeFolder && mode === 'all') params.set('folder_id', activeFolder);
    if (query.trim()) params.set('q', query.trim());
    const res = await api<Paginated<DocumentItem>>(`/api/v1/documents?${params.toString()}`);
    setData(res);
  }, [page, mode, activeFolder, query]);

  const loadExports = useCallback(async () => {
    setExportsList(await api<ExportJobItem[]>('/api/v1/exports'));
  }, []);

  useEffect(() => {
    loadFolders();
    loadExports();
  }, [loadFolders, loadExports]);

  useEffect(() => {
    loadDocs();
  }, [loadDocs]);

  useEffect(() => {
    if (showFolderForm) {
      folderInputRef.current?.focus();
    }
  }, [showFolderForm]);

  // Poll automatically while documents are being scanned/OCR'd or export running
  useEffect(() => {
    const hasPendingDoc = data.items.some(
      (d) => d.status === 'quarantine' || d.status === 'scanning' || d.ocr_status === 'queued' || d.ocr_status === 'processing',
    );
    const hasPendingExport = exportsList.some((e) => e.status === 'queued' || e.status === 'processing');
    if (!hasPendingDoc && !hasPendingExport) return;
    const t = setInterval(() => {
      if (hasPendingDoc) loadDocs();
      if (hasPendingExport) loadExports();
    }, 2000);
    return () => clearInterval(t);
  }, [data.items, exportsList, loadDocs, loadExports]);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError('');
    setNotice('');
    try {
      for (const file of Array.from(files)) {
        setUploadPct(0);
        await uploadFileResumable(file, activeFolder, 'Import web', '', (pct) => setUploadPct(pct));
      }
      setNotice('Document envoyé en quarantaine pour vérification et chiffrement.');
      setUploadPct(null);
      await Promise.all([loadDocs(), loadFolders(), onRefreshUser()]);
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
      await loadFolders();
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
      if (activeFolder === folder.id) {
        setActiveFolder(null);
        setPage(1);
      }
      setNotice(`Dossier « ${folder.name} » supprimé.`);
      await Promise.all([loadFolders(), loadDocs()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de supprimer le dossier');
    }
  }

  async function handleMoveDocument(doc: DocumentItem, folderId: string) {
    setError('');
    try {
      await api(`/api/v1/documents/${doc.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ folder_id: folderId || null }),
      });
      await Promise.all([loadDocs(), loadFolders()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Impossible de déplacer le document');
    }
  }

  async function toggleFavorite(doc: DocumentItem) {
    await api(`/api/v1/documents/${doc.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ favorite: !doc.favorite }),
    });
    loadDocs();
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

  async function handlePreview(doc: DocumentItem) {
    const blob = await api<Blob>(`/api/v1/documents/${doc.id}/download?preview=true`);
    setPreviewDoc({ doc, url: URL.createObjectURL(blob) });
  }

  async function handleTrashOrDelete(doc: DocumentItem) {
    if (doc.trashed) {
      await api(`/api/v1/documents/${doc.id}`, { method: 'DELETE' });
    } else {
      await api(`/api/v1/documents/${doc.id}/trash`, { method: 'POST', body: '{}' });
    }
    await Promise.all([loadDocs(), loadFolders(), onRefreshUser()]);
  }

  async function handleRestore(doc: DocumentItem) {
    await api(`/api/v1/documents/${doc.id}/restore`, { method: 'POST', body: '{}' });
    await Promise.all([loadDocs(), loadFolders()]);
  }

  async function handleTriggerOcr(doc: DocumentItem) {
    await api(`/api/v1/documents/${doc.id}/ocr`, { method: 'POST', body: '{}' });
    loadDocs();
  }

  async function handleCreateExport() {
    await api('/api/v1/exports', { method: 'POST', body: '{}' });
    setNotice('Export ZIP lancé en arrière-plan.');
    loadExports();
  }

  async function handleDownloadExport(job: ExportJobItem) {
    const blob = await api<Blob>(`/api/v1/exports/${job.id}/download`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `docusave-export-${job.id.slice(0, 8)}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function openNewFolderForm() {
    setMode('all');
    setShowFolderForm(true);
    setTimeout(() => folderInputRef.current?.focus(), 0);
  }

  const currentFolder = activeFolder ? folders.find((f) => f.id === activeFolder) ?? null : null;
  const quotaPct = Math.min(100, Math.round((user.used_bytes / Math.max(1, user.quota_bytes)) * 100));

  return (
    <div className={embedded ? 'space-y-4' : 'grid lg:grid-cols-[240px_1fr] gap-6'}>
      {/* Sidebar Folders (shown only when not embedded in Employee classic sidebar shell) */}
      {!embedded && (
      <aside className="space-y-5">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex justify-between text-xs font-medium text-slate-600 mb-1.5">
            <span>Stockage utilisé</span>
            <span>{quotaPct}%</span>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div className="h-full bg-teal-600 rounded-full transition-all" style={{ width: `${quotaPct}%` }} />
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            {formatBytes(user.used_bytes)} / {formatBytes(user.quota_bytes)} · Offre <strong>{user.plan}</strong>
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-3 space-y-1">
          <button
            onClick={() => { setMode('all'); setActiveFolder(null); setPage(1); }}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm ${
              mode === 'all' && !activeFolder ? 'bg-teal-50 text-teal-800 font-medium' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span className="flex items-center gap-2"><FileText className="w-4 h-4" /> Tous</span>
          </button>
          <button
            onClick={() => { setMode('fav'); setActiveFolder(null); setPage(1); }}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${
              mode === 'fav' ? 'bg-teal-50 text-teal-800 font-medium' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Star className="w-4 h-4" /> Favoris
          </button>
          <button
            onClick={() => { setMode('trash'); setActiveFolder(null); setPage(1); }}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${
              mode === 'trash' ? 'bg-red-50 text-red-700 font-medium' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            <Trash2 className="w-4 h-4" /> Corbeille
          </button>

          <div className="pt-3 mt-2 border-t border-slate-100">
            <div className="px-3 mb-1 flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Dossiers</p>
              <button
                onClick={openNewFolderForm}
                className="p-0.5 rounded text-slate-400 hover:text-teal-700 hover:bg-teal-50"
                title="Créer un dossier"
              >
                <FolderPlus className="w-3.5 h-3.5" />
              </button>
            </div>
            {folders.map((f) => (
              <div
                key={f.id}
                className={`group flex items-center justify-between px-3 py-1.5 rounded-lg text-sm cursor-pointer ${
                  mode === 'all' && activeFolder === f.id ? 'bg-teal-50 text-teal-800 font-medium' : 'text-slate-600 hover:bg-slate-50'
                }`}
                onClick={() => { setMode('all'); setActiveFolder(f.id); setPage(1); }}
              >
                <span className="flex items-center gap-2 truncate min-w-0">
                  <Folder className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{f.name}</span>
                </span>
                <span className="flex items-center gap-1 shrink-0 ml-1">
                  <span className="text-xs text-slate-400">{f.doc_count}</span>
                  {!f.is_system && (
                    <button
                      onClick={(e) => { e.stopPropagation(); handleDeleteFolder(f); }}
                      className="p-0.5 rounded opacity-0 group-hover:opacity-100 text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                      title="Supprimer le dossier"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-2 flex gap-1.5">
            <input
              type="text"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleCreateFolder()}
              placeholder="Nouveau dossier"
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs border border-slate-200 rounded-lg outline-none focus:ring-1 focus:ring-teal-500"
            />
            <button
              onClick={handleCreateFolder}
              disabled={creatingFolder || !newFolderName.trim()}
              className="p-1.5 rounded-lg bg-slate-100 hover:bg-teal-50 text-slate-600 hover:text-teal-700 disabled:opacity-40"
              title="Créer le dossier"
            >
              <FolderPlus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>
      )}

      {/* Main Content */}
      <div className="space-y-4">
        {/* Account-type context banner */}
        {user.account_type === 'hr' ? (
          <div className="bg-indigo-50 border border-indigo-200 rounded-xl px-4 py-3 flex items-center gap-3">
            <div className="p-2 rounded-lg bg-indigo-100 text-indigo-700 shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-indigo-950">Documents sources RH</p>
              <p className="text-[11px] text-indigo-800">
                Importez et organisez ici vos bulletins PDF et attestations avant de les distribuer depuis le Portail RH.
              </p>
            </div>
          </div>
        ) : (
          <div className="bg-teal-50/80 border border-teal-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-teal-950">Espace Salarié · Mon code de réception</p>
              <p className="text-[11px] text-teal-800 mt-0.5">
                Communiquez ce code à votre employeur RH pour recevoir vos bulletins directement dans votre coffre :
                <code className="ml-1.5 px-1.5 py-0.5 rounded bg-white border border-teal-200 font-mono text-[11px] text-slate-900">
                  {user.reception_code}
                </code>
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {user.pending_acks > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-teal-100 border border-teal-300 text-teal-900 text-[11px] font-semibold">
                  <Inbox className="w-3.5 h-3.5" />
                  {user.pending_acks} nouveau{user.pending_acks > 1 ? 'x' : ''} document{user.pending_acks > 1 ? 's' : ''} reçu{user.pending_acks > 1 ? 's' : ''}
                </span>
              )}
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(user.reception_code);
                  setCopiedCode(true);
                  setTimeout(() => setCopiedCode(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-teal-300 hover:bg-teal-100 text-teal-900 text-xs font-medium transition"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedCode ? 'Copié' : 'Copier'}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => { setQuery(e.target.value); setPage(1); }}
              placeholder="Recherche plein texte (nom, source, contenu OCR)…"
              className="w-full pl-9 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <button
            onClick={() => (showFolderForm ? setShowFolderForm(false) : openNewFolderForm())}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white border border-slate-200 hover:border-teal-300 hover:bg-teal-50/60 text-slate-700 hover:text-teal-800 text-sm font-medium transition"
          >
            <FolderPlus className="w-4 h-4 text-teal-700" /> Nouveau dossier
          </button>

          <button
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition"
          >
            <UploadCloud className="w-4 h-4" /> Importer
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
            onClick={handleCreateExport}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-sm"
          >
            <Archive className="w-4 h-4" /> Export ZIP
          </button>
          <button
            onClick={() => { loadDocs(); loadFolders(); loadExports(); }}
            className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-600"
            title="Actualiser"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {/* Inline folder creation bar */}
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
              onClick={handleCreateFolder}
              disabled={creatingFolder || !newFolderName.trim()}
              className="px-4 py-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium disabled:opacity-40 transition"
            >
              {creatingFolder ? 'Création…' : 'Créer'}
            </button>
            <button
              onClick={() => setShowFolderForm(false)}
              className="px-3 py-1.5 rounded-lg text-slate-500 hover:bg-slate-100 text-sm"
            >
              Annuler
            </button>
          </div>
        )}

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

        {notice && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{notice}</div>}
        {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">{error}</div>}

        {/* Breadcrumb when inside a folder */}
        {mode === 'all' && activeFolder && currentFolder && (
          <div className="bg-white rounded-xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm min-w-0">
              <button
                onClick={() => { setActiveFolder(null); setPage(1); }}
                className="inline-flex items-center gap-1.5 text-teal-700 hover:text-teal-900 font-medium"
              >
                <ArrowLeft className="w-4 h-4" /> Tous les dossiers
              </button>
              <ChevronRight className="w-4 h-4 text-slate-300" />
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 truncate">
                <Folder className="w-4 h-4 text-teal-700 shrink-0" />
                {currentFolder.name}
              </span>
              {!currentFolder.is_system && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200 font-medium">
                  Perso
                </span>
              )}
              <span className="text-xs text-slate-400">({currentFolder.doc_count} document{currentFolder.doc_count > 1 ? 's' : ''})</span>
            </div>
            {!currentFolder.is_system && (
              <button
                onClick={() => handleDeleteFolder(currentFolder)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 border border-red-200 transition"
              >
                <Trash2 className="w-3.5 h-3.5" /> Supprimer le dossier
              </button>
            )}
          </div>
        )}

        {/* Folders card grid in main workspace */}
        {mode === 'all' && !activeFolder && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Dossiers ({folders.length})
              </h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-3">
              {folders.map((f) => (
                <div
                  key={f.id}
                  onClick={() => { setActiveFolder(f.id); setPage(1); }}
                  className="group relative bg-white rounded-xl border border-slate-200 hover:border-teal-400 hover:shadow-sm p-3.5 cursor-pointer transition flex flex-col justify-between gap-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="p-2 rounded-lg bg-teal-50 text-teal-700 group-hover:bg-teal-100 transition">
                      <Folder className="w-5 h-5" />
                    </div>
                    <div className="flex items-center gap-1">
                      {!f.is_system && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 font-medium">
                          Perso
                        </span>
                      )}
                      {!f.is_system && (
                        <button
                          onClick={(e) => { e.stopPropagation(); handleDeleteFolder(f); }}
                          className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition"
                          title={`Supprimer « ${f.name} »`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate" title={f.name}>{f.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {f.doc_count} document{f.doc_count > 1 ? 's' : ''}
                    </p>
                  </div>
                </div>
              ))}

              <button
                type="button"
                onClick={openNewFolderForm}
                className="rounded-xl border border-dashed border-slate-300 hover:border-teal-500 hover:bg-teal-50/40 p-3.5 flex flex-col items-center justify-center gap-1.5 text-slate-500 hover:text-teal-700 transition min-h-[104px]"
              >
                <FolderPlus className="w-5 h-5" />
                <span className="text-xs font-medium">+ Nouveau dossier</span>
              </button>
            </div>
          </section>
        )}

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}
          className="bg-white rounded-xl border border-slate-200 overflow-hidden"
        >
          {data.items.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              <UploadCloud className="w-10 h-10 mx-auto mb-3 opacity-50" />
              <p className="text-sm font-medium text-slate-600">
                {currentFolder ? `Aucun document dans « ${currentFolder.name} »` : 'Aucun document ici'}
              </p>
              <p className="text-xs mt-1">Glissez un PDF, PNG ou JPEG (jusqu’à 25 Mo) pour lancer le chiffrement et l’OCR.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium">Document</th>
                    <th className="px-4 py-3 text-left font-medium">Dossier</th>
                    <th className="px-4 py-3 text-left font-medium">Statut / OCR</th>
                    <th className="px-4 py-3 text-right font-medium">Taille</th>
                    <th className="px-4 py-3 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((doc) => {
                    const st = STATUS_BADGE[doc.status] || { label: doc.status, cls: 'bg-slate-100 text-slate-700' };
                    return (
                      <tr key={doc.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="flex items-start gap-2.5">
                            <FileText className="w-4 h-4 text-teal-700 mt-0.5 shrink-0" />
                            <div className="min-w-0">
                              <p className="font-medium text-slate-900 truncate max-w-[260px]">
                                {doc.name}<span className="text-slate-400 font-normal">.{doc.ext}</span>
                              </p>
                              <p className="text-xs text-slate-500">{doc.source} · {formatDate(doc.created_at)}</p>
                              {doc.ocr_excerpt && (
                                <p className="text-[11px] text-slate-400 truncate max-w-[320px] mt-0.5">« {doc.ocr_excerpt} »</p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600">
                          <select
                            value={doc.folder_id ?? ''}
                            onChange={(e) => handleMoveDocument(doc, e.target.value)}
                            className="px-2 py-1 text-xs rounded-lg border border-slate-200 bg-white text-slate-700 outline-none focus:ring-1 focus:ring-teal-500 max-w-[160px]"
                            title="Déplacer vers un dossier"
                          >
                            <option value="">Sans dossier</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>{f.name}</option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap gap-1.5">
                            <span className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${st.cls}`}>{st.label}</span>
                            <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
                              OCR: {doc.ocr_status}
                            </span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-500">
                              KEK v{doc.kek_version}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right text-xs text-slate-500 whitespace-nowrap">{formatBytes(doc.size_bytes)}</td>
                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1">
                            {!doc.trashed && (
                              <>
                                <button onClick={() => toggleFavorite(doc)} className={`p-1.5 rounded-lg hover:bg-slate-100 ${doc.favorite ? 'text-amber-500' : 'text-slate-400'}`} title="Favori">
                                  <Star className="w-4 h-4" fill={doc.favorite ? 'currentColor' : 'none'} />
                                </button>
                                <button onClick={() => handlePreview(doc)} disabled={doc.status !== 'ready'} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 disabled:opacity-30" title="Aperçu">
                                  <Eye className="w-4 h-4" />
                                </button>
                                <button onClick={() => handleDownload(doc)} disabled={doc.status !== 'ready'} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 disabled:opacity-30" title="Télécharger">
                                  <Download className="w-4 h-4" />
                                </button>
                                <button onClick={() => handleTriggerOcr(doc)} disabled={doc.status !== 'ready'} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 disabled:opacity-30" title="Relancer OCR">
                                  <ScanText className="w-4 h-4" />
                                </button>
                              </>
                            )}
                            {doc.trashed && (
                              <button onClick={() => handleRestore(doc)} className="p-1.5 rounded-lg hover:bg-emerald-50 text-emerald-700" title="Restaurer">
                                <RotateCcw className="w-4 h-4" />
                              </button>
                            )}
                            <button onClick={() => handleTrashOrDelete(doc)} className="p-1.5 rounded-lg hover:bg-red-50 text-red-600" title={doc.trashed ? 'Supprimer définitivement' : 'Corbeille'}>
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {data.pages > 1 && (
            <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
              <span>{data.total} document(s) · Page {data.page}/{data.pages}</span>
              <div className="flex gap-2">
                <button disabled={page <= 1} onClick={() => setPage(page - 1)} className="px-3 py-1 border border-slate-200 rounded-lg disabled:opacity-40">Précédent</button>
                <button disabled={page >= data.pages} onClick={() => setPage(page + 1)} className="px-3 py-1 border border-slate-200 rounded-lg disabled:opacity-40">Suivant</button>
              </div>
            </div>
          )}
        </div>

        {exportsList.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-2">Exports ZIP asynchrones</h3>
            <div className="space-y-2">
              {exportsList.slice(0, 3).map((job) => (
                <div key={job.id} className="flex items-center justify-between text-xs p-2 rounded-lg bg-slate-50">
                  <span>Export du {formatDate(job.created_at)} · {job.file_count} fichier(s) · <strong>{job.status}</strong></span>
                  {job.status === 'ready' && (
                    <button onClick={() => handleDownloadExport(job)} className="text-teal-700 font-medium hover:underline">
                      Télécharger ({formatBytes(job.size_bytes)})
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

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
