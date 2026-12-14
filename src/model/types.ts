export type Shape = "rectangle" | "ellipse" | "diamond";
export type Grid = string[][];
export type FieldType = "text" | "select" | "multiselect" | "numeric" | "date";

export interface Field {
  header: string;
  column: number;
  type: FieldType;
  options: string[];
  optionsFromRange: boolean;
  formula: boolean[];
}

export interface ContactMapping {
  name: string;
  email?: string;
  phone?: string;
}

export interface GroupType {
  id: string;
  name: string;
  shape: Shape;
}

export interface Settings {
  formatVersion: 1;
  contactSheetId: number;
  tabs: Record<"groups" | "graphs" | "nodes" | "edges" | "logs", number>;
  mapping: ContactMapping;
  groupTypes: GroupType[];
  multiselectColumns: string[];
  /** Allowed options for multiselect columns that have no Sheets dropdown. */
  multiselectOptions?: Record<string, string[]>;
  /** Rows that already have a WMT ID but no permanent tag; WMT stops retrying them. */
  tagFallbacks?: string[];
  /** Select or multiselect People fields that are not used as groups. */
  groupingOff?: string[];
}

export interface RowTag {
  metadataId: number;
  value: string;
  row: number;
}

export interface Person {
  id: string;
  row: number;
  name: string;
  email?: string;
  phone?: string;
  values: Record<string, string>;
}

export interface Group {
  id: string;
  row: number;
  name: string;
  typeId: string;
  deleted: boolean;
}

export interface Graph {
  id: string;
  row: number;
  title: string;
  solid: string;
  dashed: string;
  dotted: string;
  colorBy: string | null;
  shapeBy: string | null;
  deleted: boolean;
}

export interface GraphNode {
  id: string;
  row: number;
  graphId: string;
  subjectId: string;
  x: number;
  y: number;
  deleted: boolean;
}

export interface Edge {
  id: string;
  row: number;
  graphId: string;
  fromNodeId: string;
  toNodeId: string;
  style: "solid" | "dashed" | "dotted";
  direction: "directed" | "bidirected" | "undirected";
  dx: number | null;
  dy: number | null;
  deleted: boolean;
}

export interface Log {
  id: string;
  row: number;
  personId: string;
  organizerId: string | null;
  date: string;
  notes: string;
  assessment: 1 | 2 | 3 | 4 | 5 | null;
  values: Record<string, string>;
  deleted: boolean;
}

export type IssueKind =
  | "duplicate-id"
  | "missing-subject"
  | "unmapped-header"
  | "untagged-row"
  | "blank-tagged-row"
  | "malformed-row"
  | "tag-limit";

export interface Issue {
  kind: IssueKind;
  tab: string;
  row: number;
  id?: string;
  message: string;
}

export type Repair =
  | { kind: "new-identity"; row: number }
  | { kind: "move-tag"; metadataId: number; toRow: number }
  | { kind: "rewrite-id-cell"; row: number; id: string }
  | { kind: "tag-existing-id"; row: number; id: string }
  | { kind: "remove-tag"; metadataId: number };

export interface Workspace {
  settings: Settings;
  contactFields: Field[];
  logFields: Field[];
  people: Person[];
  groups: Group[];
  graphs: Graph[];
  nodes: GraphNode[];
  edges: Edge[];
  logs: Log[];
  issues: Issue[];
  repairs: { contact: Repair[]; groups: Repair[] };
}

export interface WorkbookInput {
  grids: Record<"contact" | "groups" | "graphs" | "nodes" | "edges" | "logs", Grid>;
  tags: Record<"contact" | "groups", RowTag[]>;
  contactFields: Field[];
  logFields: Field[];
}
