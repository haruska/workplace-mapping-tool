import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createStore, type WmtStore } from "../sync/store";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "../ui/test-support";
import { edgePath } from "./geometry";
import { GraphView, type GraphActions } from "./GraphView";
import { graph, node, person, workspace } from "./test-fixtures";
import { toFlow } from "./toFlow";

interface MockNode {
  id: string;
  type: string;
  data: unknown;
  selected?: boolean;
  position: { x: number; y: number };
}

interface MockEdge {
  id: string;
  data?: { edge?: { graphId?: string; style?: string } };
}

interface MockFlowProps {
  nodes?: MockNode[];
  edges?: MockEdge[];
  nodeTypes?: Record<string, ComponentType<Record<string, unknown>>>;
  children?: ReactNode;
  nodesDraggable?: boolean;
  nodesConnectable?: boolean;
  deleteKeyCode?: string[] | null;
  onNodesChange?: (
    changes: Array<{
      id: string;
      type: "position";
      position?: { x: number; y: number };
    }>,
  ) => void;
  onConnect?: (connection: { source: string | null; target: string | null }) => void;
  onNodeDragStop?: (
    event: unknown,
    node: { id: string; position: { x: number; y: number } },
    nodes: Array<{ id: string; position: { x: number; y: number } }>,
  ) => void;
}

const flow = vi.hoisted(() => ({ props: null as MockFlowProps | null }));

vi.mock("@xyflow/react", async () => {
  // The module mock factory is hoisted above static imports, so React itself
  // must be loaded dynamically for the mock's render helpers.
  const { createElement } = await import("react");
  const Null = () => null;
  return {
    ReactFlow: (props: MockFlowProps) => {
      flow.props = props;
      const rendered: ReactNode[] = (props.nodes ?? []).map((item) => {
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
      });
      if (props.children) rendered.push(createElement("div", { key: "children" }, props.children));
      return createElement("div", { "data-testid": "flow" }, rendered);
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

afterEach(() => {
  cleanup();
  flow.props = null;
});

function Harness({
  store,
  canEdit = true,
  onOpenPerson = vi.fn(),
}: {
  store: WmtStore;
  canEdit?: boolean;
  onOpenPerson?: (id: string) => void;
}) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.workspace ? (
    <GraphView
      workspace={state.workspace}
      canEdit={canEdit}
      actions={store.actions}
      onOpenPerson={onOpenPerson}
    />
  ) : null;
}

function stubActions(overrides: Partial<GraphActions> = {}): GraphActions {
  const noop = vi.fn();
  return {
    createGraph: noop,
    renameGraph: noop,
    deleteGraph: noop,
    setGraphAppearance: noop,
    addNode: noop,
    moveNode: noop,
    removeNode: noop,
    addEdge: noop,
    removeEdge: noop,
    setEdgeStyle: noop,
    setEdgeDirection: noop,
    setEdgeMidpoint: noop,
    ...overrides,
  } as unknown as GraphActions;
}

function displayedNodes(): MockNode[] {
  return flow.props?.nodes ?? [];
}

async function contacts() {
  const api = fakeGoogle({
    grid: [
      ["Name", "Email"],
      ["Ada", "ada@example.test"],
      ["Grace", "grace@example.test"],
    ],
  });
  const store = await openWorkspace(api);
  return { api, store, ws: workspaceOf(store) };
}

describe("GraphView", () => {
  test("graphsListCreateRenameDelete", async () => {
    const { store, ws } = await contacts();
    render(<Harness store={store} />);
    expect(await screen.findByRole("button", { name: ws.graphs[0].title })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("New graph title"), {
      target: { value: "Campaign" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create graph" }));
    expect(await screen.findByRole("button", { name: "Campaign" })).toBeTruthy();

    await waitFor(() =>
      expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("Campaign"),
    );
    const title = screen.getByLabelText("Title");
    fireEvent.change(title, { target: { value: "Renamed" } });
    fireEvent.blur(title);
    await waitFor(() =>
      expect(workspaceOf(store).graphs.map((row) => row.title)).toContain("Renamed"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Renamed" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete graph" }));
    confirm.mockRestore();

    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Renamed" })).toBeNull(),
    );
    expect(
      workspaceOf(store).graphs.find((row) => row.title === "Renamed")?.deleted,
    ).toBe(true);
  });

  test("samePersonOnTwoGraphsHasIndependentPositionsAndEdges", async () => {
    const { store, ws } = await contacts();
    const [ada, grace] = ws.people;
    const first = ws.graphs[0].id;
    const second = (await store.actions.createGraph("Second"))!;
    const firstA = (await store.actions.addNode(first, ada.id, 10, 20))!;
    const firstB = (await store.actions.addNode(first, grace.id, 30, 40))!;
    const firstEdge = (await store.actions.addEdge(first, firstA, firstB))!;
    const secondA = (await store.actions.addNode(second, ada.id, 300, 400))!;
    const secondB = (await store.actions.addNode(second, grace.id, 500, 400))!;
    const secondEdge = (await store.actions.addEdge(second, secondA, secondB, "dashed"))!;

    render(<Harness store={store} />);
    await waitFor(() =>
      expect(displayedNodes().map((item) => item.id).sort()).toEqual(
        [firstA, firstB].sort(),
      ),
    );
    expect(displayedNodes().find((item) => item.id === firstA)?.position).toEqual({ x: 10, y: 20 });

    fireEvent.click(screen.getByRole("button", { name: "Second" }));
    await waitFor(() =>
      expect(displayedNodes().map((item) => item.id).sort()).toEqual(
        [secondA, secondB].sort(),
      ),
    );
    expect(displayedNodes().find((item) => item.id === secondA)?.position).toEqual({
      x: 300,
      y: 400,
    });
    expect(flow.props?.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: secondEdge,
          data: expect.objectContaining({
            edge: expect.objectContaining({ graphId: second, style: "dashed" }),
          }),
        }),
      ]),
    );
    expect(flow.props?.edges).not.toEqual(
      expect.arrayContaining([expect.objectContaining({ id: firstEdge })]),
    );
  });

  test("edgeStyleDirectionAndMidpointPersist", async () => {
    const { api, store, ws } = await contacts();
    const graphId = ws.graphs[0].id;
    const a = (await store.actions.addNode(graphId, ws.people[0].id, 0, 0))!;
    const b = (await store.actions.addNode(graphId, ws.people[1].id, 200, 0))!;
    const id = (await store.actions.addEdge(graphId, a, b))!;
    await store.actions.setEdgeStyle(id, "dashed");
    await store.actions.setEdgeDirection(id, "bidirected");
    await store.actions.setEdgeMidpoint(id, -5, 12);

    const fresh = createStore(api, file);
    await fresh.actions.reload();
    const saved = workspaceOf(fresh);
    expect(saved.edges.find((row) => row.id === id)).toMatchObject({
      style: "dashed",
      direction: "bidirected",
      dx: -5,
      dy: 12,
    });

    const source = { x: 0, y: 0, width: 100, height: 40 };
    const target = { x: 200, y: 0, width: 100, height: 40 };
    const offset = { x: -5, y: 12 };
    const before = edgePath(source, target, offset).handle;
    const after = edgePath(source, { ...target, x: target.x + 50, y: target.y + 30 }, offset)
      .handle;
    expect(after.x).toBeCloseTo(before.x + 25);
    expect(after.y).toBeCloseTo(before.y + 15);
  });

  test("colorByAssessmentOrSelectShapeBySelect", async () => {
    const api = fakeGoogle({
      grid: [
        ["Name", "Team"],
        ["Ada", "Support"],
        ["Grace", ""],
      ],
      validations: {
        1: {
          condition: {
            type: "ONE_OF_LIST",
            values: [{ userEnteredValue: "Sales" }, { userEnteredValue: "Support" }],
          },
        },
      },
    });
    const store = await openWorkspace(api, { name: "Name" });
    const ws = workspaceOf(store);
    const [ada] = ws.people;
    const first = ws.graphs[0].id;
    const second = (await store.actions.createGraph("Second"))!;
    await store.actions.setGraphAppearance(first, { colorBy: "assessment" });
    await store.actions.setGraphAppearance(second, { colorBy: "Team", shapeBy: "Team" });
    await store.actions.addLog({
      personId: ada.id,
      organizerId: null,
      date: "2026-12-09",
      notes: "",
      assessment: 1,
    });
    await store.actions.addNode(first, ada.id, 0, 0);
    await store.actions.addNode(second, ada.id, 0, 0);

    const fresh = createStore(api, file);
    await fresh.actions.reload();
    const saved = workspaceOf(fresh);
    expect(saved.graphs.find((row) => row.id === first)).toMatchObject({
      colorBy: "assessment",
      shapeBy: null,
    });
    expect(saved.graphs.find((row) => row.id === second)).toMatchObject({
      colorBy: "Team",
      shapeBy: "Team",
    });
    expect(toFlow(saved, first).nodes[0].data).toMatchObject({
      color: "#1a9850",
      shape: "rectangle",
    });
    expect(toFlow(saved, second).nodes[0].data).toMatchObject({
      color: "#f28e2b",
      shape: "ellipse",
    });
  });

  test("dragsPersistOnlyOnDragStop", async () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    const actions = stubActions();
    render(
      <GraphView workspace={ws} canEdit actions={actions} onOpenPerson={vi.fn()} />,
    );

    act(() =>
      flow.props?.onNodesChange?.([
        { id: "n1", type: "position", position: { x: 5, y: 6 } },
      ]),
    );
    expect(actions.moveNode).not.toHaveBeenCalled();
    expect(displayedNodes()[0].position).toEqual({ x: 5, y: 6 });

    act(() =>
      flow.props?.onNodeDragStop?.({}, { id: "n1", position: { x: 5, y: 6 } }, [
        { id: "n1", position: { x: 5, y: 6 } },
      ]),
    );
    expect(actions.moveNode).toHaveBeenCalledWith("n1", 5, 6);
  });

  test("viewerCannotDragOrDraw", async () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    const actions = stubActions();
    render(
      <GraphView workspace={ws} canEdit={false} actions={actions} onOpenPerson={vi.fn()} />,
    );

    expect(flow.props?.nodesDraggable).toBe(false);
    expect(flow.props?.nodesConnectable).toBe(false);
    expect(flow.props?.deleteKeyCode).toBeNull();
    expect(screen.queryByRole("button", { name: "Place on graph" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete graph" })).toBeNull();

    act(() => flow.props?.onConnect?.({ source: "n1", target: "n2" }));
    expect(actions.addEdge).not.toHaveBeenCalled();
    act(() =>
      flow.props?.onNodeDragStop?.({}, { id: "n1", position: { x: 9, y: 9 } }, [
        { id: "n1", position: { x: 9, y: 9 } },
      ]),
    );
    expect(actions.moveNode).not.toHaveBeenCalled();
  });
});
