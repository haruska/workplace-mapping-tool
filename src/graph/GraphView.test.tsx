import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { useSyncExternalStore } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createStore, type WmtStore } from "../sync/store";
import { fakeGoogle, file, openWorkspace, workspaceOf } from "../ui/test-support";
import { edgePath } from "./geometry";
import { GraphView, type GraphActions, type PersonControls } from "./GraphView";
import type { Workspace } from "../model/types";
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
  nodeDragThreshold?: number;
  onNodeClick?: (event: { target: EventTarget | null }, node: MockNode) => void;
  onNodesChange?: (
    changes: Array<
      | { id: string; type: "position"; position?: { x: number; y: number } }
      | { id: string; type: "select"; selected: boolean }
    >,
  ) => void;
  onEdgesChange?: (changes: Array<{ id: string; type: "select"; selected: boolean }>) => void;
  onConnect?: (connection: { source: string | null; target: string | null }) => void;
  onNodeDragStart?: (
    event: unknown,
    node: { id: string; position: { x: number; y: number } },
    nodes: Array<{ id: string; position: { x: number; y: number } }>,
  ) => void;
  onNodeDragStop?: (
    event: unknown,
    node: { id: string; position: { x: number; y: number } },
    nodes: Array<{ id: string; position: { x: number; y: number } }>,
  ) => void;
}

const flow = vi.hoisted(() => ({
  props: null as MockFlowProps | null,
  /** Edge IDs passed on every render, to catch an edge that blinks out. */
  edgeRenders: [] as string[][],
}));

vi.mock("@xyflow/react", async () => {
  // The module mock factory is hoisted above static imports, so React itself
  // must be loaded dynamically for the mock's render helpers.
  const { createElement } = await import("react");
  const Null = () => null;
  return {
    ReactFlow: (props: MockFlowProps) => {
      flow.props = props;
      flow.edgeRenders.push((props.edges ?? []).map((edge) => edge.id));
      const rendered: ReactNode[] = (props.nodes ?? []).map((item) => {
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
      });
      if (props.children) rendered.push(createElement("div", { key: "children" }, props.children));
      return createElement("div", { "data-testid": "flow" }, rendered);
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

afterEach(() => {
  cleanup();
  flow.props = null;
  flow.edgeRenders = [];
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

function edgeIds() {
  return (flow.props?.edges ?? []).map((edge) => edge.id);
}

function Harness({
  store,
  canEdit = true,
}: {
  store: WmtStore;
  canEdit?: boolean;
}) {
  const state = useSyncExternalStore(store.subscribe, store.get, store.get);
  return state.workspace ? (
    <GraphView
      workspace={state.workspace}
      canEdit={canEdit}
      actions={store.actions}
      renderPerson={() => null}
      onOpenGroup={vi.fn()}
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
  test("new graph and edit graph pages create, rename, and delete", async () => {
    const { store, ws } = await contacts();
    render(<Harness store={store} />);
    expect(await screen.findByRole("heading", { name: ws.graphs[0].title })).toBeTruthy();
    expect(screen.queryByLabelText("Title")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "New graph" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Campaign" } });
    fireEvent.click(screen.getByRole("button", { name: "Create graph" }));
    expect(await screen.findByRole("heading", { name: "Campaign" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Edit graph" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Renamed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("heading", { name: "Renamed" })).toBeTruthy();
    expect(workspaceOf(store).graphs.map((row) => row.title)).toContain("Renamed");

    fireEvent.click(screen.getByRole("button", { name: "Edit graph" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Delete graph" }));
    confirm.mockRestore();

    expect(await screen.findByRole("heading", { name: ws.graphs[0].title })).toBeTruthy();
    expect(
      workspaceOf(store).graphs.find((row) => row.title === "Renamed")?.deleted,
    ).toBe(true);
  });

  test("pressing or dragging a person doesn't open the panel; a click does", () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    render(
      <GraphView
        workspace={ws}
        canEdit
        actions={stubActions()}
        renderPerson={() => <p>Panel</p>}
        onOpenGroup={vi.fn()}
      />,
    );
    const panel = () => screen.queryByRole("complementary", { name: "Selected person" });
    expect(flow.props?.nodeDragThreshold).toBe(5);

    // React Flow selects a node on press; that alone must not open the panel.
    act(() => flow.props?.onNodesChange?.([{ id: "n1", type: "select", selected: true }]));
    expect(panel()).toBeNull();

    // A drag that moved the node ends in a click, which is ignored.
    const start = [{ id: "n1", position: { x: 0, y: 0 } }];
    const end = [{ id: "n1", position: { x: 40, y: 10 } }];
    act(() => flow.props?.onNodeDragStart?.({}, start[0], start));
    act(() => flow.props?.onNodeDragStop?.({}, end[0], end));
    fireEvent.click(screen.getByRole("button", { name: "Ada" }));
    expect(panel()).toBeNull();

    // The next click opens it, even straight after the drag.
    fireEvent.click(screen.getByRole("button", { name: "Ada" }));
    expect(panel()).toBeTruthy();
  });

  test("a press that didn't move the node still opens the panel", () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    render(
      <GraphView
        workspace={ws}
        canEdit
        actions={stubActions()}
        renderPerson={() => <p>Panel</p>}
        onOpenGroup={vi.fn()}
      />,
    );
    const still = [{ id: "n1", position: { x: 0, y: 0 } }];
    act(() => flow.props?.onNodeDragStart?.({}, still[0], still));
    act(() => flow.props?.onNodeDragStop?.({}, still[0], still));
    fireEvent.click(screen.getByRole("button", { name: "Ada" }));
    expect(screen.getByRole("complementary", { name: "Selected person" })).toBeTruthy();
  });

  test("clicking a person shows the person panel over the canvas", () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    const renderPerson = vi.fn((id: string, controls: PersonControls) => (
      <button type="button" onClick={controls.onClose}>
        Close {id}
      </button>
    ));
    render(
      <GraphView
        workspace={ws}
        canEdit={false}
        actions={stubActions()}
        renderPerson={renderPerson}
        onOpenGroup={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Ada" }));
    expect(screen.getByRole("complementary", { name: "Selected person" })).toBeTruthy();
    expect(renderPerson).toHaveBeenLastCalledWith("p1", expect.anything());
    fireEvent.click(screen.getByRole("button", { name: "Close p1" }));
    expect(screen.queryByRole("complementary", { name: "Selected person" })).toBeNull();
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

    fireEvent.change(screen.getByLabelText("Switch graph"), { target: { value: second } });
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
      <GraphView workspace={ws} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />,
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

  test("everyone is shown and dragging an unplaced person saves a node", async () => {
    const ws = workspace({
      people: [person("p1", "Ada"), person("p2", "Grace")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    const actions = stubActions();
    render(<GraphView workspace={ws} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />);

    expect(displayedNodes().map((item) => item.id)).toEqual(["n1", "auto:p2"]);
    act(() =>
      flow.props?.onNodeDragStop?.({}, { id: "auto:p2", position: { x: 7, y: 8 } }, [
        { id: "auto:p2", position: { x: 7, y: 8 } },
      ]),
    );
    // The stub shares one mock across actions: exactly one call, an addNode.
    expect(vi.mocked(actions.addNode).mock.calls).toEqual([["g1", "p2", 7, 8]]);
  });

  test("viewerCannotDragOrDraw", async () => {
    const ws = workspace({
      people: [person("p1", "Ada")],
      graphs: [graph("g1", "Map")],
      nodes: [node("n1", "g1", "p1", 0, 0)],
    });
    const actions = stubActions();
    render(
      <GraphView workspace={ws} canEdit={false} actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />,
    );

    expect(flow.props?.nodesDraggable).toBe(false);
    expect(flow.props?.nodesConnectable).toBe(false);
    expect(flow.props?.deleteKeyCode).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit graph" })).toBeNull();
    expect(screen.queryByRole("button", { name: "New graph" })).toBeNull();

    act(() => flow.props?.onConnect?.({ source: "n1", target: "n2" }));
    expect(actions.addEdge).not.toHaveBeenCalled();
    act(() =>
      flow.props?.onNodeDragStop?.({}, { id: "n1", position: { x: 9, y: 9 } }, [
        { id: "n1", position: { x: 9, y: 9 } },
      ]),
    );
    expect(actions.moveNode).not.toHaveBeenCalled();
  });

  describe("keeps edits on screen while saving", () => {
    const twoPeople = () =>
      workspace({
        people: [person("p1", "Ada"), person("p2", "Grace")],
        graphs: [graph("g1", "Map")],
        nodes: [node("n1", "g1", "p1", 0, 0), node("n2", "g1", "p2", 200, 0)],
      });

    test("a new edge is drawn at once, survives re-renders, and goes away if the write fails", async () => {
      const ws = twoPeople();
      const write = deferred<string | undefined>();
      const actions = stubActions({ addEdge: vi.fn(() => write.promise) as GraphActions["addEdge"] });
      const { rerender } = render(
        <GraphView workspace={ws} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />,
      );

      act(() => flow.props?.onConnect?.({ source: "n1", target: "n2" }));
      expect(edgeIds()).toHaveLength(1);
      fireEvent.click(screen.getByRole("button", { name: "Done" }));
      await waitFor(() => expect(actions.addEdge).toHaveBeenCalledWith("g1", "n1", "n2", "solid", "directed"));
      expect(edgeIds()).toHaveLength(1);
      expect(edgeIds()[0]).toMatch(/^pending:/);

      rerender(<GraphView workspace={{ ...ws }} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />);
      expect(edgeIds()).toHaveLength(1);

      await act(async () => write.resolve(undefined));
      expect(edgeIds()).toEqual([]);
    });

    test("connecting two unsaved people never drops the edge through the writes and re-reads", async () => {
      const { store } = await contacts();
      render(<Harness store={store} />);
      await waitFor(() => expect(displayedNodes()).toHaveLength(2));
      const [a, b] = displayedNodes().map((item) => item.id);
      const before = displayedNodes().map((item) => item.position);
      flow.edgeRenders = [];

      act(() => flow.props?.onConnect?.({ source: a, target: b }));
      act(() => (flow.props as { onPaneClick?: () => void }).onPaneClick?.());
      await waitFor(() => expect(workspaceOf(store).edges).toHaveLength(1));
      await waitFor(() => expect(edgeIds()).toEqual([workspaceOf(store).edges[0].id]));

      const afterConnect = flow.edgeRenders.slice(1);
      expect(afterConnect.every((ids) => ids.length === 1)).toBe(true);
      // Saving the first person does not shift the second one's automatic spot.
      expect(displayedNodes().map((item) => item.position)).toEqual(before);
    });

    test("a dragged node stays put until its move is saved", async () => {
      const ws = twoPeople();
      const write = deferred<undefined>();
      const actions = stubActions({ moveNode: vi.fn(() => write.promise) as GraphActions["moveNode"] });
      const { rerender } = render(
        <GraphView workspace={ws} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />,
      );

      act(() =>
        flow.props?.onNodeDragStop?.({}, { id: "n1", position: { x: 50, y: 60 } }, [
          { id: "n1", position: { x: 50, y: 60 } },
        ]),
      );
      rerender(<GraphView workspace={{ ...ws }} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />);
      expect(displayedNodes().find((item) => item.id === "n1")?.position).toEqual({ x: 50, y: 60 });

      await act(async () => write.resolve(undefined));
      // The stub saved nothing, so the sheet's position is what remains.
      expect(displayedNodes().find((item) => item.id === "n1")?.position).toEqual({ x: 0, y: 0 });
    });

    test("an edge style change shows while it saves", async () => {
      const ws = { ...twoPeople(), edges: [] as Workspace["edges"] };
      ws.edges = [
        {
          id: "e1",
          row: 2,
          graphId: "g1",
          fromNodeId: "n1",
          toNodeId: "n2",
          style: "solid",
          direction: "directed",
          dx: null,
          dy: null,
          deleted: false,
        },
      ];
      const write = deferred<undefined>();
      const actions = stubActions({ setEdgeStyle: vi.fn(() => write.promise) as GraphActions["setEdgeStyle"] });
      render(<GraphView workspace={ws} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />);

      act(() => flow.props?.onEdgesChange?.([{ id: "e1", type: "select", selected: true }]));
      expect(screen.getByRole("heading", { name: "Works with" })).toBeTruthy();
      fireEvent.click(screen.getByLabelText("Friends"));
      expect((screen.getByLabelText("Friends") as HTMLInputElement).checked).toBe(true);
      expect(flow.props?.edges?.[0].data?.edge?.style).toBe("dashed");

      await act(async () => write.resolve(undefined));
      expect((screen.getByLabelText("Works with") as HTMLInputElement).checked).toBe(true);
    });

    test("connecting opens a relationship picker; the edge is saved with the choice", async () => {
      const ws = { ...twoPeople(), graphs: [graph("g1", "Map", { solid: "Knows", dashed: "", dotted: "Mentors" })] };
      const actions = stubActions({ addEdge: vi.fn(async () => "e9") as GraphActions["addEdge"] });
      render(<GraphView workspace={ws} canEdit actions={actions} renderPerson={() => null} onOpenGroup={vi.fn()} />);

      act(() => flow.props?.onConnect?.({ source: "n1", target: "n2" }));
      const picker = screen.getByRole("dialog", { name: "New connection" });
      const options = [...picker.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
      expect(options.filter((input) => input.checked).map((input) => input.value)).toEqual([
        "solid",
        "directed",
      ]);
      expect(screen.queryByLabelText("Friends")).toBeNull();

      fireEvent.click(screen.getByLabelText("Mentors"));
      fireEvent.click(screen.getByLabelText("Two-way"));
      expect(flow.props?.edges?.[0].data?.edge).toMatchObject({ style: "dotted", direction: "bidirected" });
      expect(actions.addEdge).not.toHaveBeenCalled();

      act(() => (flow.props as { onPaneClick?: () => void }).onPaneClick?.());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(flow.props?.edges?.[0].data?.edge).toMatchObject({ style: "dotted", direction: "bidirected" });
      await waitFor(() =>
        expect(actions.addEdge).toHaveBeenCalledWith("g1", "n1", "n2", "dotted", "bidirected"),
      );
    });
  });
});
