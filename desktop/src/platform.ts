/**
 * Platform layer: the Tauri desktop app reads the Google Drive for Desktop folder and keeps a local cache;
 * in a plain browser (dev, screenshots) the same UI runs on demo fixtures plus drag-and-drop files.
 * OAuth (direct Drive API sign-in) is deliberately not here yet: it plugs in as another inbox source later.
 */
export type InboxFile = { path: string; name: string; size: number; modified_ms: number; kind?: 'bundle' | 'report' | 'csv'; online_only?: boolean };
export type Probe = { checked: string[]; found: string[]; drive_desktop_installed: boolean | null };
export type DriveStatus = { configured: boolean; builtin: boolean; connected: boolean; email: string | null; scope: 'file' | 'readonly' | null };
export type DriveFile = { id: string; name: string; mimeType: string; size: number; modifiedTime: string; md5: string };
export type DriveListing = { account: string | null; folders: { id: string; label: string }[]; files: DriveFile[] };

export const isTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<T>(cmd, args);
}

export const native = {
  inboxProbe: () => (isTauri() ? invoke<Probe>('inbox_probe') : Promise.resolve<Probe>({ checked: [], found: [], drive_desktop_installed: null })),
  scanFolder: (dir: string) => invoke<InboxFile[]>('scan_folder', { dir }),
  readBundle: (path: string) => invoke<string>('read_bundle', { path }),
  readReport: (path: string) => invoke<string>('read_report', { path }),
  /** copies a companion CSV from the inbox folder to Downloads */
  exportCopy: (path: string) => invoke<string>('export_copy', { path }),
  driveStatus: () => (isTauri() ? invoke<DriveStatus>('drive_status') : Promise.resolve<DriveStatus>({ configured: false, builtin: false, connected: false, email: null, scope: null })),
  driveSetClient: (clientId: string, clientSecret: string) => invoke<void>('drive_set_client', { clientId, clientSecret }),
  driveConnect: (readonly: boolean) => invoke<DriveStatus>('drive_connect', { readonly }),
  driveDisconnect: () => invoke<void>('drive_disconnect'),
  driveList: (folderId: string | null) => invoke<DriveListing>('drive_list', { folderId }),
  driveDownload: (id: string) => invoke<string>('drive_download', { id }),
  async onDriveAuthUrl(cb: (url: string) => void): Promise<() => void> {
    if (!isTauri()) return () => undefined;
    const { listen } = await import('@tauri-apps/api/event');
    return listen<string>('drive-auth-url', (e) => cb(e.payload));
  },
  cacheList: () => (isTauri() ? invoke<InboxFile[]>('cache_list') : Promise.resolve([])),
  cacheRead: (name: string) => invoke<string>('cache_read', { name }),
  cachePut: (name: string, text: string) => (isTauri() ? invoke<void>('cache_put', { name, text }) : Promise.resolve()),
  cacheRemove: (name: string) => (isTauri() ? invoke<void>('cache_remove', { name }) : Promise.resolve()),
  cachePath: () => (isTauri() ? invoke<string>('cache_path') : Promise.resolve('(browser: memory only)')),
  updateInfo: () => invoke<{ build: number; version: string; has_token: boolean }>('update_info'),
  updateSetToken: (token: string | null) => invoke<void>('update_set_token', { token }),
  updateCheck: () => invoke<{ current: number; latest: number; available: boolean; commit: string; message: string; size: number }>('update_check'),
  /** Downloads + verifies the installer, starts it and quits Studio (the installer reopens it). */
  updateInstall: () => invoke<void>('update_install'),
  async onUpdateProgress(cb: (bytes: number, total: number) => void): Promise<() => void> {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<[number, number]>('update-progress', (e) => cb(e.payload[0], e.payload[1]));
  },
  /** Saves to Downloads in the app; triggers a browser download otherwise. Returns where it went. */
  async exportFile(name: string, text: string): Promise<string> {
    if (isTauri()) return invoke<string>('export_file', { name, text });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: name.endsWith('.csv') ? 'text/csv' : name.endsWith('.md') ? 'text/markdown' : 'application/json' }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    return `Downloads/${name}`;
  },
};

/** Files dropped on the window: paths in the app (Tauri drag-drop event), File objects in a browser. */
export function onDropFiles(cb: (files: { name: string; read: () => Promise<string> }[]) => void): () => void {
  if (isTauri()) {
    let un: (() => void) | null = null, dead = false;
    import('@tauri-apps/api/webview').then(({ getCurrentWebview }) =>
      getCurrentWebview().onDragDropEvent((e) => {
        if (e.payload.type !== 'drop') return;
        cb(e.payload.paths.map((p) => ({ name: p.split(/[\\/]/).pop() ?? p, read: () => native.readBundle(p) })));
      }).then((u) => { if (dead) u(); else un = u; }));
    return () => { dead = true; un?.(); };
  }
  const over = (e: DragEvent) => e.preventDefault();
  const drop = (e: DragEvent) => {
    e.preventDefault();
    const fs = [...(e.dataTransfer?.files ?? [])];
    cb(fs.map((f) => ({ name: f.name, read: () => f.text() })));
  };
  window.addEventListener('dragover', over);
  window.addEventListener('drop', drop);
  return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
}

export const prefs = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem('zlink.studio.' + k); return v == null ? d : (JSON.parse(v) as T); } catch { return d; } },
  set(k: string, v: unknown) { try { localStorage.setItem('zlink.studio.' + k, JSON.stringify(v)); } catch { /* full or blocked */ } },
};
