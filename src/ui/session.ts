/**
 * Where the user was. The last Sheet (ID and title only, never a token) is kept
 * in localStorage so the next sign-in reopens it; the view is tab-scoped.
 */
const SHEET_KEY = "wmt.lastSheet";
const VIEW_KEY = "wmt.view";

type StorageKind = "localStorage" | "sessionStorage";

function storage(kind: StorageKind): Storage | undefined {
  try {
    return globalThis[kind];
  } catch {
    return undefined;
  }
}

function read(kind: StorageKind, key: string): string | undefined {
  try {
    return storage(kind)?.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

function write(kind: StorageKind, key: string, value: string | undefined): void {
  try {
    if (value === undefined) storage(kind)?.removeItem(key);
    else storage(kind)?.setItem(key, value);
  } catch {
    // Storage can be full or blocked; the app then forgets on reload.
  }
}

export interface RememberedSheet {
  id: string;
  title?: string;
}

export const lastSheet = {
  get(): RememberedSheet | undefined {
    try {
      const parsed = JSON.parse(read("localStorage", SHEET_KEY) ?? "null") as Partial<RememberedSheet> | null;
      if (!parsed || typeof parsed.id !== "string" || parsed.id === "") return undefined;
      return { id: parsed.id, ...(typeof parsed.title === "string" ? { title: parsed.title } : {}) };
    } catch {
      return undefined;
    }
  },
  set(sheet: RememberedSheet | undefined) {
    write("localStorage", SHEET_KEY, sheet === undefined ? undefined : JSON.stringify(sheet));
  },
};

export const lastView = {
  get: () => read("sessionStorage", VIEW_KEY),
  set: (view: string | undefined) => write("sessionStorage", VIEW_KEY, view),
};
