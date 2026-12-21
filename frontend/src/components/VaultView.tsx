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
} from 'lucide-react';
import { api, formatBytes, formatDate, uploadFileResumable } from '../lib/api';
import type { DocumentItem, ExportJobItem, FolderItem, Paginated, UserProfile } from '../lib/types';

interface Props {
  user: UserProfile;
  onRefreshUser: () => void;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  quarantine: { label: 'Quarantaine', cls: 'bg-amber-100 text-amber-800' },
  scanning: { label: 'Analyse AV…', cls: 'bg-blue-100 text-blue-800' },
  ready: { label: 'Chiffré · Prêt', cls: 'bg-emerald-100 text-emerald-800' },
  infected: { label: 'Menace bloquée', cls: 'bg-red-100 text-red-800' },
  failed: { label: 'Échec', cls: 'bg-red-100 text-red-800' },
};

export function VaultView({ user, onRefreshUser }: Props) {
  const [folders, setFolders] = useState<FolderItem[]>([]);
  const [activeFolder, setActiveFolder] = useState<string | null>(null);
  const [mode, setMode] = useState<'all' | 'fav' | 'trash'>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<DocumentItem>>({ items: [], total: 0, page: 1, pages: 1 });
  const [newFolderName, setNewFolderName] = useState('');
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [previewDoc, setPreviewDoc] = useState<{ doc: DocumentItem; url: string } | null>(null);
  const [exportsList, setExportsList] = useState<ExportJobItem[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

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
    if (!newFolderName.trim()) return;
    setError('');
    try {
      await api('/api/v1/folders', { method: 'POST', body: JSON.stringify({ name: newFolderName.trim() }) });
      setNewFolderName('');
      await loadFolders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur dossier');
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

  const quotaPct = Math.min(100, Math.round((user.used_bytes / Math.max(1, user.quota_bytes)) * 100));

  return (
    <div className="grid lg:grid-cols-[240px_1fr] gap-6">
      {/* Sidebar Folders */}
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
            <p className="px-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1">Dossiers</p>
            {folders.map((f) => (
              <button
                key={f.id}
                onClick={() => { setMode('all'); setActiveFolder(f.id); setPage(1); }}
                className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg text-sm ${
                  mode === 'all' && activeFolder === f.id ? 'bg-teal-50 text-teal-800 font-medium' : 'text-slate-600 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2 truncate"><Folder className="w-3.5 h-3.5 shrink-0" /> {f.name}</span>
                <span className="text-xs text-slate-400">{f.doc_count}</span>
              </button>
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
            <button onClick={handleCreateFolder} className="p-1.5 rounded-lg bg-slate-100 hover:bg-teal-50 text-slate-600 hover:text-teal-700">
              <FolderPlus className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="space-y-4">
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

        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); handleFiles(e.dataTransfer.files); }}
          className="bg-white rounded-xl border border-slate-200 overflow-hidden"
        >
          {data.items.length === 0 ? (
            <div className="p-12 text-center text-slate-400">
              <UploadCloud className="w-10 h-10 mx-auto mb-3 opacity-50" />
              <p className="text-sm font-medium text-slate-600">Aucun document ici</p>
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
                        <td className="px-4 py-3 text-xs text-slate-600">{doc.folder_name || '—'}</td>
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
