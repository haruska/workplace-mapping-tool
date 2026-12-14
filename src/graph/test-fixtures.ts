import type {
  Edge,
  Field,
  Graph,
  GraphNode,
  Group,
  Log,
  Person,
  Workspace,
} from "../model/types";

export function person(
  id: string,
  name: string,
  values: Record<string, string> = {},
): Person {
  return { id, row: 2, name, values };
}

export function group(id: string, name: string, typeId: string): Group {
  return { id, row: 2, name, typeId, deleted: false };
}

export function graph(
  id: string,
  title = id,
  overrides: Partial<Graph> = {},
): Graph {
  return {
    id,
    row: 2,
    title,
    solid: "",
    dashed: "",
    dotted: "",
    colorBy: null,
    shapeBy: null,
    deleted: false,
    ...overrides,
  };
}

export function node(
  id: string,
  graphId: string,
  subjectId: string,
  x: number,
  y: number,
): GraphNode {
  return { id, row: 2, graphId, subjectId, x, y, deleted: false };
}

export function edge(
  id: string,
  graphId: string,
  fromNodeId: string,
  toNodeId: string,
  overrides: Partial<Edge> = {},
): Edge {
  return {
    id,
    row: 2,
    graphId,
    fromNodeId,
    toNodeId,
    style: "solid",
    direction: "directed",
    dx: null,
    dy: null,
    deleted: false,
    ...overrides,
  };
}

export function log(
  id: string,
  personId: string,
  assessment: Log["assessment"],
  date = "2026-12-01",
): Log {
  return {
    id,
    row: 2,
    personId,
    organizerId: null,
    date,
    notes: "",
    assessment,
    values: {},
    deleted: false,
  };
}

export function selectField(
  header: string,
  options: string[],
  type: Field["type"] = "select",
): Field {
  return {
    header,
    column: 1,
    type,
    options,
    optionsFromRange: false,
    formula: [],
  };
}

export function workspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    settings: {
      formatVersion: 1,
      contactSheetId: 1,
      tabs: { groups: 2, graphs: 3, nodes: 4, edges: 5, logs: 6 },
      mapping: { name: "Name" },
      groupTypes: [
        { id: "type-department", name: "Department", shape: "ellipse" },
        { id: "type-shift", name: "Shift", shape: "rectangle" },
      ],
      multiselectColumns: [],
    },
    contactFields: [],
    logFields: [],
    people: [],
    groups: [],
    graphs: [],
    nodes: [],
    edges: [],
    logs: [],
    issues: [],
    repairs: { contact: [], groups: [] },
    ...overrides,
  };
}
