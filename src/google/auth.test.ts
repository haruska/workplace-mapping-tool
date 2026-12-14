import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUTH_STORAGE_KEY, createAuth, ReauthRequiredError, type Auth, type AuthState, type AuthStorage } from "./auth";
import { createHttpApi } from "./http";

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface TokenClientInput {
  client_id?: string;
  scope?: string;
  include_granted_scopes?: boolean;
  callback: (response: TokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
}

let now = 0;
let requests: Array<{ prompt?: string }> = [];
let configs: TokenClientInput[] = [];
let revoked: string[] = [];
let nextResponse: TokenResponse | null = null;

function deliver(input: TokenClientInput, response: TokenResponse): void {
  if (response.error) {
    input.error_callback?.({ type: response.error, message: response.error_description });
  } else {
    input.callback(response);
  }
}

function installGis(): void {
  Reflect.set(globalThis, "google", {
    accounts: {
      oauth2: {
        initTokenClient(input: TokenClientInput) {
          configs.push(input);
          return {
            requestAccessToken(overrides?: { prompt?: string }) {
              requests.push(overrides ?? {});
              const response = nextResponse;
              nextResponse = null;
              if (response) deliver(input, response);
            },
          };
        },
        revoke(token: string) {
          revoked.push(token);
        },
      },
    },
  });
}

function memoryStorage(): AuthStorage & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

function createFakeAuth(storage: AuthStorage = memoryStorage()) {
  installGis();
  const timers: Array<{ callback: () => void; delay: number }> = [];
  const auth = createAuth("client-id", {
    loadGis: async () => {},
    now: () => now,
    schedule: (callback, delay) => {
      timers.push({ callback, delay });
      return timers.length;
    },
    cancelSchedule: () => {},
    storage,
  });
  return { auth, timers };
}

function trackStates(auth: Auth): AuthState[] {
  const states: AuthState[] = [];
  auth.onChange((state) => states.push(state));
  return states;
}

beforeEach(() => {
  now = 1_000_000;
  requests = [];
  configs = [];
  revoked = [];
  nextResponse = null;
  Reflect.deleteProperty(globalThis, "google");
});

describe("createAuth", () => {
  it("signs in with drive.file only and caches the token until five minutes before expiry", async () => {
    const { auth, timers } = createFakeAuth();
    nextResponse = { access_token: "token-1", expires_in: 3600 };

    await auth.signIn();

    expect(requests).toEqual([{}]);
    expect(configs[0].client_id).toBe("client-id");
    expect(configs[0].scope).toBe("https://www.googleapis.com/auth/drive.file");
    expect(configs[0].include_granted_scopes).toBe(false);
    expect(timers[0].delay).toBe(3600_000 - 5 * 60 * 1000);
    expect(await auth.getToken()).toBe("token-1");
    expect(requests).toHaveLength(1);
  });

  it("refreshes silently when forced after a rejected token", async () => {
    const { auth } = createFakeAuth();
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    nextResponse = { access_token: "token-2", expires_in: 3600 };
    expect(await auth.getToken(true)).toBe("token-2");
    expect(requests[1]).toEqual({ prompt: "" });
  });

  it("silently renews five minutes before expiry", async () => {
    const { auth, timers } = createFakeAuth();
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 55 * 60 * 1000;
    nextResponse = { access_token: "token-2", expires_in: 3600 };
    timers[0].callback();

    expect(requests[1]).toEqual({ prompt: "" });
    expect(await auth.getToken()).toBe("token-2");
  });

  it("keeps the still-valid token when a proactive renewal popup fails", async () => {
    const { auth, timers } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 55 * 60 * 1000;
    nextResponse = { error: "popup_failed_to_open", error_description: "blocked" };
    timers[0].callback();

    expect(requests[1]).toEqual({ prompt: "" });
    expect(await auth.getToken()).toBe("token-1");
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: false });
    expect(timers[1].delay).toBe(5 * 60 * 1000);
  });

  it("requires reauthorization when the post-failure expiry timer fires", async () => {
    const { auth, timers } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 55 * 60 * 1000;
    nextResponse = { error: "popup_failed_to_open", error_description: "blocked" };
    timers[0].callback();
    expect(timers[1].delay).toBe(5 * 60 * 1000);

    now += 5 * 60 * 1000;
    timers[1].callback();

    expect(requests).toHaveLength(2);
    expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: true });
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("requires reauthorization when a backgrounded renewal timer wakes after expiry", async () => {
    const { auth, timers } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 3600 * 1000 + 1000;
    timers[0].callback();

    expect(requests).toHaveLength(1);
    expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: true });
    expect(timers).toHaveLength(1);
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it("requireReauth clears the token and blocks getToken until reauthorized", async () => {
    const { auth } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    auth.requireReauth("token-1");

    expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: true });
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);

    nextResponse = { access_token: "token-2", expires_in: 3600 };
    await auth.reauthorize();
    expect(await auth.getToken()).toBe("token-2");
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: false });
  });

  it("does not invalidate a held token without identifying it", async () => {
    const { auth } = createFakeAuth();
    nextResponse = { access_token: "token-1" };
    await auth.signIn();

    auth.requireReauth();

    await expect(auth.getToken()).resolves.toBe("token-1");
  });

  it("requires reauthorization on a terminal 401 when no token is held", async () => {
    const { auth } = createFakeAuth();
    const states = trackStates(auth);

    auth.requireReauth("rejected-token");

    expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: true });
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);
  });

  it.each(["during", "after"] as const)(
    "ignores a delayed terminal 401 arriving %s interactive reauthorization",
    async (arrival) => {
      const { auth } = createFakeAuth();
      const states = trackStates(auth);
      nextResponse = { access_token: "initial-token" };
      await auth.signIn();

      const unauthorized = () => new Response(null, { status: 401 });
      const terminalResponses: Array<() => void> = [];
      const api = createHttpApi(auth.getToken, {
        onUnauthorized: auth.requireReauth,
        fetch: async (_input, init) => {
          const bearer = new Headers(init?.headers).get("authorization");
          if (bearer === "Bearer initial-token") return unauthorized();
          expect(bearer).toBe("Bearer retry-token");
          return new Promise<Response>((resolve) => {
            terminalResponses.push(() => resolve(unauthorized()));
          });
        },
      });

      const first = expect(api.file("first")).rejects.toMatchObject({ status: 401 });
      const second = expect(api.file("second")).rejects.toMatchObject({ status: 401 });
      await vi.waitFor(() => expect(requests).toEqual([{}, { prompt: "" }]));
      deliver(configs[1], { access_token: "retry-token" });
      await vi.waitFor(() => expect(terminalResponses).toHaveLength(2));

      terminalResponses[0]();
      await first;
      expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: true });

      const reauthorizing = auth.reauthorize().then(
        () => "authorized",
        (error: unknown) => error,
      );
      await vi.waitFor(() => expect(requests).toEqual([{}, { prompt: "" }, {}]));
      if (arrival === "after") {
        deliver(configs[2], { access_token: "reauthorized-token" });
        await expect(reauthorizing).resolves.toBe("authorized");
      }

      terminalResponses[1]();
      await second;
      if (arrival === "during") {
        deliver(configs[2], { access_token: "reauthorized-token" });
        await expect(reauthorizing).resolves.toBe("authorized");
      }

      expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: false });
      await expect(auth.getToken()).resolves.toBe("reauthorized-token");
    },
  );

  it("needs reauthorization when a forced refresh popup fails and recovers through reauthorize", async () => {
    const { auth } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    nextResponse = { error: "popup_closed" };
    await expect(auth.getToken(true)).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: true });
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(requests).toHaveLength(2);

    nextResponse = { access_token: "token-2", expires_in: 3600 };
    await auth.reauthorize();

    expect(await auth.getToken()).toBe("token-2");
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: false });
    expect(requests[2]).toEqual({});
  });

  it("promotes a shared timer renewal to a forced request when a 401 joins it", async () => {
    const { auth, timers } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 55 * 60 * 1000;
    nextResponse = null;
    timers[0].callback();
    expect(requests).toHaveLength(2);

    const forced = auth.getToken(true);
    await Promise.resolve();
    await Promise.resolve();
    configs[1].error_callback?.({ type: "popup_closed", message: "blocked" });

    await expect(forced).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(requests).toHaveLength(2);
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: true });
  });

  it("requires reauthorization once the token expires without opening a popup", async () => {
    const { auth } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 3600 * 1000;
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);
    expect(requests).toHaveLength(1);
    expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: true });
  });

  it("ignores stale renewal responses after sign-out and during a new sign-in", async () => {
    const { auth, timers } = createFakeAuth();
    const states = trackStates(auth);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();

    now += 55 * 60 * 1000;
    nextResponse = null;
    timers[0].callback();
    expect(requests).toHaveLength(2);

    auth.signOut();
    configs[1].callback({ access_token: "stale", expires_in: 3600 });
    expect(states.at(-1)).toMatchObject({ signedIn: false, needsReauth: false });

    nextResponse = null;
    const signing = auth.signIn();
    await Promise.resolve();
    configs[1].callback({ access_token: "stale-again", expires_in: 3600 });
    expect(states.at(-1)?.signedIn).toBe(false);

    configs[2].callback({ access_token: "token-2", expires_in: 3600 });
    await signing;

    expect(await auth.getToken()).toBe("token-2");
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: false });
  });

  it("notifies listeners and revokes the token on sign out", async () => {
    const { auth } = createFakeAuth();
    const states = trackStates(auth);

    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();
    auth.signOut();

    expect(revoked).toEqual(["token-1"]);
    expect(states.map((state) => state.signedIn)).toEqual([false, true, false]);
  });

  it("keeps the session across a reload until the token expires", async () => {
    const storage = memoryStorage();
    const first = createFakeAuth(storage).auth;
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await first.signIn();

    // A reload builds a new auth object from the same tab's storage.
    const { auth: reloaded, timers } = createFakeAuth(storage);
    const states = trackStates(reloaded);
    expect(states[0]).toEqual({ signedIn: true, needsReauth: false, expiresAt: now + 3600_000 });
    expect(await reloaded.getToken()).toBe("token-1");
    expect(requests).toHaveLength(1);
    expect(timers[0].delay).toBe(3600_000 - 5 * 60 * 1000);
  });

  it("asks to continue after a reload past expiry, then signs in with one request", async () => {
    const storage = memoryStorage();
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await createFakeAuth(storage).auth.signIn();
    now += 3600_000;

    const { auth } = createFakeAuth(storage);
    const states = trackStates(auth);
    expect(states[0]).toMatchObject({ signedIn: false, needsReauth: true });
    await expect(auth.getToken()).rejects.toBeInstanceOf(ReauthRequiredError);

    nextResponse = { access_token: "token-2", expires_in: 3600 };
    await auth.reauthorize();
    expect(requests).toHaveLength(2);
    expect(states.at(-1)).toMatchObject({ signedIn: true, needsReauth: false });
    expect(JSON.parse(storage.items.get(AUTH_STORAGE_KEY)!)).toMatchObject({ token: "token-2" });
  });

  it("clears the stored session on sign out", async () => {
    const storage = memoryStorage();
    const { auth } = createFakeAuth(storage);
    nextResponse = { access_token: "token-1", expires_in: 3600 };
    await auth.signIn();
    expect(storage.items.has(AUTH_STORAGE_KEY)).toBe(true);

    auth.signOut();
    expect(storage.items.has(AUTH_STORAGE_KEY)).toBe(false);
    expect(trackStates(createFakeAuth(storage).auth)[0]).toMatchObject({ signedIn: false, needsReauth: false });
  });
});
