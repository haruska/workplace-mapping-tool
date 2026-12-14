import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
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
          return createElement(Component, {
            key: item.id,
            id: item.id,
            type: item.type,
            data: item.data,
            selected: item.selected,
            isConnectable: props.nodesConnectable !== false,
          });
        }),
      );
    },
    Background: Null,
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
  const confirm = screen.getByRole("button", { name: "Find my copy in Google Picker" });
  fireEvent.change(input, { target: { value: "https://docs.google.com.example.test/spreadsheets/d/other/edit" } });
  fireEvent.click(confirm);
  await screen.findByText(/copy the URL from your spreadsheet/i);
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
  fireEvent.click(screen.getByRole("button", { name: "Find my copy in Google Picker" }));
  await screen.findByText(/if your copy did not appear/i);
  expect(screen.queryByRole("heading", { name: "People" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Browse Google Drive" }));
  await screen.findByRole("button", { name: "Ada" });
  expect(pick).toHaveBeenLastCalledWith("fake-token", {});
});

it("offers the master copy link but does not open the master in the app", async () => {
  vi.stubEnv("VITE_JUNIPER_TEMPLATE_ID", "juniper-template");
  try {
    const pick = vi.fn().mockResolvedValue({ id: "juniper-template", name: "Juniper Hotel" });
    render(<App auth={stubAuth({ signedIn: true })} pick={pick} />);
    const link = screen.getByRole("link", { name: /make a copy/i });
    expect(link.getAttribute("href")).toBe("https://docs.google.com/spreadsheets/d/juniper-template/copy");
    fireEvent.change(screen.getByLabelText("Google Sheets URL"), {
      target: { value: "https://docs.google.com/spreadsheets/d/juniper-template/edit" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find my copy in Google Picker" }));
    await screen.findByText(/make your own copy/i);
    expect(pick).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Browse Google Drive" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Browse Google Drive" })).toHaveProperty("disabled", false));
    expect(screen.getByRole("alert").textContent).toMatch(/make your own copy/i);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("viewerSeesReadOnlyBanner", async () => {
  const api = await configured();
  api.canEdit = false;
  await openApp(api);

  await screen.findByText(
    "You can view this map. Ask the sheet's owner for edit access to make changes.",
  );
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
  fireEvent.change(screen.getByLabelText("New person name"), { target: { value: "Ari" } });
  fireEvent.click(screen.getByRole("button", { name: "Save person" }));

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
  expect(screen.getByDisplayValue("<i>hello</i>")).toBeTruthy();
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

  await screen.findByRole("heading", { name: "Ada" });
  expect(graphFlow.props?.nodes).toHaveLength(1);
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

it("shows a reauthorization banner and continues", async () => {
  const api = await configured();
  const auth = stubAuth();
  await openApp(api, { auth });
  await screen.findByRole("button", { name: "Ada" });

  auth.requireReauth();
  await screen.findByText(
    "Google needs you to sign in again to keep using this sheet.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await waitFor(() =>
    expect(
      screen.queryByText(
        "Google needs you to sign in again to keep using this sheet.",
      ),
    ).toBeNull(),
  );
});
