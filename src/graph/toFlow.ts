import type {
  Edge as FlowEdgeBase,
  Node as FlowNodeBase,
} from "@xyflow/react";
import type { Edge, GraphNode, Group, Person, Shape, Workspace } from "../model/types";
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
}

export type FlowNode = FlowNodeBase<FlowNodeData, "subject">;
export type FlowEdge = FlowEdgeBase<{ edge: Edge }, "midpoint">;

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
