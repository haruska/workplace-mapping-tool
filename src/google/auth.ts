const GIS_SRC = "https://accounts.google.com/gsi/client";
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const RENEWAL_MARGIN_MS = 5 * 60 * 1000;
const DEFAULT_LIFETIME_SECONDS = 3600;
/** sessionStorage key for the tab's token, so a reload keeps the user signed in. */
export const AUTH_STORAGE_KEY = "wmt.auth";

/** The part of the Web Storage API that auth uses. */
export type AuthStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface StoredAuth {
  token: string | null;
  expiresAt: number | null;
  needsReauth: boolean;
}

function defaultStorage(): AuthStorage | undefined {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
}

function readStored(storage: AuthStorage | undefined): StoredAuth | null {
  try {
    const raw = storage?.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredAuth>;
    return {
      token: typeof parsed.token === "string" ? parsed.token : null,
      expiresAt: typeof parsed.expiresAt === "number" ? parsed.expiresAt : null,
      needsReauth: parsed.needsReauth === true,
    };
  } catch {
    return null;
  }
}

export interface AuthState {
  signedIn: boolean;
  needsReauth: boolean;
  expiresAt: number | null;
}

export class ReauthRequiredError extends Error {
  readonly code = "needs-reauth";

  constructor() {
    super("Google sign-in has expired; user action is required");
    this.name = "ReauthRequiredError";
  }
}

export interface Auth {
  signIn(): Promise<void>;
  reauthorize(): Promise<void>;
  requireReauth(rejectedToken?: string): void;
  getToken(forceRefresh?: boolean): Promise<string>;
  signOut(): void;
  onChange(listener: (state: AuthState) => void): () => void;
}

export interface AuthDependencies {
  loadGis?: () => Promise<void>;
  now?: () => number;
  schedule?: (callback: () => void, delay: number) => number;
  cancelSchedule?: (handle: number) => void;
  /** Where the token survives reloads; defaults to sessionStorage. */
  storage?: AuthStorage;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface TokenError {
  type?: string;
  message?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string }): void;
}

interface TokenClientConfig {
  client_id: string;
  scope: string;
  include_granted_scopes: boolean;
  callback: (response: TokenResponse) => void;
  error_callback?: (error: TokenError) => void;
}

interface Oauth2Namespace {
  initTokenClient(config: TokenClientConfig): TokenClient;
  revoke(token: string, done?: () => void): void;
}

type RequestKind = "silent" | "renew" | "force" | "interactive";

interface ActiveRequest {
  id: number;
  generation: number;
  kind: RequestKind;
  resolve: (token: string) => void;
  reject: (error: Error) => void;
}

function readOauth2(): Oauth2Namespace | undefined {
  const candidate: unknown = Reflect.get(globalThis, "google");
  if (!candidate || typeof candidate !== "object") return undefined;
  // Google Identity Services installs this well-known global namespace.
  const google = candidate as { accounts?: { oauth2?: Oauth2Namespace } };
  return google.accounts?.oauth2;
}

function loadGisScript(): Promise<void> {
  if (readOauth2()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = GIS_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(
      "Google sign-in could not start. Check your connection and try again. If it still fails, " +
      "report this error: Failed to load Google Identity Services (accounts.google.com).",
    ));
    document.head.append(script);
  });
}

export function createAuth(clientId: string, dependencies: AuthDependencies = {}): Auth {
  const loadGis = dependencies.loadGis ?? loadGisScript;
  const now = dependencies.now ?? Date.now;
  const schedule =
    dependencies.schedule ?? ((callback, delay) => window.setTimeout(callback, delay));
  const cancelSchedule = dependencies.cancelSchedule ?? ((handle) => window.clearTimeout(handle));
  const storage = "storage" in dependencies ? dependencies.storage : defaultStorage();
  const listeners = new Set<(state: AuthState) => void>();

  let token: string | null = null;
  let expiresAt: number | null = null;
  let needsReauth = false;
  let timer: number | null = null;
  let gisLoading: Promise<void> | null = null;
  let generation = 0;
  let nextRequestId = 1;
  let active: ActiveRequest | null = null;
  let activePromise: Promise<string> | null = null;

  function ensureGis(): Promise<void> {
    gisLoading ??= loadGis().catch((error) => {
      gisLoading = null;
      throw error;
    });
    return gisLoading;
  }

  function state(): AuthState {
    return { signedIn: token !== null, needsReauth, expiresAt };
  }

  function persist(): void {
    try {
      if (token === null && !needsReauth) storage?.removeItem(AUTH_STORAGE_KEY);
      else storage?.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token, expiresAt, needsReauth }));
    } catch {
      // Storage can be full or blocked; the session then lasts until reload.
    }
  }

  function notify(): void {
    persist();
    const current = state();
    for (const listener of listeners) listener(current);
  }

  function cancelTimer(): void {
    if (timer === null) return;
    cancelSchedule(timer);
    timer = null;
  }

  function scheduleRenewalIn(delay: number, expireOnFire = false): void {
    cancelTimer();
    const scheduledGeneration = generation;
    timer = schedule(
      () => {
        timer = null;
        if (generation !== scheduledGeneration) return;
        if (token === null || expiresAt === null) return;
        if (now() >= expiresAt) {
          token = null;
          expiresAt = null;
          needsReauth = true;
          notify();
          return;
        }
        if (expireOnFire) {
          scheduleRenewalIn(expiresAt - now(), true);
          return;
        }
        if (now() < expiresAt - RENEWAL_MARGIN_MS) {
          scheduleRenewalIn(expiresAt - now() - RENEWAL_MARGIN_MS);
          return;
        }
        // After a reload the Google script may not be loaded yet.
        const renewal = readOauth2()
          ? requestToken("", "renew")
          : ensureGis().then(() => requestToken("", "renew"));
        void renewal.catch(() => {});
      },
      Math.max(0, delay),
    );
  }

  function takeRequest(id: number): ActiveRequest | null {
    if (!active || active.id !== id || active.generation !== generation) return null;
    const request = active;
    active = null;
    activePromise = null;
    return request;
  }

  function rejectRequest(request: ActiveRequest, error: Error): void {
    if (request.kind === "renew") {
      if (token !== null && expiresAt !== null && now() < expiresAt) {
        scheduleRenewalIn(expiresAt - now(), true);
        request.reject(error);
        return;
      }
      token = null;
      expiresAt = null;
      needsReauth = true;
      cancelTimer();
      notify();
      request.reject(new ReauthRequiredError());
      return;
    }

    needsReauth = true;
    if (token !== null && (expiresAt === null || now() >= expiresAt)) {
      token = null;
      expiresAt = null;
      cancelTimer();
    }
    notify();
    request.reject(request.kind === "interactive" ? error : new ReauthRequiredError());
  }

  function settle(id: number, response: TokenResponse): void {
    const request = takeRequest(id);
    if (!request) return;
    const accessToken = response.access_token;
    if (response.error || accessToken === undefined) {
      rejectRequest(
        request,
        new Error(response.error_description ?? response.error ?? "Google sign-in failed"),
      );
      return;
    }
    token = accessToken;
    expiresAt = now() + Number(response.expires_in ?? DEFAULT_LIFETIME_SECONDS) * 1000;
    needsReauth = false;
    scheduleRenewalIn(expiresAt - now() - RENEWAL_MARGIN_MS);
    notify();
    request.resolve(accessToken);
  }

  function failRequest(id: number, error?: TokenError): void {
    const request = takeRequest(id);
    if (!request) return;
    rejectRequest(request, new Error(error?.message ?? error?.type ?? "Google sign-in failed"));
  }

  function requestToken(prompt: string | undefined, kind: RequestKind): Promise<string> {
    if (active !== null && activePromise !== null) {
      if (kind === "force" && active.kind === "renew") active.kind = "force";
      return activePromise;
    }
    const id = nextRequestId;
    nextRequestId += 1;
    const requestGeneration = generation;
    const promise = new Promise<string>((resolve, reject) => {
      active = { id, generation: requestGeneration, kind, resolve, reject };
      try {
        const oauth2 = readOauth2();
        if (!oauth2) throw new Error("Google Identity Services is not loaded");
        const client = oauth2.initTokenClient({
          client_id: clientId,
          scope: SCOPE,
          include_granted_scopes: false,
          callback: (response) => settle(id, response),
          error_callback: (error) => failRequest(id, error),
        });
        client.requestAccessToken(prompt === undefined ? undefined : { prompt });
      } catch (error) {
        active = null;
        activePromise = null;
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    if (active?.id === id) activePromise = promise;
    return promise;
  }

  // Restore this tab's session: a live token signs the user straight back in;
  // an expired one asks for a one-click reauthorization instead of a sign-out.
  const stored = readStored(storage);
  if (stored?.token && stored.expiresAt !== null && !stored.needsReauth && now() < stored.expiresAt) {
    token = stored.token;
    expiresAt = stored.expiresAt;
    scheduleRenewalIn(expiresAt - now() - RENEWAL_MARGIN_MS);
  } else if (stored) {
    needsReauth = true;
    persist();
  }

  async function getToken(forceRefresh = false): Promise<string> {
    if (needsReauth) throw new ReauthRequiredError();
    const valid = token !== null && expiresAt !== null && now() < expiresAt;
    if (!forceRefresh && valid && token !== null) return token;
    if (token !== null && !valid) {
      token = null;
      expiresAt = null;
      cancelTimer();
      needsReauth = true;
      notify();
      throw new ReauthRequiredError();
    }
    await ensureGis();
    const kind: RequestKind = forceRefresh ? "force" : "silent";
    try {
      return await requestToken("", kind);
    } catch (error) {
      throw needsReauth ? new ReauthRequiredError() : error;
    }
  }

  return {
    async signIn() {
      if (token !== null && expiresAt !== null && now() < expiresAt && !needsReauth) return;
      await ensureGis();
      await requestToken(undefined, "interactive");
    },

    async reauthorize() {
      await ensureGis();
      await requestToken(undefined, "interactive");
    },

    getToken,

    requireReauth(rejectedToken) {
      if (active?.kind === "interactive" || (token !== null && token !== rejectedToken)) return;
      generation += 1;
      cancelTimer();
      const request = active;
      active = null;
      activePromise = null;
      request?.reject(new ReauthRequiredError());
      token = null;
      expiresAt = null;
      needsReauth = true;
      notify();
    },

    signOut() {
      const current = token;
      generation += 1;
      token = null;
      expiresAt = null;
      needsReauth = false;
      cancelTimer();
      const request = active;
      active = null;
      activePromise = null;
      request?.reject(new Error("Signed out"));
      if (current !== null) readOauth2()?.revoke(current);
      notify();
    },

    onChange(listener) {
      listeners.add(listener);
      listener(state());
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
