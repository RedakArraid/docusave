import type { DocumentItem } from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let refreshing: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', 'X-Secupapper': '1' },
      body: JSON.stringify({}),
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit = {},
  retryOn401 = true,
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers);
  if (method !== 'GET' && method !== 'HEAD') {
    headers.set('X-Secupapper', '1');
  }
  if (options.body && !(options.body instanceof FormData) && !(options.body instanceof Blob) && !(options.body instanceof ArrayBuffer) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(path, { ...options, method, headers, credentials: 'include' });
  if (res.status === 401 && retryOn401 && !path.includes('/auth/login') && !path.includes('/auth/refresh')) {
    const ok = await tryRefresh();
    if (ok) {
      return api<T>(path, options, false);
    }
  }
  if (!res.ok) {
    let msg = `Erreur ${res.status}`;
    try {
      const data = await res.json();
      if (typeof data?.detail === 'string') msg = data.detail;
      else if (Array.isArray(data?.detail) && data.detail[0]?.msg) msg = data.detail[0].msg;
    } catch {
      // ignore non-JSON body
    }
    throw new ApiError(msg, res.status);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return (await res.json()) as T;
  return (await res.blob()) as unknown as T;
}

export async function uploadFileResumable(
  file: File,
  folderId: string | null,
  source: string,
  dueDate: string,
  onProgress?: (pct: number) => void,
): Promise<DocumentItem> {
  // Direct upload for small files <= 1 MB
  if (file.size <= 1024 * 1024) {
    const form = new FormData();
    form.append('file', file);
    if (folderId) form.append('folder_id', folderId);
    form.append('source', source || 'Import direct');
    form.append('due_date', dueDate || '');
    onProgress?.(50);
    const doc = await api<DocumentItem>('/api/v1/documents/upload', { method: 'POST', body: form });
    onProgress?.(100);
    return doc;
  }

  // Resumable chunked upload for larger files
  const init = await api<{ upload_id: string; chunk_size: number; total_chunks: number }>(
    '/api/v1/documents/uploads/init',
    {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name,
        total_size: file.size,
        folder_id: folderId,
        source: source || 'Import résumable',
        due_date: dueDate || '',
      }),
    },
  );

  for (let i = 0; i < init.total_chunks; i++) {
    const start = i * init.chunk_size;
    const chunk = file.slice(start, Math.min(file.size, start + init.chunk_size));
    let attempts = 0;
    while (true) {
      try {
        await api(`/api/v1/documents/uploads/${init.upload_id}/chunks/${i}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
        });
        break;
      } catch (err) {
        attempts += 1;
        if (attempts >= 3) throw err;
        await new Promise((r) => setTimeout(r, 500 * attempts));
      }
    }
    onProgress?.(Math.round(((i + 1) / init.total_chunks) * 90));
  }

  const doc = await api<DocumentItem>(`/api/v1/documents/uploads/${init.upload_id}/complete`, {
    method: 'POST',
    body: JSON.stringify({}),
  });
  onProgress?.(100);
  return doc;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} Go`;
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
