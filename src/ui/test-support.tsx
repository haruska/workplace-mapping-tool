import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach } from "vitest";
import type { GoogleApi } from "../google/api";
import type { Auth, AuthState } from "../google/auth";
import { FakeGoogle, type FakeGoogleOptions, type FakeSheetInit } from "../google/fake";
import type { ContactMapping, Workspace } from "../model/types";
import { setupWorkbook } from "../sync/connect";
import { createStore, type WmtStore } from "../sync/store";
import { App, type AppProps } from "./App";

afterEach(() => {
  cleanup();
  sessionStorage.clear();
  localStorage.clear();
});

export const file = "workbook";

interface FakeSheetOptions {
  grid: string[][];
  sheetId?: number;
  title?: string;
  validations?: FakeSheetInit["validations"];
  numberFormats?: FakeSheetInit["numberFormats"];
  extraSheets?: FakeSheetInit[];
  tagBudget?: FakeGoogleOptions["tagBudget"];
  user?: FakeGoogleOptions["user"];
}

export function fakeGoogle({
  grid,
  sheetId = 1,
  title = "Contacts",
  validations,
  numberFormats,
  extraSheets = [],
  tagBudget,
  user,
}: FakeSheetOptions): FakeGoogle {
  return new FakeGoogle({
    ...(tagBudget === undefined ? {} : { tagBudget }),
    ...(user === undefined ? {} : { user }),
    files: [
      {
        id: file,
        name: "Workbook",
        sheets: [
          {
            sheetId,
            title,
            grid,
            ...(validations === undefined ? {} : { validations }),
            ...(numberFormats === undefined ? {} : { numberFormats }),
          },
          ...extraSheets,
        ],
      },
    ],
  });
}

export async function openWorkspace(
  api: FakeGoogle,
  mapping: ContactMapping = { name: "Name", email: "Email" },
) {
  await setupWorkbook(api, file, { sheetId: 1, mapping });
  const store = createStore(api, file);
  await store.actions.reload();
  return store;
}

export function workspaceOf(store: WmtStore): Workspace {
  const workspace = store.get().workspace;
  if (!workspace) throw new Error("The workbook did not load.");
  return workspace;
}

export function stubAuth(initial: Partial<AuthState> = {}): Auth {
  let state: AuthState = {
    signedIn: false,
    needsReauth: false,
    expiresAt: null,
    ...initial,
  };
  const listeners = new Set<(state: AuthState) => void>();
  function publish(patch: Partial<AuthState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener(state);
  }
  return {
    async signIn() {
      publish({ signedIn: true });
    },
    async reauthorize() {
      publish({ signedIn: true, needsReauth: false });
    },
    requireReauth() {
      publish({ needsReauth: true });
    },
    async getToken() {
      return "fake-token";
    },
    signOut() {
      publish({ signedIn: false, needsReauth: false });
    },
    onChange(listener) {
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Renders the app with a fake Google API, signs in, and picks the workbook. */
export async function openApp(api: GoogleApi, props: Partial<AppProps> = {}) {
  const auth = props.auth ?? stubAuth();
  render(
    <App
      auth={auth}
      createApi={() => api}
      pick={async () => ({ id: file, name: "Workbook" })}
      copyText={async () => {}}
      {...props}
    />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
  fireEvent.click(await screen.findByRole("button", { name: "Browse Drive" }));
  return auth;
}
