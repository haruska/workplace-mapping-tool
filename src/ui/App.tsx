import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type { GoogleApi } from "../google/api";
import { GraphView } from "../graph/GraphView";
import { createAuth, ReauthRequiredError, type Auth, type AuthState } from "../google/auth";
import { createHttpApi, type TokenProvider } from "../google/http";
import { isSpreadsheetId, pickSpreadsheet, spreadsheetIdFromUrl, WRONG_SPREADSHEET } from "../google/picker";
import type { ContactMapping, FieldType } from "../model/types";
import { createStore, type WmtStore } from "../sync/store";
import { watchChanges } from "../sync/watch";
import { Connect, type SetupContact } from "./Connect";
import { GroupsView } from "./GroupsView";
import { ImportDialog } from "../import/ImportDialog";
import { Landing } from "./Landing";
import { NeedsAttention } from "./NeedsAttention";
import { PeopleView } from "./PeopleView";
import { PersonPanel } from "./PersonPanel";
import { TrashView } from "./TrashView";
import "./App.css";

export type AppView = "landing" | "connect" | "people" | "graphs" | "groups" | "trash" | "import";
type WorkspaceView = Exclude<AppView, "landing" | "connect">;

export interface AppProps {
  auth?: Auth;
  createApi?: (getToken: TokenProvider) => GoogleApi;
  pick?: typeof pickSpreadsheet;
  copyText?: (text: string) => Promise<void>;
  /** Filled by the graph task. */
  graphsView?: ReactNode;
  /** Filled by the groups task. */
  groupsView?: ReactNode;
  /** Filled by the CSV import task. */
  importView?: ReactNode;
}

const VIEWS: Array<[WorkspaceView, string]> = [
  ["people", "People"],
  ["graphs", "Graphs"],
  ["groups", "Groups"],
  ["trash", "Trash"],
  ["import", "Import"],
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const COPY_REQUIRED = "That is the Juniper Hotel template. Make your own copy in Google Drive and select the copy instead.";

export function App({
  auth: providedAuth,
  createApi,
  pick = pickSpreadsheet,
  copyText,
  graphsView,
  groupsView,
  importView,
}: AppProps) {
  const templateId: unknown = import.meta.env.VITE_JUNIPER_TEMPLATE_ID;
  const auth = useMemo(
    () => providedAuth ?? createAuth(import.meta.env.VITE_GOOGLE_CLIENT_ID),
    [providedAuth],
  );
  const api = useMemo(
    () =>
      (
        createApi ??
        ((getToken: TokenProvider) =>
          createHttpApi(getToken, {
            onUnauthorized: (rejectedToken) => auth.requireReauth(rejectedToken),
          }))
      )(auth.getToken),
    [auth, createApi],
  );
  const [authState, setAuthState] = useState<AuthState>({
    signedIn: false,
    needsReauth: false,
    expiresAt: null,
  });
  const [fileId, setFileId] = useState<string>();
  const [store, setStore] = useState<WmtStore>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [sheetUrl, setSheetUrl] = useState(() => {
    const id = new URLSearchParams(window.location.search).get("sheet");
    return isSpreadsheetId(id) ? `https://docs.google.com/spreadsheets/d/${id}/edit` : "";
  });

  useEffect(() => auth.onChange(setAuthState), [auth]);

  useEffect(() => {
    if (!fileId) {
      setStore(undefined);
      return;
    }
    const created = createStore(api, fileId);
    setStore(created);
    void created.actions.reload();
    return watchChanges(api, fileId, () => created.actions.reload(), {
      // Sharing changes do not move the file's change marker, so reload when the
      // sheet's edit permission differs from what this store last loaded.
      onPermission: (canEdit) => {
        const current = created.get();
        if (current.status === "ready" && canEdit !== current.canEdit) {
          void created.actions.reload();
        }
      },
    });
  }, [api, fileId]);

  async function chooseFile(focusByUrl: boolean) {
    if (busy) return;
    const expectedId = focusByUrl ? spreadsheetIdFromUrl(sheetUrl) : undefined;
    if (focusByUrl && !expectedId) {
      setError("Copy the URL from your spreadsheet in Google Sheets, or choose Browse Google Drive.");
      return;
    }
    if (expectedId && expectedId === templateId) {
      setError(COPY_REQUIRED);
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const token = await auth.getToken();
      const picked = await pick(token, expectedId ? { fileId: expectedId } : {});
      if (!picked) {
        if (expectedId) {
          setError("If your copy did not appear, check that this Google account can open it, then try Browse Google Drive.");
        }
      } else if (expectedId && picked.id !== expectedId) {
        setError(WRONG_SPREADSHEET);
      } else if (picked.id === templateId) {
        setError(COPY_REQUIRED);
      } else {
        setFileId(picked.id);
      }
    } catch (reason) {
      if (!(reason instanceof ReauthRequiredError)) setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await auth.signIn();
    } catch (reason) {
      if (!(reason instanceof ReauthRequiredError)) setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function continueAuth() {
    try {
      await auth.reauthorize();
      if (store) await store.actions.reload();
    } catch (reason) {
      setError(errorMessage(reason));
    }
  }

  function signOut() {
    auth.signOut();
    setFileId(undefined);
    setStore(undefined);
    setSheetUrl("");
    setError(undefined);
  }

  const copy = copyText ?? ((text: string) => navigator.clipboard.writeText(text));

  return (
    <div className="app-shell">
      {authState.needsReauth && (
        <div className="banner banner-warning" role="alert">
          <span>Google needs you to sign in again to keep using this sheet.</span>
          <button type="button" onClick={() => void continueAuth()}>
            Continue
          </button>
        </div>
      )}
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {!authState.signedIn || fileId === undefined ? (
        <Landing
          signedIn={authState.signedIn}
          busy={busy}
          onSignIn={() => void signIn()}
          templateUrl={isSpreadsheetId(templateId)
            ? `https://docs.google.com/spreadsheets/d/${templateId}/copy`
            : undefined}
          sheetUrl={sheetUrl}
          onSheetUrlChange={setSheetUrl}
          onChooseFile={(focused) => void chooseFile(focused)}
          onSignOut={signOut}
        />
      ) : store === undefined ? (
        <p className="app-loading">Opening the sheet…</p>
      ) : (
        <WorkspaceScreen
          key={fileId}
          store={store}
          api={api}
          fileId={fileId}
          graphsView={graphsView}
          groupsView={groupsView}
          importView={importView}
          onShare={async () => {
            await copy(
              `${window.location.origin}${window.location.pathname}?sheet=${encodeURIComponent(fileId)}`,
            );
          }}
          onSignOut={signOut}
        />
      )}
    </div>
  );
}

interface WorkspaceScreenProps {
  store: WmtStore;
  api: GoogleApi;
  fileId: string;
  graphsView?: ReactNode;
  groupsView?: ReactNode;
  importView?: ReactNode;
  onShare: () => Promise<void>;
  onSignOut: () => void;
}

function WorkspaceScreen({
  store,
  api,
  fileId,
  graphsView,
  groupsView,
  importView,
  onShare,
  onSignOut,
}: WorkspaceScreenProps) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const [view, setView] = useState<WorkspaceView>("people");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  const workspace = state.workspace;
  const person = selectedId === null ? undefined : workspace?.people.find((row) => row.id === selectedId);

  const openPerson = useCallback((id: string) => {
    setView("people");
    setSelectedId(id);
  }, []);

  async function share() {
    setNotice(undefined);
    try {
      await onShare();
      setNotice("App link copied. It does not grant Sheet access. Manage access in Google Sheets.");
    } catch {
      setNotice("Could not copy the app link. Check your browser's clipboard permissions and try again.");
    }
  }

  async function deletePerson(id: string) {
    const result = await store.actions.deletePerson(id);
    if (result !== undefined) setSelectedId(null);
  }

  function setup(contact: SetupContact) {
    void store.actions.setup(contact);
  }

  function remap(mapping: ContactMapping) {
    void store.actions.remapContact(mapping);
  }

  const unmapped = workspace?.issues.filter(
    (issue) => issue.kind === "unmapped-header" && issue.tab === "contact",
  );

  let content: ReactNode;
  if (state.status === "needs-setup") {
    content = state.canEdit ? (
      <Connect api={api} fileId={fileId} mode="setup" onSetup={setup} />
    ) : (
      <p className="notice-panel">
        This sheet is not connected to WMT yet. An editor must choose the contact tab before anyone
        can use it.
      </p>
    );
  } else if (state.status === "loading") {
    content = <p className="notice-panel">Opening the sheet…</p>;
  } else if (state.status === "error" || workspace === undefined) {
    content = (
      <section className="notice-panel">
        <p>{state.error ?? "The sheet could not be opened."}</p>
        <button type="button" onClick={() => void store.actions.reload()}>
          Try again
        </button>
      </section>
    );
  } else if (state.canEdit && unmapped && unmapped.length > 0) {
    content = (
      <>
        <p className="banner banner-warning">{unmapped.map((issue) => issue.message).join(" ")}</p>
        <Connect
          api={api}
          fileId={fileId}
          mode="remap"
          initialSheetId={workspace.settings.contactSheetId}
          initialMapping={workspace.settings.mapping}
          onRemap={remap}
        />
      </>
    );
  } else {
    content = (
      <>
        {!state.canEdit && (
          <p className="banner banner-viewer">
            You can view this map. Ask the sheet's owner for edit access to make changes.
          </p>
        )}
        {!state.canEdit && unmapped && unmapped.length > 0 && (
          <p className="banner">
            Some contact columns are missing from the sheet. Ask the sheet's owner to restore the
            headers WMT needs.
          </p>
        )}
        <NeedsAttention
          issues={workspace.issues}
          canEdit={state.canEdit}
          onResolveDuplicate={(tab, keepRow, id) => store.actions.resolveDuplicate(tab, keepRow, id)}
        />
        {view === "people" && (
          <PeopleView
            workspace={workspace}
            canEdit={state.canEdit}
            onOpenPerson={openPerson}
            onAddPerson={(values) => store.actions.addPerson(values)}
          />
        )}
        {view === "graphs" &&
          (graphsView ?? (
            <GraphView
              workspace={workspace}
              canEdit={state.canEdit}
              actions={store.actions}
              onOpenPerson={openPerson}
            />
          ))}
        {view === "groups" &&
          (groupsView ?? (
            <GroupsView
              workspace={workspace}
              canEdit={state.canEdit}
              actions={store.actions}
            />
          ))}
        {view === "trash" && (
          <TrashView
            workspace={workspace}
            canEdit={state.canEdit}
            onRestore={(tab, ids) => store.actions.restore(tab, ids)}
            onEmptyTrash={() => store.actions.emptyTrash()}
          />
        )}
        {view === "import" &&
          (importView ?? (
            <ImportDialog
              workspace={workspace}
              canEdit={state.canEdit}
              actions={store.actions}
            />
          ))}
      </>
    );
  }

  return (
    <div className="workspace">
      <aside className="app-sidebar">
        <div className="brand">
          <span aria-hidden="true">WM</span>
          <div>
            <h1>Workplace Mapping</h1>
            <small>Stored in your Google Sheet</small>
          </div>
        </div>
        <nav className="view-nav" aria-label="Views">
          {VIEWS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={view === id ? "page" : undefined}
              onClick={() => {
                setView(id);
                setSelectedId(null);
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-actions">
          <button type="button" onClick={() => void share()}>
            Copy app link
          </button>
          <button type="button" onClick={onSignOut}>
            Sign out
          </button>
        </div>
        {notice && (
          <p className="sidebar-notice" role="status">
            {notice}
          </p>
        )}
      </aside>
      <main className="workspace-main">
        {(state.saving === "saving" || state.saving === "saved") && (
          <p className="save-status" role="status">
            {state.saving === "saving" ? "Saving…" : "Saved"}
          </p>
        )}
        {state.error && (
          <p className="banner banner-error" role="alert">
            {state.error}
          </p>
        )}
        {content}
      </main>
      {view === "people" && workspace && person && (
        <aside className="detail-panel">
          <PersonPanel
            key={person.id}
            workspace={workspace}
            person={person}
            fileId={fileId}
            canEdit={state.canEdit}
            meEmail={state.me?.email}
            onClose={() => setSelectedId(null)}
            onEditPerson={store.actions.editPerson}
            onDeletePerson={deletePerson}
            onAddField={(header: string, type: FieldType, options: string[]) =>
              store.actions.addField("contact", header, type, options)
            }
            onAddLogField={(header: string, type: FieldType, options: string[]) =>
              store.actions.addField("logs", header, type, options)
            }
            onAddLogOption={(header: string, option: string) =>
              store.actions.addOption("logs", header, option)
            }
            onAddOption={(header: string, option: string) =>
              store.actions.addOption("contact", header, option)
            }
            onRenameField={(header: string, to: string) =>
              store.actions.renameField("contact", header, to)
            }
            onRenameOption={(header: string, from: string, to: string) =>
              store.actions.renameOption("contact", header, from, to)
            }
            onRemoveOption={(header: string, option: string) =>
              store.actions.removeOption("contact", header, option)
            }
            onRenameLogField={(header: string, to: string) =>
              store.actions.renameField("logs", header, to)
            }
            onRenameLogOption={(
              header: string,
              from: string,
              to: string,
            ) => store.actions.renameOption("logs", header, from, to)}
            onRemoveLogOption={(header: string, option: string) =>
              store.actions.removeOption("logs", header, option)
            }
            onAddLog={(log) => store.actions.addLog(log)}
            onEditLog={store.actions.editLog}
            onDeleteLog={(id) => store.actions.deleteLog(id)}
          />
        </aside>
      )}
    </div>
  );
}
