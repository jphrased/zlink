// Root typecheck only (CI doesn't install desktop/node_modules): the slice of @tauri-apps/api that
// desktop/src/platform.ts uses, so tests can import Studio's library/sync code. Studio's own build
// (desktop/tsconfig.json) doesn't include this file and checks against the real package.
declare module '@tauri-apps/api/core' {
  export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}
declare module '@tauri-apps/api/event' {
  export function listen<T>(event: string, cb: (e: { payload: T }) => void): Promise<() => void>;
}
declare module '@tauri-apps/api/webview' {
  export function getCurrentWebview(): {
    onDragDropEvent(cb: (e: { payload: { type: string; paths: string[] } }) => void): Promise<() => void>;
  };
}
