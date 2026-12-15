import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { ArrowLeftRight, Link, LogOut, Menu, Network, Upload, Users, UsersRound, X, type LucideIcon } from "lucide-react";
import { GoogleApiError, type GoogleApi } from "../google/api";
import { GraphView } from "../graph/GraphView";
import { createAuth, ReauthRequiredError, type Auth, type AuthState } from "../google/auth";
import { createHttpApi, type TokenProvider } from "../google/http";
import { isSpreadsheetId, pickSpreadsheet, spreadsheetIdFromUrl, WRONG_SPREADSHEET } from "../google/picker";
import type { ContactMapping, Person } from "../model/types";
import { setupWorkbook } from "../sync/connect";
import { createStore, type LogDraft, type WmtStore } from "../sync/store";
import { watchChanges } from "../sync/watch";
import { Connect, type SetupContact } from "./Connect";
import { GroupsView } from "./GroupsView";
import { ImportDialog } from "../import/ImportDialog";
import { Landing } from "./Landing";
import { NeedsAttention } from "./NeedsAttention";
import { PeopleView } from "./PeopleView";
import { PersonPanel } from "./PersonPanel";
import { PersonForm } from "./PersonForm";
import { FieldsPage } from "./FieldsPage";
import { lastSheet, lastView } from "./session";
import "./App.css";

export type AppView = "landing" | "connect" | "people" | "fields" | "graphs" | "groups" | "import";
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
  ["import", "Import"],
];

const VIEW_ICONS: Partial<Record<WorkspaceView, LucideIcon>> = {
  people: Users,
  graphs: Network,
  groups: UsersRound,
  import: Upload,
};

function ViewIcon({ view }: { view: WorkspaceView }) {
  const Icon = VIEW_ICONS[view];
  return Icon ? <Icon size={16} aria-hidden="true" /> : null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const COPY_REQUIRED = "That is the Juniper Hotel template. Make your own copy in Google Drive and select the copy instead.";
const BLANK_HEADERS = { name: "Name", email: "Email", phone: "Phone" } as const;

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
  // Reopen the last Sheet after sign-in, unless a shared link names another.
  const [fileId, setFileId] = useState<string | undefined>(() => {
    const remembered = lastSheet.get()?.id;
    const linked = new URLSearchParams(window.location.search).get("sheet");
    return isSpreadsheetId(linked) && linked !== remembered ? undefined : remembered;
  });
  const [store, setStore] = useState<WmtStore>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** A Sheet this app created whose setup has not finished; retries reuse it. */
  const [createdId, setCreatedId] = useState<string>();
  const [sheetUrl, setSheetUrl] = useState(() => {
    const id = new URLSearchParams(window.location.search).get("sheet");
    return isSpreadsheetId(id) ? `https://docs.google.com/spreadsheets/d/${id}/edit` : "";
  });

  useEffect(() => auth.onChange(setAuthState), [auth]);

  const signedIn = authState.signedIn;
  useEffect(() => {
    if (!fileId || !signedIn) {
      setStore(undefined);
      return;
    }
    const created = createStore(api, fileId);
    setStore(created);
    void created.actions.reload().then(async () => {
      if (created.get().status !== "error") return;
      // Forget a Sheet this account can no longer open (deleted, unshared, or
      // another Google account) and return to the connect screen.
      try {
        await api.file(fileId);
      } catch (reason) {
        if (reason instanceof GoogleApiError && [403, 404].includes(reason.status)) {
          if (lastSheet.get()?.id === fileId) lastSheet.set(undefined);
          setFileId(undefined);
          setError("Couldn't open your last Sheet. Choose it again or create a new one.");
        }
      }
    });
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
  }, [api, fileId, signedIn]);

  function openSheet(id: string, title?: string) {
    lastSheet.set({ id, ...(title ? { title } : {}) });
    lastView.set(undefined);
    setFileId(id);
  }

  async function chooseFile(focusByUrl: boolean) {
    if (busy) return;
    const expectedId = focusByUrl ? spreadsheetIdFromUrl(sheetUrl) : undefined;
    if (focusByUrl && !expectedId) {
      setError(sheetUrl.trim()
        ? "That isn't a Google Sheets link. Copy it from the Sheet's address bar, or use Browse Drive."
        : "Paste a Google Sheets link, or use Browse Drive.");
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
          setError("If your Sheet did not appear, check that this Google account can open it, then try Browse Drive.");
        }
      } else if (expectedId && picked.id !== expectedId) {
        setError(WRONG_SPREADSHEET);
      } else if (picked.id === templateId) {
        setError(COPY_REQUIRED);
      } else {
        openSheet(picked.id, picked.name);
      }
    } catch (reason) {
      if (!(reason instanceof ReauthRequiredError)) setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  async function createSheet(title: string) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      let id = createdId;
      let sheetId: number | undefined;
      if (id === undefined) {
        const created = await api.createSpreadsheet(title, "Contacts", Object.values(BLANK_HEADERS));
        id = created.id;
        sheetId = created.sheetId;
        setCreatedId(id);
      }
      // On a retry the Contacts tab already exists; setup finds or finishes it.
      sheetId ??= (await api.sheets(id)).find((sheet) => sheet.title === "Contacts")?.sheetId ?? 0;
      await setupWorkbook(api, id, { sheetId, mapping: { ...BLANK_HEADERS } });
      setCreatedId(undefined);
      openSheet(id, title);
    } catch (reason) {
      if (!(reason instanceof ReauthRequiredError)) {
        setError(`Couldn't create the Sheet. Try again. (${errorMessage(reason)})`);
      }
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
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await auth.reauthorize();
      if (store) await store.actions.reload();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    auth.signOut();
    // The remembered Sheet is not sensitive and reopens at the next sign-in.
    lastView.set(undefined);
    setFileId(lastSheet.get()?.id);
    setStore(undefined);
    setSheetUrl("");
    setCreatedId(undefined);
    setError(undefined);
  }

  const copy = copyText ?? ((text: string) => navigator.clipboard.writeText(text));

  return (
    <div className="app-shell">
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}
      {authState.needsReauth ? (
        <Landing signedIn={false} resume busy={busy} onSignIn={() => void continueAuth()} />
      ) : !authState.signedIn || fileId === undefined ? (
        <Landing
          signedIn={authState.signedIn}
          busy={busy}
          onSignIn={() => void signIn()}
          sheetUrl={sheetUrl}
          onSheetUrlChange={setSheetUrl}
          onChooseFile={(focused) => void chooseFile(focused)}
          onCreateSheet={(title) => void createSheet(title)}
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
          onSwitchSheet={() => {
            lastView.set(undefined);
            setFileId(undefined);
          }}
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
  onSwitchSheet: () => void;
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
  onSwitchSheet,
}: WorkspaceScreenProps) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  const [view, setViewState] = useState<WorkspaceView>(() => {
    const saved = lastView.get();
    return VIEWS.some(([id]) => id === saved) ? (saved as WorkspaceView) : "people";
  });
  const setView = useCallback((next: WorkspaceView) => {
    lastView.set(next);
    setViewState(next);
  }, []);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  /** On narrow screens the sidebar actions fold behind a menu button. */
  const [menuOpen, setMenuOpen] = useState(false);
  /** A short success message shown on People after an import. */
  const [flash, setFlash] = useState<string>();
  /** The graph that imported connections went into, opened on the Graphs page. */
  const [importedGraph, setImportedGraph] = useState<string>();
  /** The add-person form is open in the detail panel. */
  const [adding, setAdding] = useState(false);
  /** The group page to open on Groups, chosen from a graph. */
  const [openGroup, setOpenGroup] = useState<{ field: string; name: string }>();
  const workspace = state.workspace;
  const person = selectedId === null ? undefined : workspace?.people.find((row) => row.id === selectedId);

  useEffect(() => {
    if (flash === undefined) return;
    const timer = setTimeout(() => setFlash(undefined), 8000);
    return () => clearTimeout(timer);
  }, [flash]);

  function showView(next: WorkspaceView) {
    setView(next);
    setFlash(undefined);
  }

  const openPerson = useCallback((id: string) => {
    setAdding(false);
    setView("people");
    setSelectedId(id);
  }, []);

  /** Props the People panel and the graph overlay share. */
  function personPanelProps(shown: Person) {
    return {
      workspace: workspace!,
      person: shown,
      fileId,
      canEdit: state.canEdit,
      meEmail: state.me?.email,
      onOpenGroups: () => showView("groups"),
      onEditPerson: store.actions.editPerson,
      onDeletePerson: deletePerson,
      onAddLog: (log: LogDraft) => store.actions.addLog(log),
      onEditLog: store.actions.editLog,
      onDeleteLog: (id: string) => store.actions.deleteLog(id),
    };
  }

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
          <p className="banner banner-warning">
            Some contact columns are missing from the sheet. Ask the sheet's owner to restore the
            headers WMT needs.
          </p>
        )}
        <NeedsAttention
          issues={workspace.issues}
          canEdit={state.canEdit}
          onResolveDuplicate={(tab, keepRow, id) => store.actions.resolveDuplicate(tab, keepRow, id)}
        />
        {(view === "people" || view === "graphs") && flash !== undefined && (
          <p className="banner banner-success flash" role="status">
            <span>{flash}</span>
            <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => setFlash(undefined)}>
              <X size={16} aria-hidden="true" />
            </button>
          </p>
        )}
        {view === "people" && (
          <PeopleView
            workspace={workspace}
            canEdit={state.canEdit}
            onOpenPerson={openPerson}
            onAddPerson={() => {
              setSelectedId(null);
              setAdding(true);
            }}
            onOpenFields={() => showView("fields")}
            onImport={() => showView("import")}
          />
        )}
        {view === "fields" && (
          <FieldsPage
            workspace={workspace}
            fileId={fileId}
            onBack={() => showView("people")}
            onAddField={(where, header, type, options) => store.actions.addField(where, header, type, options)}
            onRenameField={(where, header, to) => store.actions.renameField(where, header, to)}
            onAddOption={(where, header, option) => store.actions.addOption(where, header, option)}
            onRenameOption={(where, header, from, to) => store.actions.renameOption(where, header, from, to)}
            onRemoveOption={(where, header, option) => store.actions.removeOption(where, header, option)}
            onSetGrouping={(header, on) => store.actions.setGroupingField(header, on)}
          />
        )}
        {view === "graphs" &&
          (graphsView ?? (
            <GraphView
              workspace={workspace}
              canEdit={state.canEdit}
              actions={store.actions}
              renderPerson={(id, controls) => {
                const shown = workspace.people.find((row) => row.id === id);
                return shown ? <PersonPanel key={id} {...personPanelProps(shown)} {...controls} /> : null;
              }}
              onOpenGroup={(group) => {
                setOpenGroup(group);
                showView("groups");
              }}
              initialGraphId={importedGraph}
            />
          ))}
        {view === "groups" &&
          (groupsView ?? (
            <GroupsView
              key={openGroup ? `${openGroup.field}\n${openGroup.name}` : "groups"}
              workspace={workspace}
              initialOpen={openGroup}
              onOpenPerson={openPerson}
              onOpenFields={state.canEdit ? () => showView("fields") : undefined}
            />
          ))}
        {view === "import" &&
          (importView ?? (
            <ImportDialog
              workspace={workspace}
              canEdit={state.canEdit}
              actions={store.actions}
              onImported={(message, graphId) => {
                setImportedGraph(graphId);
                setView(graphId ? "graphs" : "people");
                setSelectedId(null);
                setFlash(message.endsWith(".") ? message : `${message}.`);
              }}
            />
          ))}
      </>
    );
  }

  return (
    <div className="workspace">
      <aside className={menuOpen ? "app-sidebar menu-open" : "app-sidebar"}>
        <div className="brand">
          <span aria-hidden="true">WM</span>
          <div>
            <h1>Workplace Mapping</h1>
            <small>Stored in your Google Sheet</small>
          </div>
          <button
            type="button"
            className="icon-button menu-toggle"
            aria-label="Menu"
            aria-expanded={menuOpen}
            aria-controls="sidebar-menu"
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
        </div>
        <nav className="view-nav" aria-label="Views">
          {VIEWS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-current={view === id ? "page" : undefined}
              onClick={() => {
                showView(id);
                setSelectedId(null);
                setOpenGroup(undefined);
                setMenuOpen(false);
              }}
            >
              <ViewIcon view={id} />
              {label}
            </button>
          ))}
        </nav>
        <div className="sidebar-menu" id="sidebar-menu">
        <div className="sidebar-actions">
          <button type="button" className="icon-link" onClick={onSwitchSheet}>
            <ArrowLeftRight size={16} aria-hidden="true" />
            Switch Sheet
          </button>
          <button type="button" className="icon-link" onClick={() => void share()}>
            <Link size={16} aria-hidden="true" />
            Copy app link
          </button>
          <button type="button" className="icon-link" onClick={onSignOut}>
            <LogOut size={16} aria-hidden="true" />
            Sign out
          </button>
        </div>
        {notice && (
          <p className="sidebar-notice" role="status">
            {notice}
          </p>
        )}
        <footer className="sidebar-footer">
          <a href="https://github.com/haruska/workplace-mapping-tool" target="_blank" rel="noreferrer">
            <GithubIcon />
            GitHub
          </a>
        </footer>
        </div>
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
      {view === "people" && workspace && adding && state.canEdit && (
        <aside className="detail-panel">
          <section className="person-panel" aria-label="Add person">
            <header className="person-panel-header">
              <h2>Add person</h2>
            </header>
            <PersonForm
              workspace={workspace}
              onCancel={() => setAdding(false)}
              onSave={async (values) => {
                const filled = Object.fromEntries(Object.entries(values).filter(([, value]) => value.trim() !== ""));
                const id = await store.actions.addPerson(filled);
                setAdding(false);
                if (typeof id === "string") setSelectedId(id);
              }}
            />
          </section>
        </aside>
      )}
      {view === "people" && workspace && person && !adding && (
        <aside className="detail-panel">
          <PersonPanel
            key={person.id}
            {...personPanelProps(person)}
            onClose={() => setSelectedId(null)}
            onOpenPerson={openPerson}
          />
        </aside>
      )}
    </div>
  );
}

// Lucide 1.x dropped brand icons; this is its former "github" outline (ISC).
function GithubIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}
