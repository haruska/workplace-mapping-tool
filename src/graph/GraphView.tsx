import {
  Background,
  ViewportPortal,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type EdgeChange,
  type NodeChange,
  type ReactFlowInstance,
} from "@xyflow/react";
import { ArrowRight, Pencil, Plus, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Edge } from "../model/types";
import type { Workspace } from "../model/types";
import type { WmtStore } from "../sync/store";
import { EdgePanel, RelationshipFields } from "./EdgePanel";
import { markers } from "./geometry";
import { fieldGroupId, fieldGroupName, parseFieldGroupId } from "../model/fieldGroup";
import { derivedGroups } from "../model/groups";
import { relationships } from "./appearance";
import { GraphEditPage, NewGraphPage } from "./GraphEditPage";
import "./graphs.css";
import { Legend } from "./Legend";
import { MidpointEdge, type CanvasEdge } from "./MidpointEdge";
import { NodeView } from "./NodeView";
import { usePending } from "./usePending";
import { autoPersonId, canConnect, toFlow, type FlowEdge, type FlowNode } from "./toFlow";

const nodeTypes = { subject: NodeView };
const edgeTypes = { midpoint: MidpointEdge };
const deleteKeys = ["Backspace", "Delete"];
/** Pointer travel, in pixels, before pressing on a node counts as a drag. */
const dragThreshold = 5;
/** Width of the person panel over the canvas; keep in step with .graph-person-overlay. */
const overlayWidth = 380;
const arrow = {
  type: MarkerType.ArrowClosed,
  color: "#475569",
  width: 16,
  height: 16,
};

export type GraphActions = Pick<
  WmtStore["actions"],
  | "createGraph"
  | "renameGraph"
  | "deleteGraph"
  | "setGraphAppearance"
  | "addNode"
  | "moveNode"
  | "removeNode"
  | "addEdge"
  | "removeEdge"
  | "setEdgeStyle"
  | "setEdgeDirection"
  | "setEdgeMidpoint"
>;

export interface GraphViewProps {
  workspace: Workspace;
  canEdit: boolean;
  actions: GraphActions;
  /** The person panel for a selected person node, shown over the canvas. */
  renderPerson: (id: string, controls: PersonControls) => ReactNode;
  /** Opens a field group's page on Groups; saved groups open the Groups page. */
  onOpenGroup: (group?: { field: string; name: string }) => void;
  /** Opens this graph first, for example after importing connections into it. */
  initialGraphId?: string;
}

export interface PersonControls {
  onClose: () => void;
  /** Selects another person on this graph, or opens them on People if they are not on it. */
  onOpenPerson: (id: string) => void;
}

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

const noSelection: Selection = { kind: "none" };

type Page = "read" | "edit" | "new";

interface PendingEdge {
  graphId: string;
  fromSubject: string;
  toSubject: string;
  style: Edge["style"];
  direction: Edge["direction"];
}

export function GraphView({
  workspace,
  canEdit,
  actions,
  renderPerson,
  onOpenGroup,
  initialGraphId,
}: GraphViewProps) {
  const graphs = workspace.graphs.filter((graph) => !graph.deleted);
  const [graphId, setGraphId] = useState<string | null>(
    graphs.find((candidate) => candidate.id === initialGraphId)?.id ?? graphs[0]?.id ?? null,
  );
  const [selection, setSelection] = useState<Selection>(noSelection);
  const stageRef = useRef<HTMLDivElement>(null);
  const flowInstance = useRef<ReactFlowInstance<FlowNode, CanvasEdge> | null>(null);
  // Where a drag started, and when one last moved a node, so the click that ends it is ignored.
  const dragStart = useRef(new Map<string, { x: number; y: number }>());
  const lastDragMoved = useRef(0);
  const [page, setPage] = useState<Page>("read");
  // Edits shown while their Sheet write and re-read run, so nothing flickers back.
  const [pendingMoves, trackMove] = usePending<{ x: number; y: number }>();
  const [pendingEdges, trackEdge] = usePending<PendingEdge>();
  const [pendingEdgeChanges, trackEdgeChange] = usePending<Partial<Pick<Edge, "style" | "direction">>>();
  const [pendingRemovals, trackRemoval] = usePending<true>();
  // Unsaved people keep the spot they were first shown at while this graph is open, so
  // saving one person does not shift everyone else's automatic layout.
  const autoSpots = useRef(new Map<string, { x: number; y: number }>());
  const nextTemp = useRef(0);
  // The relationship picker for a just-drawn edge; the edge is written when it closes.
  const [picker, setPicker] = useState<({ id: string } & PendingEdge) | null>(null);
  const pickerRef = useRef(picker);
  pickerRef.current = picker;
  const pickerWork = useRef(
    new Map<string, { work: Promise<unknown>; choose: (choice: PendingEdge) => void }>(),
  );

  /** Closes the picker and writes the edge with the chosen relationship and direction. */
  function closePicker() {
    const open = pickerRef.current;
    if (!open) return;
    const { id, ...choice } = open;
    const entry = pickerWork.current.get(id);
    pickerWork.current.delete(id);
    pickerRef.current = null;
    setPicker(null);
    if (!entry) return;
    // Re-track under the final choice so the drawn edge keeps it through the write.
    trackEdge(id, choice, entry.work);
    entry.choose(choice);
  }
  const closePickerRef = useRef(closePicker);
  closePickerRef.current = closePicker;
  // Leaving the graph keeps the choice made so far.
  useEffect(() => () => closePickerRef.current(), [graphId]);

  useEffect(() => {
    setGraphId((current) => {
      if (
        current !== null &&
        workspace.graphs.some((graph) => graph.id === current && !graph.deleted)
      ) {
        return current;
      }
      return workspace.graphs.find((graph) => !graph.deleted)?.id ?? null;
    });
  }, [workspace.graphs]);

  const graph = graphs.find((candidate) => candidate.id === graphId);
  const flow = useMemo(
    () =>
      graphId === null
        ? { nodes: [] as FlowNode[], edges: [] as FlowEdge[] }
        : toFlow(workspace, graphId),
    [workspace, graphId],
  );

  useEffect(() => autoSpots.current.clear(), [graphId]);

  const decoratedNodes = useMemo(
    () =>
      flow.nodes.filter((node) => !pendingRemovals.has(node.id)).map((node) => {
        const subjectId = node.data.subject.id;
        if (node.data.auto) {
          const spot = autoSpots.current.get(subjectId);
          if (spot) node = { ...node, position: spot };
          else autoSpots.current.set(subjectId, node.position);
        }
        return {
          ...node,
          position: pendingMoves.get(subjectId) ?? node.position,
          data: {
            ...node.data,
            canEdit,
            ...(node.data.kind === "person"
              ? { onOpen: () => setSelection({ kind: "node", id: node.id }) }
              : {}),
          },
        };
      }),
    [flow.nodes, canEdit, pendingMoves, pendingRemovals],
  );
  const [nodes, setNodes] = useState(decoratedNodes);
  useEffect(() => setNodes(decoratedNodes), [decoratedNodes]);

  const edges = useMemo(() => {
    const flowIdOf = new Map(flow.nodes.map((node) => [node.data.subject.id, node.id]));
    const pending: FlowEdge[] = [];
    for (const [id, saved] of pendingEdges) {
      const edge = picker?.id === id ? picker : saved;
      const source = flowIdOf.get(edge.fromSubject);
      const target = flowIdOf.get(edge.toSubject);
      if (edge.graphId !== graphId || !source || !target) continue;
      // Swap to the saved edge as soon as the re-read brings it in.
      if (flow.edges.some((saved) => saved.source === source && saved.target === target)) continue;
      pending.push({
        id,
        type: "midpoint",
        selectable: false,
        deletable: false,
        source,
        target,
        data: {
          edge: {
            id,
            row: 0,
            graphId: edge.graphId,
            fromNodeId: source,
            toNodeId: target,
            style: edge.style,
            direction: edge.direction,
            dx: null,
            dy: null,
            deleted: false,
          },
        },
      });
    }
    return [...flow.edges, ...pending]
      .filter((edge) => !pendingRemovals.has(edge.id))
      .map((edge) => {
        const saved = { ...edge.data!.edge, ...pendingEdgeChanges.get(edge.id) };
        const { start, end } = markers(saved.direction);
        return {
          ...edge,
          data: {
            edge: saved,
            canEdit: canEdit && !pendingEdges.has(edge.id),
            onMidpoint: actions.setEdgeMidpoint,
          },
          markerStart: start ? arrow : undefined,
          markerEnd: end ? arrow : undefined,
        };
      });
  }, [
    flow.nodes,
    flow.edges,
    graphId,
    canEdit,
    actions.setEdgeMidpoint,
    pendingEdges,
    picker,
    pendingEdgeChanges,
    pendingRemovals,
  ]);

  const displayedNodes = useMemo(
    () =>
      nodes.map((node) => ({
        ...node,
        selected: selection.kind === "node" && selection.id === node.id,
      })),
    [nodes, selection],
  );
  const displayedEdges = useMemo(
    () =>
      edges.map((edge) => ({
        ...edge,
        selected: selection.kind === "edge" && selection.id === edge.id,
      })),
    [edges, selection],
  );

  // Everyone is on every graph; only groups are placed by hand.
  const groupCount = flow.nodes.filter((node) => node.data.kind === "group").length;
  const placed = new Set(flow.nodes.map((node) => node.data.subject.id));
  const available = [
    ...workspace.groups
      .filter((group) => !group.deleted)
      .map((group) => ({ id: group.id, name: group.name })),
    ...derivedGroups(workspace).flatMap(({ groups }) =>
      groups.map((group) => ({
        id: fieldGroupId(group.field, group.name),
        name: fieldGroupName(group.field, group.name),
      })),
    ),
  ].filter((group) => !placed.has(group.id));

  const selectedEdge =
    selection.kind === "edge"
      ? edges.find((edge) => edge.id === selection.id && !pendingEdges.has(edge.id))?.data?.edge
      : undefined;

  // The picker sits at the middle of the new edge, in flow coordinates.
  const pickerSpot = (() => {
    if (!picker) return null;
    const center = (subjectId: string) => {
      const found = nodes.find((node) => node.data.subject.id === subjectId);
      if (!found) return null;
      return {
        x: found.position.x + (found.measured?.width ?? 120) / 2,
        y: found.position.y + (found.measured?.height ?? 40) / 2,
      };
    };
    const a = center(picker.fromSubject);
    const b = center(picker.toSubject);
    return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null;
  })();

  const selectedNode =
    selection.kind === "node" ? flow.nodes.find((node) => node.id === selection.id) : undefined;
  const selectedPerson =
    selectedNode?.data.kind === "person"
      ? workspace.people.find((person) => person.id === selectedNode.data.subject.id)
      : undefined;
  const selectedGroup = selectedNode?.data.kind === "group" ? selectedNode.data.subject : undefined;
  const selectedFieldGroup = selectedGroup ? parseFieldGroupId(selectedGroup.id) : null;
  const selectedGroupSize = selectedFieldGroup
    ? derivedGroups(workspace)
        .find((section) => section.field.header === selectedFieldGroup.field)
        ?.groups.find((item) => item.name === selectedFieldGroup.value)?.members.length
    : undefined;

  /** Selects a person's node on this graph. */
  function selectPerson(personId: string) {
    const found = flow.nodes.find(
      (node) => node.data.kind === "person" && node.data.subject.id === personId,
    );
    if (found) setSelection({ kind: "node", id: found.id });
  }

  function showGraph(id: string | null) {
    if (id !== null) setGraphId(id);
    setSelection(noSelection);
    setPage("read");
  }

  /** Opens the panel for a clicked node, panning so the person panel doesn't cover it. */
  function openNode(nodeElement: Element | null, node: FlowNode) {
    // Only the one click that ends a moving drag is ignored.
    const endsDrag = Date.now() - lastDragMoved.current < 400;
    lastDragMoved.current = 0;
    if (endsDrag) return;
    setSelection({ kind: "node", id: node.id });
    // Only the person panel sits over the canvas; the others take their own column.
    if (node.data.kind !== "person") return;
    const instance = flowInstance.current;
    const stage = stageRef.current;
    if (!instance || !stage || !nodeElement) return;
    const box = nodeElement.getBoundingClientRect();
    const area = stage.getBoundingClientRect();
    const margin = 16;
    const visibleRight = area.right - Math.min(overlayWidth, area.width) - margin;
    if (box.right <= visibleRight) return;
    // Pan left just enough, but never past the canvas's left edge.
    const shift = Math.min(box.right - visibleRight, Math.max(0, box.left - area.left - margin));
    if (shift <= 0) return;
    const viewport = instance.getViewport();
    void instance.setViewport({ ...viewport, x: viewport.x - shift }, { duration: 200 });
  }

  function updateSelection(
    kind: "node" | "edge",
    changes: Array<NodeChange<FlowNode> | EdgeChange<CanvasEdge>>,
  ) {
    for (const change of changes) {
      if (change.type !== "select") continue;
      if (change.selected) setSelection({ kind, id: change.id });
      else
        setSelection((current) =>
          current.kind === kind && current.id === change.id ? noSelection : current,
        );
    }
  }

  function placeSubject(subjectId: string) {
    if (!canEdit || graphId === null || subjectId === "") return;
    // Groups sit in a column to the right of the people grid.
    void actions.addNode(graphId, subjectId, 80 + 4 * 220 + 80, 80 + groupCount * 120);
  }

  /** The saved node ID for a flow node, saving an automatic person node first. */
  async function savedNodeId(flowId: string): Promise<string | undefined> {
    const personId = autoPersonId(flowId);
    if (personId === null) return flowId;
    if (graphId === null) return undefined;
    const position = nodes.find((node) => node.id === flowId)?.position ?? { x: 0, y: 0 };
    const id = await actions.addNode(graphId, personId, position.x, position.y);
    return typeof id === "string" ? id : undefined;
  }

  if (page === "new" && canEdit) {
    return (
      <section className="graphs-view">
        <NewGraphPage
          onCreate={(title) => actions.createGraph(title)}
          onDone={(id) => showGraph(id ?? null)}
        />
      </section>
    );
  }

  if (page === "edit" && canEdit && graph) {
    return (
      <section className="graphs-view">
        <GraphEditPage
          key={graph.id}
          workspace={workspace}
          graph={graph}
          onRename={(title) => actions.renameGraph(graph.id, title)}
          onAppearance={(changes) => actions.setGraphAppearance(graph.id, changes)}
          onDelete={() => actions.deleteGraph(graph.id)}
          onDone={() => showGraph(null)}
        />
      </section>
    );
  }

  const newGraphLink = canEdit && (
    <button type="button" className="icon-link" onClick={() => setPage("new")}>
      <Plus size={16} aria-hidden="true" />
      New graph
    </button>
  );

  const closeButton = (
    <button
      type="button"
      className="icon-button"
      aria-label="Close"
      onClick={() => setSelection(noSelection)}
    >
      <X size={18} aria-hidden="true" />
    </button>
  );

  return (
    <section className="graphs-view">
      {graph ? (
        <div className="graph-workspace">
          <header className="graph-toolbar">
            <h2>{graph.title}</h2>
            <div className="graph-actions">
              {graphs.length > 1 && (
                <select
                  aria-label="Switch graph"
                  value={graph.id}
                  onChange={(event) => showGraph(event.currentTarget.value)}
                >
                  {graphs.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.title}
                    </option>
                  ))}
                </select>
              )}
              {canEdit && (
                <button type="button" className="icon-link" onClick={() => setPage("edit")}>
                  <Pencil size={15} aria-hidden="true" />
                  Edit graph
                </button>
              )}
              {newGraphLink}
              {canEdit && available.length > 0 && (
                <select
                  aria-label="Add group"
                  value=""
                  onChange={(event) => placeSubject(event.currentTarget.value)}
                >
                  <option value="">Add group…</option>
                  {available.map((group) => (
                    <option key={group.id} value={group.id}>
                      {group.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </header>
          <div className="graph-body">
          <div className="graph-stage" ref={stageRef}>
            <ReactFlow<FlowNode, CanvasEdge>
              key={graph.id}
              nodes={displayedNodes}
              edges={displayedEdges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              connectionMode={ConnectionMode.Loose}
              isValidConnection={({ source, target }) => canConnect(source, target)}
              connectOnClick={false}
              multiSelectionKeyCode={null}
              selectionKeyCode={null}
              deleteKeyCode={canEdit ? deleteKeys : null}
              nodesDraggable={canEdit}
              nodesConnectable={canEdit}
              nodeDragThreshold={dragThreshold}
              fitView
              onInit={(instance) => {
                flowInstance.current = instance;
              }}
              // The panel opens on a real click only, never on press or drag.
              onNodeClick={(event, node) =>
                openNode((event.target as Element).closest(".react-flow__node"), node)
              }
              onNodeDragStart={(_, __, draggedNodes) => {
                lastDragMoved.current = 0;
                dragStart.current = new Map(
                  draggedNodes.map((dragged) => [dragged.id, { ...dragged.position }]),
                );
              }}
              onNodesChange={(changes) => {
                const positions = new Map<string, { x: number; y: number }>();
                for (const change of changes) {
                  if (change.type === "position" && change.position) {
                    positions.set(change.id, change.position);
                  }
                }
                if (positions.size === 0) return;
                setNodes((current) =>
                  current.map((node) => {
                    const position = positions.get(node.id);
                    return position ? { ...node, position } : node;
                  }),
                );
              }}
              onEdgesChange={(changes) => updateSelection("edge", changes)}
              onPaneClick={() => {
                setSelection(noSelection);
                closePicker();
              }}
              onNodeDragStop={(_, __, draggedNodes) => {
                const moved = draggedNodes.some((dragged) => {
                  const start = dragStart.current.get(dragged.id);
                  return (
                    !start || start.x !== dragged.position.x || start.y !== dragged.position.y
                  );
                });
                dragStart.current = new Map();
                if (moved) lastDragMoved.current = Date.now();
                if (!canEdit || graphId === null) return;
                for (const dragged of draggedNodes) {
                  const { x, y } = dragged.position;
                  const personId = autoPersonId(dragged.id);
                  const subjectId =
                    personId ??
                    nodes.find((node) => node.id === dragged.id)?.data.subject.id ??
                    dragged.id;
                  trackMove(
                    subjectId,
                    { x, y },
                    personId !== null
                      ? actions.addNode(graphId, personId, x, y)
                      : actions.moveNode(dragged.id, x, y),
                  );
                }
              }}
              onConnect={({ source, target }) => {
                if (!canEdit || graphId === null || !canConnect(source, target)) {
                  return;
                }
                const edgeGraph = graphId;
                const subjectOf = (flowId: string) =>
                  nodes.find((node) => node.id === flowId)?.data.subject.id;
                const fromSubject = subjectOf(source!);
                const toSubject = subjectOf(target!);
                if (!fromSubject || !toSubject || !graph) return;
                closePicker();
                // Drawn at once under a temporary ID; the saved edge replaces it after the write.
                const id = `pending:${++nextTemp.current}`;
                const first: PendingEdge = {
                  graphId: edgeGraph,
                  fromSubject,
                  toSubject,
                  style: relationships(graph)[0]?.style ?? "solid",
                  direction: "directed",
                };
                let choose!: (choice: PendingEdge) => void;
                const chosen = new Promise<PendingEdge>((resolve) => (choose = resolve));
                const work = (async () => {
                  const from = await savedNodeId(source!);
                  const to = await savedNodeId(target!);
                  const choice = await chosen;
                  if (from && to)
                    await actions.addEdge(edgeGraph, from, to, choice.style, choice.direction);
                })();
                pickerWork.current.set(id, { work, choose });
                trackEdge(id, first, work);
                const opened = { id, ...first };
                pickerRef.current = opened;
                setPicker(opened);
              }}
              onBeforeDelete={async ({ nodes: deletedNodes, edges: deletedEdges }) => {
                if (!canEdit) return false;
                // Everyone stays on every graph: only groups can be removed.
                const removable = deletedNodes.filter((node) => node.data.kind === "group");
                const ids = new Set(removable.map((node) => node.id));
                return {
                  nodes: removable,
                  edges: deletedEdges.filter(
                    (edge) => !ids.has(edge.source) && !ids.has(edge.target),
                  ),
                };
              }}
              onNodesDelete={(deletedNodes) => {
                if (!canEdit) return;
                for (const node of deletedNodes)
                  trackRemoval(node.id, true, actions.removeNode(node.id));
              }}
              onEdgesDelete={(deletedEdges) => {
                if (!canEdit) return;
                for (const edge of deletedEdges)
                  trackRemoval(edge.id, true, actions.removeEdge(edge.id));
              }}
            >
              <Background gap={24} size={1.3} color="#b4c8cd" />
              <Controls position="top-left" />
              <MiniMap />
              <Legend workspace={workspace} graph={graph} />
              {picker && pickerSpot && (
                <ViewportPortal>
                  <div
                    className="relationship-picker nodrag nopan nowheel"
                    role="dialog"
                    aria-label="New connection"
                    style={{ transform: `translate(-50%, -50%) translate(${pickerSpot.x}px, ${pickerSpot.y}px)` }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" || event.key === "Enter") closePicker();
                    }}
                  >
                    <RelationshipFields
                      graph={graph}
                      name={picker.id}
                      style={picker.style}
                      direction={picker.direction}
                      onStyle={(style) => setPicker((open) => open && { ...open, style })}
                      onDirection={(direction) =>
                        setPicker((open) => open && { ...open, direction })
                      }
                    />
                    <button type="button" className="primary" onClick={closePicker}>
                      Done
                    </button>
                  </div>
                </ViewportPortal>
              )}
            </ReactFlow>
          </div>
          {selectedPerson && (
            <aside className="graph-person-overlay nowheel" aria-label="Selected person">
              {renderPerson(selectedPerson.id, {
                onClose: () => setSelection(noSelection),
                onOpenPerson: selectPerson,
              })}
            </aside>
          )}
          {selectedGroup && (
            <aside className="graph-side-panel" aria-label="Selected group">
              <div className="graph-side-header">
                <h3>{selectedGroup.name}</h3>
                {closeButton}
              </div>
              {selectedGroupSize !== undefined && (
                <p>
                  {selectedGroupSize} {selectedGroupSize === 1 ? "person" : "people"}
                </p>
              )}
              <button
                type="button"
                className="icon-link"
                onClick={() =>
                  onOpenGroup(
                    selectedFieldGroup
                      ? { field: selectedFieldGroup.field, name: selectedFieldGroup.value }
                      : undefined,
                  )
                }
              >
                {selectedFieldGroup ? "Open group" : "Open Groups"}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </aside>
          )}
          {selectedEdge && (
            <aside className="graph-side-panel">
              <div className="graph-side-header">{closeButton}</div>
              <EdgePanel
                graph={graph}
                edge={selectedEdge}
                canEdit={canEdit}
                onStyle={(style) =>
                  trackEdgeChange(
                    selectedEdge.id,
                    { ...pendingEdgeChanges.get(selectedEdge.id), style },
                    actions.setEdgeStyle(selectedEdge.id, style),
                  )
                }
                onDirection={(direction) =>
                  trackEdgeChange(
                    selectedEdge.id,
                    { ...pendingEdgeChanges.get(selectedEdge.id), direction },
                    actions.setEdgeDirection(selectedEdge.id, direction),
                  )
                }
              />
            </aside>
          )}
          </div>
        </div>
      ) : (
        <div className="graph-empty">
          <h2>No graphs yet</h2>
          <p>
            {canEdit
              ? "Create a graph to map how people connect."
              : "An editor can create the first graph."}
          </p>
          {newGraphLink}
        </div>
      )}
    </section>
  );
}
