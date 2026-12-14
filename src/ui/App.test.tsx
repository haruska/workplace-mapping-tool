import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { setupWorkbook } from "../sync/connect";
import { createStore } from "../sync/store";
import { App } from "./App";
import {
  fakeGoogle,
  file,
  openApp,
  openWorkspace,
  stubAuth,
  workspaceOf,
} from "./test-support";

interface AppMockNode {
  id: string;
  type: string;
  data: unknown;
  selected?: boolean;
}

interface AppMockFlowProps {
  nodes?: AppMockNode[];
  edges?: Array<{ id: string }>;
  nodeTypes?: Record<string, ComponentType<Record<string, unknown>>>;
  nodesConnectable?: boolean;
  onNodeClick?: (event: { target: EventTarget | null }, node: AppMockNode) => void;
}

const graphFlow = vi.hoisted(() => ({ props: null as AppMockFlowProps | null }));

vi.mock("@xyflow/react", async () => {
  // The module mock factory is hoisted above static imports, so React itself
  // must be loaded dynamically for the mock's render helpers.
  const { createElement } = await import("react");
  const Null = () => null;
  return {
    ReactFlow: (props: AppMockFlowProps) => {
      graphFlow.props = props;
      return createElement(
        "div",
        null,
        (props.nodes ?? []).map((item) => {
          const Component = props.nodeTypes?.[item.type];
          if (!Component) return null;
          // Like React Flow, wrap each node and report a click on it through onNodeClick.
          return createElement(
            "div",
            {
              key: item.id,
              className: "react-flow__node",
              onClick: (event: { target: EventTarget | null }) => props.onNodeClick?.(event, item),
            },
            createElement(Component, {
              id: item.id,
              type: item.type,
              data: item.data,
              selected: item.selected,
              isConnectable: props.nodesConnectable !== false,
            }),
          );
        }),
      );
    },
    Background: Null,
    ViewportPortal: ({ children }: { children?: ReactNode }) => children,
    Controls: Null,
    MiniMap: Null,
    BaseEdge: Null,
    Handle: Null,
    ConnectionMode: { Loose: "loose" },
    MarkerType: { ArrowClosed: "arrow-closed" },
    Position: { Top: "top", Bottom: "bottom", Left: "left", Right: "right" },
    applyNodeChanges: (_changes: unknown[], nodes: unknown[]) => nodes,
    useInternalNode: () => undefined,
    useReactFlow: () => ({ screenToFlowPosition: (point: unknown) => point }),
  };
});

async function configured() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
      ["Grace", "grace@example.test"],
    ],
  });
  await setupWorkbook(api, file, { sheetId: 1, mapping: { name: "Name", email: "Email" } });
  return api;
}

it("opens only an explicitly selected copy matching the pasted Sheet URL", async () => {
  const api = await configured();
  const pick = vi.fn()
    .mockResolvedValueOnce({ id: "different-file", name: "Other" })
    .mockResolvedValueOnce({ id: file, name: "Workbook" });
  render(<App auth={stubAuth()} createApi={() => api} pick={pick} />);
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  const input = await screen.findByLabelText("Google Sheets URL");
  expect(pick).not.toHaveBeenCalled();
  const confirm = screen.getByRole("button", { name: "Continue" });
  fireEvent.click(confirm);
  await screen.findByText("Paste a Google Sheets link, or use Browse Drive.");
  fireEvent.change(input, { target: { value: "https://docs.google.com.example.test/spreadsheets/d/other/edit" } });
  fireEvent.click(confirm);
  await screen.findByText(/isn't a Google Sheets link/i);
  expect(pick).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: ` https://docs.google.com/spreadsheets/d/${file}/edit?usp=sharing#gid=0 ` } });
  fireEvent.click(confirm);
  await screen.findByText(/did not select the spreadsheet from that link/i);
  expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
  expect(pick).toHaveBeenLastCalledWith("fake-token", { fileId: file });
  fireEvent.click(confirm);
  await screen.findByRole("button", { name: "Ada" });
});

it("allows browsing in the normal Picker after cancelling the focused view", async () => {
  const api = await configured();
  const pick = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: file, name: "Workbook" });
  render(<App auth={stubAuth({ signedIn: true })} createApi={() => api} pick={pick} />);
  fireEvent.change(await screen.findByLabelText("Google Sheets URL"), {
    target: { value: `https://docs.google.com/spreadsheets/d/${file}/edit` },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByText(/if your Sheet did not appear/i);
  expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Browse Drive" }));
  await screen.findByRole("button", { name: "Ada" });
  expect(pick).toHaveBeenLastCalledWith("fake-token", {});
});

it("does not open the Juniper master in the app", async () => {
  vi.stubEnv("VITE_JUNIPER_TEMPLATE_ID", "juniper-template");
  try {
    const pick = vi.fn().mockResolvedValue({ id: "juniper-template", name: "Juniper Hotel" });
    render(<App auth={stubAuth({ signedIn: true })} pick={pick} />);
    expect(screen.queryByRole("link")).toBeNull();
    fireEvent.change(screen.getByLabelText("Google Sheets URL"), {
      target: { value: "https://docs.google.com/spreadsheets/d/juniper-template/edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByText(/make your own copy/i);
    expect(pick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Browse Drive" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Browse Drive" })).toHaveProperty("disabled", false));
    expect(screen.getByRole("alert").textContent).toMatch(/make your own copy/i);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("creates a blank Sheet with the typed name, connects it, and adds a person to it", async () => {
  const api = fakeGoogle({ grid: [] });
  const pick = vi.fn();
  render(<App auth={stubAuth({ signedIn: true })} createApi={() => api} pick={pick} />);
  const name = (await screen.findByLabelText("Sheet name")) as HTMLInputElement;
  expect(name.value).toBe("Workplace map");
  fireEvent.change(name, { target: { value: "  Juniper Hotel map " } });
  fireEvent.click(screen.getByRole("button", { name: "Create a blank Sheet" }));

  await screen.findByRole("heading", { name: "People" });
  expect(pick).not.toHaveBeenCalled();
  expect(api.created).toBe(1);
  expect((await api.file("created-1")).name).toBe("Juniper Hotel map");
  const [contacts] = (await api.sheets("created-1")).filter((sheet) => sheet.title === "Contacts");
  expect(api.getGrid("created-1", contacts.sheetId)[0]).toEqual(["Name", "Email", "Phone", "WMT ID"]);

  fireEvent.click(screen.getByRole("button", { name: "Add person" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ada" } });
  fireEvent.blur(screen.getByLabelText("Name"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await screen.findByRole("button", { name: "Ada" });
  expect(api.getGrid("created-1", contacts.sheetId)[1]?.[0]).toBe("Ada");
});

it("asks for a Sheet name and creates nothing when it is blank", async () => {
  const api = fakeGoogle({ grid: [] });
  render(<App auth={stubAuth({ signedIn: true })} createApi={() => api} pick={vi.fn()} />);
  fireEvent.change(await screen.findByLabelText("Sheet name"), { target: { value: "   " } });
  fireEvent.click(screen.getByRole("button", { name: "Create a blank Sheet" }));

  expect(screen.getByText("Enter a name for the Sheet.")).toBeTruthy();
  expect(screen.getByLabelText("Sheet name").getAttribute("aria-invalid")).toBe("true");
  expect(api.calls).not.toContain("createSpreadsheet");
  expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
});

it("reports a failed create, stays signed in, and does not create twice on retry", async () => {
  const api = fakeGoogle({ grid: [] });
  render(<App auth={stubAuth({ signedIn: true })} createApi={() => api} pick={vi.fn()} />);
  api.failNextCreate = new Error("Google is unavailable.");
  fireEvent.click(await screen.findByRole("button", { name: "Create a blank Sheet" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/couldn't create the sheet\. try again/i);
  expect(screen.getByLabelText("Google Sheets URL")).toBeTruthy();
  expect(api.created).toBe(0);

  // The spreadsheet is created, but its first setup write fails.
  api.beforeNextWrite(() => {
    throw new Error("Write failed.");
  });
  fireEvent.click(screen.getByRole("button", { name: "Create a blank Sheet" }));
  await screen.findByText(/write failed/i);
  expect(api.created).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: "Create a blank Sheet" }));
  await screen.findByRole("heading", { name: "People" });
  expect(api.created).toBe(1);

  fireEvent.click(screen.getByRole("button", { name: "import a CSV" }));
  expect(screen.getByRole("button", { name: "Import" }).getAttribute("aria-current")).toBe("page");
});

async function openImport() {
  const api = await configured();
  await openApp(api);
  await screen.findByRole("button", { name: "Ada" });
  fireEvent.click(within(screen.getByRole("navigation", { name: "Views" })).getByRole("button", { name: "Import" }));
  fireEvent.change(screen.getByLabelText(/Cells from Google Sheets or Excel/), {
    target: { value: "Name,Email\nNew Person,new@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Use pasted cells" }));
  await screen.findByText("People created: 1");
  const importView = document.querySelector(".import-view") as HTMLElement;
  return { api, importButton: within(importView).getByRole("button", { name: "Import" }) };
}

it("a successful import returns to People with a success flash", async () => {
  const { importButton } = await openImport();
  fireEvent.click(importButton);

  await screen.findByText(/1 person created/);
  expect(screen.getByRole("heading", { name: "People" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "New Person" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  expect(screen.queryByText(/1 person created/)).toBeNull();
});

it("a failed import stays on Import with an error", async () => {
  const { api, importButton } = await openImport();
  api.canEdit = false;
  fireEvent.click(importButton);

  const alert = await within(document.querySelector(".import-view") as HTMLElement).findByRole("alert");
  expect(alert.textContent).toMatch(/Import was not applied/);
  expect(screen.getByRole("heading", { name: "Import" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
});

it("viewerSeesReadOnlyBanner", async () => {
  const api = await configured();
  api.canEdit = false;
  await openApp(api);

  await screen.findByRole("button", { name: "Ada" });
  expect(screen.queryByRole("button", { name: "Add person" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Ada" }));
  await screen.findByRole("heading", { name: "Ada" });
  expect(screen.queryByLabelText("Name")).toBeNull();
  expect(screen.getAllByText("ada@example.test").length).toBeGreaterThan(0);
  expect(screen.queryByRole("button", { name: "Add field" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Delete person" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Log conversation" })).toBeNull();
});

it("offers recovery steps when the Google sign-in script fails to load", async () => {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  const script = document.querySelector<HTMLScriptElement>(
    'script[src="https://accounts.google.com/gsi/client"]',
  );
  if (!script) throw new Error("Expected the Google sign-in script to be requested");
  try {
    fireEvent.error(script);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/check your connection.*try again/i);
    expect(alert.textContent).toContain("Failed to load Google Identity Services");
  } finally {
    script.remove();
  }
});

it("shareLinkCopiesSheetUrl", async () => {
  const api = await configured();
  const copy = vi.fn(async () => {});
  await openApp(api, { copyText: copy });
  await screen.findByRole("button", { name: "Ada" });

  fireEvent.click(screen.getByRole("button", { name: "Copy app link" }));
  await waitFor(() =>
    expect(copy).toHaveBeenCalledWith(
      `${window.location.origin}${window.location.pathname}?sheet=${file}`,
    ),
  );
  await screen.findByText(/does not grant Sheet access/i);
});

it("addPerson", async () => {
  const api = await configured();
  await openApp(api);
  await screen.findByRole("button", { name: "Ada" });

  fireEvent.click(screen.getByRole("button", { name: "Add person" }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Ari" } });
  fireEvent.blur(screen.getByLabelText("Name"));
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  await screen.findByRole("button", { name: "Ari" });
  expect(api.getGrid(file, 1).flat()).toContain("Ari");
});

it("rendersMarkupLiterally", async () => {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["<b>Ann</b>", "ann@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const ann = workspaceOf(store).people[0];
  await store.actions.addLog({
    personId: ann.id,
    organizerId: null,
    date: "2026-12-04",
    notes: "<i>hello</i>",
    assessment: null,
  });

  await openApp(api);
  fireEvent.click(await screen.findByRole("button", { name: "<b>Ann</b>" }));

  await screen.findByRole("heading", { name: "<b>Ann</b>" });
  expect(screen.getByText("<i>hello</i>")).toBeTruthy();
  expect(document.querySelector("b")).toBeNull();
  expect(document.querySelector("i")).toBeNull();
});

it("needsAttentionResolvesDuplicates", async () => {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const workspace = workspaceOf(store);
  const ada = workspace.people[0];
  await store.actions.addLog({
    personId: ada.id,
    organizerId: null,
    date: "2026-12-01",
    notes: "First",
    assessment: 2,
  });
  const logsSheet = workspace.settings.tabs.logs;
  api.copyRow(file, logsSheet, 2, 3);

  await openApp(api);
  await screen.findByText(/appears more than once on the logs tab/);
  fireEvent.click(screen.getByRole("button", { name: "Keep row 3" }));

  await waitFor(() =>
    expect(screen.queryByText(/appears more than once on the logs tab/)).toBeNull(),
  );
  const grid = api.getGrid(file, logsSheet);
  const idColumn = grid[0].indexOf("WMT ID");
  expect(grid[1][idColumn]).not.toBe(grid[2][idColumn]);
  expect(grid[1][idColumn]).toBeTruthy();
  expect(grid[2][idColumn]).toBeTruthy();
});

it("clickingPersonNodeOpensPersonPanel", async () => {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  const workspace = workspaceOf(store);
  await store.actions.addNode(
    workspace.graphs[0].id,
    workspace.people[0].id,
    0,
    0,
  );

  await openApp(api);
  fireEvent.click(await screen.findByRole("button", { name: "Graphs" }));
  fireEvent.click(await screen.findByRole("button", { name: "Ada" }));

  const overlay = await screen.findByRole("complementary", { name: "Selected person" });
  within(overlay).getByRole("heading", { name: "Ada", level: 2 });
  within(overlay).getByRole("button", { name: "Log conversation" });
  expect(screen.getByRole("button", { name: "Graphs" }).getAttribute("aria-current")).toBe("page");
});

it("a viewer sees a populated graph's nodes and edges", async () => {
  const api = await configured();
  const store = createStore(api, file);
  await store.actions.reload();
  const workspace = workspaceOf(store);
  const graphId = workspace.graphs[0].id;
  const first = (await store.actions.addNode(
    graphId,
    workspace.people[0].id,
    0,
    0,
  ))!;
  const second = (await store.actions.addNode(
    graphId,
    workspace.people[1].id,
    200,
    0,
  ))!;
  await store.actions.addEdge(graphId, first, second);
  api.canEdit = false;

  await openApp(api);
  fireEvent.click(await screen.findByRole("button", { name: "Graphs" }));

  await waitFor(() => expect(graphFlow.props?.edges).toHaveLength(1));
  expect(graphFlow.props?.nodes).toHaveLength(2);
  expect(graphFlow.props?.nodesConnectable).toBe(false);
});

it("shows a reauthorization screen and continues", async () => {
  const api = await configured();
  const auth = stubAuth();
  await openApp(api, { auth });
  await screen.findByRole("button", { name: "Ada" });

  auth.requireReauth();
  await screen.findByText(
    "Google needs you to sign in again to keep using this sheet.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));
  await waitFor(() =>
    expect(
      screen.queryByText(
        "Google needs you to sign in again to keep using this sheet.",
      ),
    ).toBeNull(),
  );
});

it("reopens the last Sheet after a reload and after a fresh sign-in, without Picker", async () => {
  const api = await configured();
  const pick = vi.fn().mockResolvedValue({ id: file, name: "Workbook" });
  const first = render(<App auth={stubAuth()} createApi={() => api} pick={pick} />);
  fireEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
  fireEvent.click(await screen.findByRole("button", { name: "Browse Drive" }));
  await screen.findByRole("button", { name: "Ada" });
  fireEvent.click(screen.getByRole("button", { name: "Groups" }));
  first.unmount();

  // A reload in the same tab: same Sheet, same view.
  const auth = stubAuth({ signedIn: true });
  render(<App auth={auth} createApi={() => api} pick={pick} />);
  expect(await screen.findByRole("button", { name: "Groups", current: "page" })).toBeTruthy();

  // Sign out, then sign in again: the Sheet reopens on People.
  fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
  fireEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
  expect(await screen.findByRole("button", { name: "People", current: "page" })).toBeTruthy();
  await screen.findByRole("button", { name: "Ada" });
  expect(pick).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Switch Sheet" }));
  expect(await screen.findByLabelText("Google Sheets URL")).toBeTruthy();
});

it("forgets a remembered Sheet that can no longer be opened", async () => {
  const api = await configured();
  localStorage.setItem("wmt.lastSheet", JSON.stringify({ id: "gone", title: "Old map" }));
  render(<App auth={stubAuth({ signedIn: true })} createApi={() => api} pick={vi.fn()} />);

  expect(await screen.findByLabelText("Google Sheets URL")).toBeTruthy();
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(localStorage.getItem("wmt.lastSheet")).toBeNull();
});
