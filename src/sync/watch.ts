import type { GoogleApi } from "../google/api";

export interface WatchOptions {
  intervalMs?: number;
  onPermission?: (canEdit: boolean) => void;
  onError?: (error: unknown) => void;
}

export function watchChanges(
  api: GoogleApi,
  file: string,
  /** Reloads after a change; resolving `false` (or throwing) keeps the marker so the next check retries. */
  onChange: () => unknown,
  opts: WatchOptions = {},
): () => void {
  let stopped = false;
  let marker: string | undefined;
  let timer: ReturnType<typeof setTimeout>;
  const delay = opts.intervalMs ?? 15_000;
  async function check() {
    try {
      if (typeof document !== "undefined" && document.hidden) return;
      const [next, permission] = await Promise.all([
        api.changeMarker(file),
        api.file(file),
      ]);
      if (stopped) return;
      opts.onPermission?.(permission.canEdit);
      if (
        marker === undefined ||
        marker === next ||
        (await onChange()) !== false
      )
        marker = next;
    } catch (error) {
      if (!stopped) opts.onError?.(error);
    } finally {
      if (!stopped) timer = setTimeout(() => void check(), delay);
    }
  }
  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
