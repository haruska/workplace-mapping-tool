import { isFieldGroupId, parseFieldGroupId } from "./fieldGroup";
import { normalizeHeader } from "./mapping";
import type {
  Edge,
  Field,
  Graph,
  GraphNode,
  Grid,
  Group,
  Issue,
  Log,
  Person,
  Repair,
  RowTag,
  Settings,
  Workspace,
  WorkbookInput,
} from "./types";

type TabKey = "groups" | "graphs" | "nodes" | "edges" | "logs";

export const TAG_BUDGET_CHARS = 30000;
export const TAG_KEY = "wmt-id";
const WMT_ID_LENGTH = 36;
const NEW_TAG_COST = TAG_KEY.length + WMT_ID_LENGTH;
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const TAB_HEADERS: Record<TabKey, string[]> = {
  groups: ["Name", "Type", "WMT ID", "Deleted"],
  graphs: [
    "Title",
    "Solid means",
    "Dashed means",
    "Dotted means",
    "Color by",
    "Shape by",
    "WMT ID",
    "Deleted",
  ],
  nodes: ["Graph", "Name", "X", "Y", "WMT ID", "Graph ID", "Person or Group ID", "Deleted"],
  edges: [
    "Graph",
    "From",
    "To",
    "Style",
    "Direction",
    "WMT ID",
    "Graph ID",
    "From node ID",
    "To node ID",
    "Midpoint dx",
    "Midpoint dy",
    "Deleted",
  ],
  logs: ["Person", "Date", "Organizer", "Notes", "Assessment", "WMT ID", "Person ID", "Organizer ID", "Deleted"],
};

const LOG_FIXED_HEADERS = ["Person", "Date", "Organizer", "Notes", "Assessment"];
const LOG_APP_HEADERS = ["WMT ID", "Person ID", "Organizer ID", "Deleted"];
const LOG_RESERVED: Record<string, true> = Object.fromEntries(
  [...LOG_FIXED_HEADERS, ...LOG_APP_HEADERS].map((header) => [header, true]),
);

function isValidID(value: string): boolean {
  return ID_PATTERN.test(value);
}

function logHeaders(logFields: Field[]): string[] {
  const custom = logFields
    .map((field) => field.header.trim())
    .filter((header) => header !== "" && LOG_RESERVED[header] !== true);
  return [...LOG_FIXED_HEADERS, ...custom, ...LOG_APP_HEADERS];
}

interface HeaderIndex {
  columns: Map<string, number>;
  counts: Map<string, number>;
}

function headerIndex(grid: Grid): HeaderIndex {
  const columns = new Map<string, number>();
  const counts = new Map<string, number>();
  for (const [index, raw] of (grid[0] ?? []).entries()) {
    const header = raw.trim();
    counts.set(header, (counts.get(header) ?? 0) + 1);
    if (!columns.has(header)) columns.set(header, index);
  }
  return { columns, counts };
}

function exactColumn(index: HeaderIndex, header: string): number | undefined {
  const key = header.trim();
  return index.counts.get(key) === 1 ? index.columns.get(key) : undefined;
}

function headerIssues(
  tab: TabKey | "contact",
  index: HeaderIndex,
  required: string[],
): Issue[] {
  const issues: Issue[] = [];
  const seen = new Set<string>();
  const label = tab === "contact" ? "contact tab" : `${tab} tab`;
  for (const raw of required) {
    const header = raw.trim();
    if (header === "" || seen.has(header)) continue;
    seen.add(header);
    const count = index.counts.get(header) ?? 0;
    if (count === 0) {
      issues.push({
        kind: "unmapped-header",
        tab,
        row: 1,
        message: `Header "${header}" is missing from the ${label}.`,
      });
    } else if (count > 1) {
      issues.push({
        kind: "unmapped-header",
        tab,
        row: 1,
        message: `Header "${header}" appears more than once on the ${label}; WMT cannot choose a column.`,
      });
    }
  }
  for (const [header, count] of index.counts) {
    if (header !== "" && count > 1 && !seen.has(header)) {
      issues.push({
        kind: "unmapped-header",
        tab,
        row: 1,
        message: `Header "${header}" appears more than once on the ${label}; WMT cannot choose a column.`,
      });
    }
  }
  return issues;
}

function cell(row: string[] | undefined, column: number | undefined): string {
  return column === undefined ? "" : (row?.[column] ?? "").trim();
}

function headerCell(row: string[] | undefined, index: HeaderIndex, header: string): string {
  return cell(row, exactColumn(index, header));
}

function isBlank(row: string[] | undefined): boolean {
  return !row || row.every((value) => value.trim() === "");
}

interface RawRow {
  row: number;
  id: string;
  data: string[];
  deleted: boolean;
}

function readRows(
  tab: TabKey,
  grid: Grid,
  index: HeaderIndex,
): { rows: RawRow[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const idColumn = exactColumn(index, "WMT ID");
  const deletedColumn = exactColumn(index, "Deleted");
  const candidates: RawRow[] = [];

  for (let rowIndex = 1; rowIndex < grid.length; rowIndex += 1) {
    const data = grid[rowIndex] ?? [];
    if (isBlank(data)) continue;
    const id = cell(data, idColumn);
    if (!isValidID(id)) {
      issues.push({
        kind: "malformed-row",
        tab,
        row: rowIndex + 1,
        ...(id ? { id } : {}),
        message: id
          ? `WMT ID "${id}" on the ${tab} tab is not a UUID.`
          : `Row ${rowIndex + 1} on the ${tab} tab has no WMT ID.`,
      });
      continue;
    }
    candidates.push({ row: rowIndex + 1, id, data, deleted: cell(data, deletedColumn) !== "" });
  }

  const rowsByID = new Map<string, RawRow[]>();
  for (const candidate of candidates) {
    const list = rowsByID.get(candidate.id) ?? [];
    list.push(candidate);
    rowsByID.set(candidate.id, list);
  }

  const rows: RawRow[] = [];
  for (const candidate of candidates) {
    const copies = rowsByID.get(candidate.id) ?? [];
    if (copies.length > 1) {
      issues.push({
        kind: "duplicate-id",
        tab,
        row: candidate.row,
        id: candidate.id,
        message: `WMT ID "${candidate.id}" appears more than once on the ${tab} tab.`,
      });
    } else {
      rows.push(candidate);
    }
  }

  return { rows, issues };
}

interface TaggedRow {
  row: number;
  id: string;
  data: string[];
}

interface TaggedResult {
  rows: TaggedRow[];
  repairs: Repair[];
  issues: Issue[];
}

function parseTaggedTab(
  tab: "contact" | "groups",
  grid: Grid,
  tags: RowTag[],
  idColumn: number | undefined,
  nameColumn: number | undefined,
  fallbacks: Set<string>,
): TaggedResult {
  const rows: TaggedRow[] = [];
  const repairs: Repair[] = [];
  const issues: Issue[] = [];
  const dataByRow = new Map<number, string[]>();
  for (let index = 1; index < grid.length; index += 1) {
    dataByRow.set(index + 1, grid[index] ?? []);
  }
  const rowNumbers = [...new Set([...dataByRow.keys(), ...tags.map((tag) => tag.row)])].sort(
    (left, right) => left - right,
  );

  const invalidTagsByRow = new Map<number, RowTag[]>();
  const validTags: RowTag[] = [];
  for (const rowTag of tags) {
    const value = rowTag.value.trim();
    if (isValidID(value)) {
      validTags.push({ ...rowTag, value });
    } else {
      const invalid = invalidTagsByRow.get(rowTag.row) ?? [];
      invalid.push(rowTag);
      invalidTagsByRow.set(rowTag.row, invalid);
    }
  }
  for (const list of invalidTagsByRow.values()) {
    list.sort((left, right) => left.metadataId - right.metadataId);
  }

  const tagsByRow = new Map<number, RowTag[]>();
  const tagCounts = new Map<string, number>();
  for (const rowTag of validTags) {
    const atRow = tagsByRow.get(rowTag.row) ?? [];
    atRow.push(rowTag);
    tagsByRow.set(rowTag.row, atRow);
    tagCounts.set(rowTag.value, (tagCounts.get(rowTag.value) ?? 0) + 1);
  }
  for (const list of tagsByRow.values()) {
    list.sort((left, right) => left.metadataId - right.metadataId);
  }

  const retainedTagsByID = new Map<string, { tag: RowTag; blank: boolean }>();
  const resolvedRows: { row: number; data: string[]; idCell: string; blank: boolean; tag?: RowTag }[] = [];
  const claimantCounts = new Map<string, number>();

  let usedCharacters = tags.reduce(
    (total, rowTag) => total + TAG_KEY.length + rowTag.value.length,
    0,
  );
  const reserveTag = (): boolean => {
    if (usedCharacters + NEW_TAG_COST > TAG_BUDGET_CHARS) return false;
    usedCharacters += NEW_TAG_COST;
    return true;
  };

  for (const row of rowNumbers) {
    const data = dataByRow.get(row) ?? [];
    const idCell = cell(data, idColumn);
    const malformedTags = invalidTagsByRow.get(row) ?? [];
    const rowTags = tagsByRow.get(row) ?? [];
    if (malformedTags.length > 0 && rowTags.length === 0) {
      for (const rowTag of malformedTags) {
        issues.push({
          kind: "malformed-row",
          tab,
          row,
          message: `Row ${row} has row tag "${rowTag.value}", which is not a WMT UUID.`,
        });
      }
      continue;
    }
    if (rowTags.length === 0 && idCell && !isValidID(idCell)) {
      issues.push({
        kind: "malformed-row",
        tab,
        row,
        id: idCell,
        message: `WMT ID "${idCell}" on row ${row} is not a UUID.`,
      });
      continue;
    }

    const repeated = [
      ...new Set(rowTags.filter((tag) => (tagCounts.get(tag.value) ?? 0) > 1).map((tag) => tag.value)),
    ];
    if (repeated.length > 0) {
      for (const value of repeated) {
        issues.push({
          kind: "duplicate-id",
          tab,
          row,
          id: value,
          message: `WMT ID "${value}" has duplicate row tags.`,
        });
      }
      continue;
    }

    let retainedTag: RowTag | undefined = rowTags[0];
    if (rowTags.length > 1) {
      retainedTag = rowTags.find((tag) => tag.value === idCell);
      if (!retainedTag) {
        issues.push({
          kind: "malformed-row",
          tab,
          row,
          message: `Row ${row} has multiple row tags but none matches its WMT ID.`,
        });
        continue;
      }
      for (const tag of rowTags) {
        if (tag !== retainedTag) repairs.push({ kind: "remove-tag", metadataId: tag.metadataId });
      }
    }
    for (const rowTag of malformedTags) {
      repairs.push({ kind: "remove-tag", metadataId: rowTag.metadataId });
    }

    const blank = isBlank(data);
    resolvedRows.push({ row, data, idCell, blank, tag: retainedTag });
    if (retainedTag) {
      retainedTagsByID.set(retainedTag.value, { tag: retainedTag, blank });
    } else if (!blank && idCell) {
      claimantCounts.set(idCell, (claimantCounts.get(idCell) ?? 0) + 1);
    }
  }

  // A discarded tag must not make an untagged row look like a copy.
  for (const { row, data, idCell, blank, tag } of resolvedRows) {
    if (blank) {
      if (tag) {
        const claimed = claimantCounts.has(tag.value);
        if (!claimed) {
          issues.push({
            kind: "blank-tagged-row",
            tab,
            row,
            id: tag.value,
            message: `Row ${row} has tag "${tag.value}" but every cell is blank.`,
          });
        }
      }
      continue;
    }

    if (!tag) {
      if (idCell) {
        const claimantCount = claimantCounts.get(idCell) ?? 0;
        const owner = retainedTagsByID.get(idCell);
        const ownerPopulated = owner !== undefined && !owner.blank;
        // Duplicate raw tags are unresolved, not available for adoption; a recorded
        // fallback never hides a duplicate claim.
        if ((tagCounts.get(idCell) ?? 0) > 1 || (!ownerPopulated && claimantCount > 1)) {
          issues.push({
            kind: "duplicate-id",
            tab,
            row,
            id: idCell,
            message: `WMT ID "${idCell}" is claimed by more than one row on the ${tab} tab.`,
          });
        } else if (fallbacks.has(idCell)) {
          issues.push({
            kind: "tag-limit",
            tab,
            row,
            id: idCell,
            message: `The ${tab} tab has no developer-metadata left to tag row ${row}.`,
          });
          rows.push({ row, id: idCell, data });
        } else if (!owner) {
          if (reserveTag()) {
            repairs.push({ kind: "tag-existing-id", row, id: idCell });
            rows.push({ row, id: idCell, data });
          } else {
            issues.push({
              kind: "tag-limit",
              tab,
              row,
              id: idCell,
              message: `The ${tab} tab has no developer-metadata left to tag row ${row}.`,
            });
            rows.push({ row, id: idCell, data });
          }
        } else if (owner.blank) {
          repairs.push({ kind: "move-tag", metadataId: owner.tag.metadataId, toRow: row });
          rows.push({ row, id: idCell, data });
        } else if (reserveTag()) {
          repairs.push({ kind: "new-identity", row });
        } else {
          issues.push({
            kind: "tag-limit",
            tab,
            row,
            message: `The ${tab} tab has no developer-metadata left to tag row ${row}.`,
          });
        }
      } else if (nameColumn !== undefined && cell(data, nameColumn) !== "") {
        if (reserveTag()) {
          repairs.push({ kind: "new-identity", row });
        } else {
          issues.push({
            kind: "tag-limit",
            tab,
            row,
            message: `The ${tab} tab has no developer-metadata left to tag row ${row}.`,
          });
        }
      } else {
        issues.push({
          kind: "untagged-row",
          tab,
          row,
          message: `Row ${row} has data but no WMT ID, no row tag, and no name.`,
        });
      }
      continue;
    }

    if (idCell !== tag.value) {
      repairs.push({ kind: "rewrite-id-cell", row, id: tag.value });
    }
    rows.push({ row, id: tag.value, data });
  }

  return { rows, repairs, issues };
}

function parseNumber(value: string): number | null {
  if (value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseWorkspace(settings: Settings, input: WorkbookInput): Workspace {
  const issues: Issue[] = [];

  const contactIndexes = headerIndex(input.grids.contact);
  issues.push(
    ...headerIssues("contact", contactIndexes, [
      "WMT ID",
      settings.mapping.name,
      settings.mapping.email ?? "",
      settings.mapping.phone ?? "",
    ]),
  );

  const contactIDColumn = exactColumn(contactIndexes, "WMT ID");
  const nameColumn = exactColumn(contactIndexes, settings.mapping.name);
  const emailColumn = settings.mapping.email
    ? exactColumn(contactIndexes, settings.mapping.email)
    : undefined;
  const phoneColumn = settings.mapping.phone
    ? exactColumn(contactIndexes, settings.mapping.phone)
    : undefined;
  const tagFallbacks = new Set(settings.tagFallbacks ?? []);
  const taggedContact = parseTaggedTab(
    "contact",
    input.grids.contact,
    input.tags.contact,
    contactIDColumn,
    nameColumn,
    tagFallbacks,
  );
  issues.push(...taggedContact.issues);

  const contactColumns = input.contactFields.map((field) => ({
    field,
    column: exactColumn(contactIndexes, field.header),
  }));
  const people: Person[] = taggedContact.rows.map(({ row, id, data }) => {
    const valueEntries: Array<[string, string]> = [];
    for (const { field, column } of contactColumns) {
      if (field.header.trim() === "WMT ID" || column === undefined) continue;
      valueEntries.push([field.header, cell(data, column)]);
    }
    const name = cell(data, nameColumn);
    const email = cell(data, emailColumn);
    const phone = cell(data, phoneColumn);
    return {
      id,
      row,
      name,
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
      values: Object.fromEntries(valueEntries),
    };
  });

  const groupIndexes = headerIndex(input.grids.groups);
  issues.push(...headerIssues("groups", groupIndexes, TAB_HEADERS.groups));
  const taggedGroups = parseTaggedTab(
    "groups",
    input.grids.groups,
    input.tags.groups,
    exactColumn(groupIndexes, "WMT ID"),
    exactColumn(groupIndexes, "Name"),
    tagFallbacks,
  );
  issues.push(...taggedGroups.issues);
  const groupTypeColumn = exactColumn(groupIndexes, "Type");
  const groupDeletedColumn = exactColumn(groupIndexes, "Deleted");
  const groups: Group[] = taggedGroups.rows.map(({ row, id, data }) => {
    const typeCell = cell(data, groupTypeColumn);
    const groupType = settings.groupTypes.find(
      (candidate) =>
        candidate.id === typeCell || normalizeHeader(candidate.name) === normalizeHeader(typeCell),
    );
    return {
      id,
      row,
      name: headerCell(data, groupIndexes, "Name"),
      typeId: groupType?.id ?? typeCell,
      deleted: cell(data, groupDeletedColumn) !== "",
    };
  });

  const graphIndexes = headerIndex(input.grids.graphs);
  issues.push(...headerIssues("graphs", graphIndexes, TAB_HEADERS.graphs));
  const graphRows = readRows("graphs", input.grids.graphs, graphIndexes);
  issues.push(...graphRows.issues);
  const graphs: Graph[] = graphRows.rows.map(({ row, id, data, deleted }) => {
    const colorBy = headerCell(data, graphIndexes, "Color by");
    return {
      id,
      row,
      title: headerCell(data, graphIndexes, "Title"),
      solid: headerCell(data, graphIndexes, "Solid means"),
      dashed: headerCell(data, graphIndexes, "Dashed means"),
      dotted: headerCell(data, graphIndexes, "Dotted means"),
      colorBy:
        colorBy === "" ? null : normalizeHeader(colorBy) === "assessment" ? "assessment" : colorBy,
      shapeBy: headerCell(data, graphIndexes, "Shape by") || null,
      deleted,
    };
  });
  const graphIDs = new Set(graphs.map((graph) => graph.id));

  const nodeIndexes = headerIndex(input.grids.nodes);
  issues.push(...headerIssues("nodes", nodeIndexes, TAB_HEADERS.nodes));
  const nodeRows = readRows("nodes", input.grids.nodes, nodeIndexes);
  issues.push(...nodeRows.issues);
  const nodes: GraphNode[] = [];
  for (const { row, id, data, deleted } of nodeRows.rows) {
    const graphId = headerCell(data, nodeIndexes, "Graph ID");
    const subjectId = headerCell(data, nodeIndexes, "Person or Group ID");
    const x = parseNumber(headerCell(data, nodeIndexes, "X"));
    const y = parseNumber(headerCell(data, nodeIndexes, "Y"));
    const subjectFormat = isValidID(subjectId) || parseFieldGroupId(subjectId) !== null;
    if (!isValidID(graphId) || !subjectFormat || x === null || y === null) {
      issues.push({
        kind: "malformed-row",
        tab: "nodes",
        row,
        id,
        message: `Row ${row} on the nodes tab needs a graph UUID, a subject UUID, and numeric X and Y.`,
      });
      continue;
    }
    nodes.push({ id, row, graphId, subjectId, x, y, deleted });
  }
  const nodeIDs = new Map(nodes.map((node) => [node.id, node]));
  const personIDs = new Set(people.map((person) => person.id));
  const groupIDs = new Set(groups.map((group) => group.id));
  const knownSubject = (id: string) =>
    personIDs.has(id) || groupIDs.has(id) || isFieldGroupId(input.contactFields, id);

  for (const node of nodes) {
    if (!graphIDs.has(node.graphId)) {
      issues.push({
        kind: "missing-subject",
        tab: "nodes",
        row: node.row,
        id: node.id,
        message: `Node "${node.id}" points at unknown graph "${node.graphId}".`,
      });
    }
    if (!knownSubject(node.subjectId)) {
      issues.push({
        kind: "missing-subject",
        tab: "nodes",
        row: node.row,
        id: node.id,
        message: `Node "${node.id}" points at unknown person or group "${node.subjectId}".`,
      });
    }
  }

  const edgeIndexes = headerIndex(input.grids.edges);
  issues.push(...headerIssues("edges", edgeIndexes, TAB_HEADERS.edges));
  const edgeRows = readRows("edges", input.grids.edges, edgeIndexes);
  issues.push(...edgeRows.issues);
  const edges: Edge[] = [];
  for (const { row, id, data, deleted } of edgeRows.rows) {
    const graphId = headerCell(data, edgeIndexes, "Graph ID");
    const fromNodeId = headerCell(data, edgeIndexes, "From node ID");
    const toNodeId = headerCell(data, edgeIndexes, "To node ID");
    const rawStyle = headerCell(data, edgeIndexes, "Style").toLowerCase();
    const rawDirection = headerCell(data, edgeIndexes, "Direction").toLowerCase();
    const rawDx = headerCell(data, edgeIndexes, "Midpoint dx");
    const rawDy = headerCell(data, edgeIndexes, "Midpoint dy");
    const dx = parseNumber(rawDx);
    const dy = parseNumber(rawDy);
    const style =
      rawStyle === "solid" || rawStyle === "dashed" || rawStyle === "dotted" ? rawStyle : undefined;
    const direction =
      rawDirection === "" ||
      rawDirection === "undirected" ||
      rawDirection === "none" ||
      rawDirection === "no direction"
        ? "undirected"
        : rawDirection === "directed" ||
            rawDirection === "one-way" ||
            rawDirection === "one way"
          ? "directed"
          : rawDirection === "bidirected" ||
              rawDirection === "bidirectional" ||
              rawDirection === "two-way" ||
              rawDirection === "two way"
            ? "bidirected"
            : undefined;
    if (
      !isValidID(graphId) ||
      !isValidID(fromNodeId) ||
      !isValidID(toNodeId) ||
      !style ||
      !direction ||
      (rawDx !== "" && dx === null) ||
      (rawDy !== "" && dy === null)
    ) {
      issues.push({
        kind: "malformed-row",
        tab: "edges",
        row,
        id,
        message: `Row ${row} on the edges tab has a missing UUID, an unknown style or direction, or a non-numeric midpoint.`,
      });
      continue;
    }

    const graphKnown = graphIDs.has(graphId);
    const fromNode = nodeIDs.get(fromNodeId);
    const toNode = nodeIDs.get(toNodeId);
    if (!graphKnown) {
      issues.push({
        kind: "missing-subject",
        tab: "edges",
        row,
        id,
        message: `Edge "${id}" points at unknown graph "${graphId}".`,
      });
    }
    if (!fromNode) {
      issues.push({
        kind: "missing-subject",
        tab: "edges",
        row,
        id,
        message: `Edge "${id}" points at unknown node "${fromNodeId}".`,
      });
    }
    if (!toNode) {
      issues.push({
        kind: "missing-subject",
        tab: "edges",
        row,
        id,
        message: `Edge "${id}" points at unknown node "${toNodeId}".`,
      });
    }
    const wrongGraph =
      graphKnown &&
      ((fromNode !== undefined && fromNode.graphId !== graphId) ||
        (toNode !== undefined && toNode.graphId !== graphId));
    if (wrongGraph) {
      issues.push({
        kind: "missing-subject",
        tab: "edges",
        row,
        id,
        message: `Edge "${id}" connects a node that belongs to a different graph.`,
      });
    }
    const fromSubjectValid = fromNode !== undefined && knownSubject(fromNode.subjectId);
    const toSubjectValid = toNode !== undefined && knownSubject(toNode.subjectId);
    if ((fromNode && !fromSubjectValid) || (toNode && !toSubjectValid)) {
      issues.push({
        kind: "missing-subject",
        tab: "edges",
        row,
        id,
        message: `Edge "${id}" points at a node whose person or group is missing.`,
      });
    }

    const live =
      graphKnown &&
      fromNode !== undefined &&
      toNode !== undefined &&
      !fromNode.deleted &&
      !toNode.deleted &&
      fromNode.graphId === graphId &&
      toNode.graphId === graphId &&
      fromSubjectValid &&
      toSubjectValid;
    if (!deleted && !live) continue;
    edges.push({
      id,
      row,
      graphId,
      fromNodeId,
      toNodeId,
      style,
      direction,
      dx: rawDx === "" ? null : dx,
      dy: rawDy === "" ? null : dy,
      deleted,
    });
  }

  const logIndexes = headerIndex(input.grids.logs);
  issues.push(...headerIssues("logs", logIndexes, logHeaders(input.logFields)));
  const logRows = readRows("logs", input.grids.logs, logIndexes);
  issues.push(...logRows.issues);
  const logs: Log[] = [];
  for (const { row, id, data, deleted } of logRows.rows) {
    const personId = headerCell(data, logIndexes, "Person ID");
    if (!isValidID(personId)) {
      issues.push({
        kind: "malformed-row",
        tab: "logs",
        row,
        id,
        message: `Log "${id}" needs a person UUID.`,
      });
      continue;
    }
    const organizerId = headerCell(data, logIndexes, "Organizer ID") || null;
    if (organizerId !== null && !isValidID(organizerId)) {
      issues.push({
        kind: "malformed-row",
        tab: "logs",
        row,
        id,
        message: `Log "${id}" has organizer "${organizerId}", which is not a UUID.`,
      });
    }
    const rawAssessment = headerCell(data, logIndexes, "Assessment");
    const parsedAssessment = Number(rawAssessment);
    const assessment =
      rawAssessment !== "" &&
      Number.isInteger(parsedAssessment) &&
      parsedAssessment >= 1 &&
      parsedAssessment <= 5
        ? (parsedAssessment as Log["assessment"])
        : null;
    if (rawAssessment !== "" && assessment === null) {
      issues.push({
        kind: "malformed-row",
        tab: "logs",
        row,
        id,
        message: `Log "${id}" has assessment "${rawAssessment}", which is not 1 to 5.`,
      });
    }

    const valueEntries: Array<[string, string]> = [];
    for (const field of input.logFields) {
      if (LOG_RESERVED[field.header.trim()] === true) continue;
      const column = exactColumn(logIndexes, field.header);
      if (column !== undefined) valueEntries.push([field.header, cell(data, column)]);
    }

    if (!personIDs.has(personId)) {
      issues.push({
        kind: "missing-subject",
        tab: "logs",
        row,
        id,
        message: `Log "${id}" points at unknown person "${personId}".`,
      });
    }
    if (organizerId && isValidID(organizerId) && !personIDs.has(organizerId)) {
      issues.push({
        kind: "missing-subject",
        tab: "logs",
        row,
        id,
        message: `Log "${id}" points at unknown organizer "${organizerId}".`,
      });
    }

    logs.push({
      id,
      row,
      personId,
      organizerId,
      date: headerCell(data, logIndexes, "Date"),
      notes: headerCell(data, logIndexes, "Notes"),
      assessment,
      values: Object.fromEntries(valueEntries),
      deleted,
    });
  }

  return {
    settings,
    contactFields: input.contactFields,
    logFields: input.logFields,
    people,
    groups,
    graphs,
    nodes,
    edges,
    logs,
    issues,
    repairs: { contact: taggedContact.repairs, groups: taggedGroups.repairs },
  };
}
