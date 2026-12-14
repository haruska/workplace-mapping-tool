import {
  Background,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type EdgeChange,
  type NodeChange,
} from "@xyflow/react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Workspace } from "../model/types";
import type { WmtStore } from "../sync/store";
import { EdgePanel } from "./EdgePanel";
import { markers } from "./geometry";
import { GraphPanel } from "./GraphPanel";
import { Legend } from "./Legend";
import { MidpointEdge, type CanvasEdge } from "./MidpointEdge";
import { NodeView } from "./NodeView";
import { canConnect, toFlow, type FlowEdge, type FlowNode } from "./toFlow";

const nodeTypes = { subject: NodeView };
const edgeTypes = { midpoint: MidpointEdge };
const deleteKeys = ["Backspace", "Delete"];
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
  onOpenPerson: (id: string) => void;
}

type Selection =
  | { kind: "none" }
  | { kind: "node"; id: string }
  | { kind: "edge"; id: string };

const noSelection: Selection = { kind: "none" };

export function GraphView({
  workspace,
  canEdit,
  actions,
  onOpenPerson,
}: GraphViewProps) {
  const graphs = workspace.graphs.filter((graph) => !graph.deleted);
  const [graphId, setGraphId] = useState<string | null>(graphs[0]?.id ?? null);
  const [selection, setSelection] = useState<Selection>(noSelection);
  const [newTitle, setNewTitle] = useState("");
  const [subjectId, setSubjectId] = useState("");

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

  const decoratedNodes = useMemo(
    () =>
      flow.nodes.map((node) => ({
        ...node,
        data: {
          ...node.data,
          canEdit,
          ...(node.data.kind === "person"
            ? { onOpen: () => onOpenPerson(node.data.subject.id) }
            : {}),
        },
      })),
    [flow.nodes, canEdit, onOpenPerson],
  );
  const [nodes, setNodes] = useState(decoratedNodes);
  useEffect(() => setNodes(decoratedNodes), [decoratedNodes]);

  const edges = useMemo(
    () =>
      flow.edges.map((edge) => {
        const { start, end } = markers(edge.data!.edge.direction);
        return {
          ...edge,
          data: {
            edge: edge.data!.edge,
            canEdit,
            onMidpoint: actions.setEdgeMidpoint,
          },
          markerStart: start ? arrow : undefined,
          markerEnd: end ? arrow : undefined,
        };
      }),
    [flow.edges, canEdit, actions.setEdgeMidpoint],
  );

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

  const placed = new Set(flow.nodes.map((node) => node.data.subject.id));
  const available = [
    ...workspace.people.map((person) => ({
      id: person.id,
      name: person.name,
      kind: "person" as const,
    })),
    ...workspace.groups
      .filter((group) => !group.deleted)
      .map((group) => ({
        id: group.id,
        name: group.name,
        kind: "group" as const,
      })),
  ].filter((subject) => !placed.has(subject.id));

  const selectedEdge =
    selection.kind === "edge"
      ? workspace.edges.find(
          (edge) =>
            edge.id === selection.id && !edge.deleted && edge.graphId === graphId,
        )
      : undefined;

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

  function createGraph(event: FormEvent) {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    setNewTitle("");
    void Promise.resolve(actions.createGraph(title)).then((id) => {
      if (typeof id === "string") {
        setGraphId(id);
        setSelection(noSelection);
      }
    });
  }

  function placeSubject() {
    if (!canEdit || graphId === null || subjectId === "") return;
    const index = flow.nodes.length;
    const x = 80 + (index % 4) * 220;
    const y = 80 + Math.floor(index / 4) * 120;
    void actions.addNode(graphId, subjectId, x, y);
    setSubjectId("");
  }

  return (
    <section className="graphs-view">
      <aside className="graph-sidebar">
        <header>
          <h2>Graphs</h2>
        </header>
        <ul className="graph-list">
          {graphs.map((candidate) => (
            <li key={candidate.id}>
              <button
                type="button"
                aria-current={candidate.id === graphId ? "page" : undefined}
                onClick={() => {
                  setGraphId(candidate.id);
                  setSelection(noSelection);
                }}
              >
                {candidate.title}
              </button>
            </li>
          ))}
        </ul>
        {canEdit && (
          <form className="new-graph" onSubmit={createGraph}>
            <label className="editor-field">
              New graph title
              <input
                value={newTitle}
                onChange={(event) => setNewTitle(event.currentTarget.value)}
              />
            </label>
            <button type="submit" disabled={newTitle.trim() === ""}>
              Create graph
            </button>
          </form>
        )}
        {graph &&
          (selectedEdge ? (
            <EdgePanel
              graph={graph}
              edge={selectedEdge}
              canEdit={canEdit}
              onStyle={(style) => actions.setEdgeStyle(selectedEdge.id, style)}
              onDirection={(direction) =>
                actions.setEdgeDirection(selectedEdge.id, direction)
              }
            />
          ) : (
            <GraphPanel
              workspace={workspace}
              graph={graph}
              canEdit={canEdit}
              onRename={(title) => actions.renameGraph(graph.id, title)}
              onAppearance={(changes) =>
                actions.setGraphAppearance(graph.id, changes)
              }
              onDelete={() => actions.deleteGraph(graph.id)}
            />
          ))}
      </aside>

      {graph ? (
        <div className="graph-workspace">
          <header className="graph-toolbar">
            <div>
              <h2>{graph.title}</h2>
            </div>
            <div className="graph-actions">
              <span>{flow.nodes.length} mapped</span>
              {canEdit && available.length > 0 && (
                <div className="graph-place">
                  <select
                    aria-label="Person or group"
                    value={subjectId}
                    onChange={(event) => setSubjectId(event.currentTarget.value)}
                  >
                    <option value="">Choose a person or group</option>
                    {available.map((subject) => (
                      <option key={subject.id} value={subject.id}>
                        {subject.name}
                        {subject.kind === "group" ? " (group)" : ""}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={subjectId === ""}
                    onClick={placeSubject}
                  >
                    Place on graph
                  </button>
                </div>
              )}
            </div>
          </header>
          <div className="graph-stage">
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
              fitView
              onNodesChange={(changes) => {
                updateSelection("node", changes);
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
              onPaneClick={() => setSelection(noSelection)}
              onNodeDragStop={(_, __, draggedNodes) => {
                if (!canEdit) return;
                for (const dragged of draggedNodes) {
                  void actions.moveNode(
                    dragged.id,
                    dragged.position.x,
                    dragged.position.y,
                  );
                }
              }}
              onConnect={({ source, target }) => {
                if (!canEdit || graphId === null || !canConnect(source, target)) {
                  return;
                }
                void actions.addEdge(graphId, source, target, "solid", "directed");
              }}
              onBeforeDelete={async ({ nodes: deletedNodes, edges: deletedEdges }) => {
                if (!canEdit) return false;
                const ids = new Set(deletedNodes.map((node) => node.id));
                return {
                  nodes: deletedNodes,
                  edges: deletedEdges.filter(
                    (edge) => !ids.has(edge.source) && !ids.has(edge.target),
                  ),
                };
              }}
              onNodesDelete={(deletedNodes) => {
                if (!canEdit) return;
                for (const node of deletedNodes) void actions.removeNode(node.id);
              }}
              onEdgesDelete={(deletedEdges) => {
                if (!canEdit) return;
                for (const edge of deletedEdges) void actions.removeEdge(edge.id);
              }}
            >
              <Background gap={24} size={1.3} color="#b4c8cd" />
              <Controls position="top-left" />
              <MiniMap />
              <Legend workspace={workspace} graph={graph} />
            </ReactFlow>
          </div>
        </div>
      ) : (
        <div className="graph-empty">
          <h2>No graphs yet</h2>
          <p>
            {canEdit
              ? "Create a graph to start placing people and groups."
              : "An editor can create the first graph."}
          </p>
        </div>
      )}
    </section>
  );
}
