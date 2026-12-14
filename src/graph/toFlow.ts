import type {
  Edge as FlowEdgeBase,
  Node as FlowNodeBase,
} from "@xyflow/react";
import type { Edge, GraphNode, Group, Person, Shape, Workspace } from "../model/types";
import { fieldGroupSubject } from "../model/fieldGroup";
import { nodeAppearance } from "./appearance";

export interface FlowNodeData {
  /** xyflow requires node data to be an object record. */
  [key: string]: unknown;
  subject: Person | Group;
  kind: "person" | "group";
  color: string;
  shape: Shape;
  onOpen?: () => void;
  canEdit?: boolean;
  /** True for a person shown by default with no saved position on this graph. */
  auto?: boolean;
}

export type FlowNode = FlowNodeBase<FlowNodeData, "subject">;
export type FlowEdge = FlowEdgeBase<{ edge: Edge }, "midpoint">;

const AUTO_PREFIX = "auto:";
const AUTO_COLUMNS = 4;
const AUTO_DX = 220;
const AUTO_DY = 120;
const AUTO_ORIGIN = 80;

/** The flow ID of a person who has no saved node on the graph yet. */
export function autoNodeId(personId: string): string {
  return `${AUTO_PREFIX}${personId}`;
}

/** The person behind an automatic node ID, or null for a saved node. */
export function autoPersonId(flowId: string): string | null {
  return flowId.startsWith(AUTO_PREFIX) ? flowId.slice(AUTO_PREFIX.length) : null;
}

function subjectOf(
  workspace: Workspace,
  node: GraphNode,
): { subject: Person | Group; kind: "person" | "group" } | null {
  const person = workspace.people.find((candidate) => candidate.id === node.subjectId);
  if (person) return { subject: person, kind: "person" };
  const group = workspace.groups.find(
    (candidate) => candidate.id === node.subjectId && !candidate.deleted,
  );
  if (group) return { subject: group, kind: "group" };
  const fieldGroup = fieldGroupSubject(workspace, node.subjectId);
  if (fieldGroup) return { subject: fieldGroup, kind: "group" };
  return null;
}

/** Nodes and edges of one graph, styled by that graph's own settings. */
export function toFlow(
  workspace: Workspace,
  graphId: string,
): { nodes: FlowNode[]; edges: FlowEdge[] } {
  const graph = workspace.graphs.find(
    (candidate) => candidate.id === graphId && !candidate.deleted,
  );
  const nodes: FlowNode[] = [];
  for (const node of workspace.nodes) {
    if (node.deleted || node.graphId !== graphId) continue;
    const subject = subjectOf(workspace, node);
    if (!subject) continue;
    nodes.push({
      id: node.id,
      type: "subject",
      position: { x: node.x, y: node.y },
      data: {
        ...subject,
        ...(graph
          ? nodeAppearance(workspace, graph, node.subjectId)
          : { color: "#ffffff", shape: "rectangle" }),
      },
    });
  }

  // Every person is on every graph. People without a saved position are laid
  // out in roster order on a grid below the saved nodes; dragging one saves it.
  const shown = new Set(nodes.map((node) => node.data.subject.id));
  const top = nodes.length
    ? Math.max(...nodes.map((node) => node.position.y)) + AUTO_DY * 1.5
    : AUTO_ORIGIN;
  let index = 0;
  for (const person of workspace.people) {
    if (shown.has(person.id)) continue;
    nodes.push({
      id: autoNodeId(person.id),
      type: "subject",
      position: {
        x: AUTO_ORIGIN + (index % AUTO_COLUMNS) * AUTO_DX,
        y: top + Math.floor(index / AUTO_COLUMNS) * AUTO_DY,
      },
      data: {
        subject: person,
        kind: "person",
        auto: true,
        ...(graph
          ? nodeAppearance(workspace, graph, person.id)
          : { color: "#ffffff", shape: "rectangle" }),
      },
    });
    index += 1;
  }

  const ids = new Set(nodes.map((node) => node.id));
  const edges = workspace.edges
    .filter(
      (edge) =>
        !edge.deleted &&
        edge.graphId === graphId &&
        ids.has(edge.fromNodeId) &&
        ids.has(edge.toNodeId),
    )
    .map<FlowEdge>((edge) => ({
      id: edge.id,
      type: "midpoint",
      source: edge.fromNodeId,
      target: edge.toNodeId,
      data: { edge },
    }));

  return { nodes, edges };
}

export function canConnect(
  source: string | null,
  target: string | null,
): boolean {
  return source !== null && target !== null && source !== target;
}
