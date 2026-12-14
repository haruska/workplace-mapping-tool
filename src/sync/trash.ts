import type { GoogleApi } from "../google/api";
import type { Workspace } from "../model/types";
import { deleteTag, eraseAnchored, type AnchorTarget } from "./anchor";
import {
  headerColumn,
  matchingRow,
  readTabs,
  requireEditor,
  subjectTag,
  WMT_TABS,
  type TabRead,
  type WmtTab,
} from "./tabs";
import { applyEdits, editRows, type RowEdit, type WriteResult } from "./write";

const deletionDate = () => new Date().toISOString().slice(0, 10);

async function setDeleted(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: WmtTab,
  ids: string[],
  value: string,
): Promise<WriteResult> {
  await requireEditor(api, file);
  const { conflicts } = await editRows(
    api,
    file,
    ws,
    [...new Set(ids)].map((id) => ({ tab, id, values: { Deleted: value } })),
  );
  return conflicts.length ? "conflict" : "saved";
}

export const markDeleted = (
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: WmtTab,
  ids: string[],
) => setDeleted(api, file, ws, tab, ids, deletionDate());
export const restore = (
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: WmtTab,
  ids: string[],
) => setDeleted(api, file, ws, tab, ids, "");

type Reads = Partial<Record<WmtTab | "contact", TabRead>>;

function rowsOf(read: TabRead) {
  const col = (header: string) => headerColumn(read.headers, header);
  const idCol = col("WMT ID");
  const deletedCol = col("Deleted");
  return read.grid.slice(1).flatMap((cells) => {
    const id = cells[idCol]?.trim();
    return id
      ? [
          {
            id,
            cells,
            deleted: Boolean(cells[deletedCol]?.trim()),
            get: (header: string) => cells[col(header)] ?? "",
          },
        ]
      : [];
  });
}

/**
 * Marks the subject's nodes, those nodes' edges and (for a person) logs about them deleted, and
 * clears the person as organizer, from tabs read just now. Rows already done are skipped, so a
 * retry after a partial failure finishes the cascade.
 */
function cascadeEdits(
  reads: Reads,
  subjectId: string,
  person: boolean,
): RowEdit[] {
  const date = deletionDate();
  const edits: RowEdit[] = [];
  const nodeIds = new Set<string>();
  for (const node of rowsOf(reads.nodes!)) {
    const subject = node.get("Person or Group ID");
    if (subject.trim() !== subjectId) continue;
    nodeIds.add(node.id);
    if (!node.deleted)
      edits.push({
        tab: "nodes",
        id: node.id,
        values: { Deleted: date },
        expected: { "Person or Group ID": subject },
      });
  }
  for (const edge of rowsOf(reads.edges!)) {
    const ends = {
      "From node ID": edge.get("From node ID"),
      "To node ID": edge.get("To node ID"),
    };
    if (
      !edge.deleted &&
      Object.values(ends).some((id) => nodeIds.has(id.trim()))
    )
      edits.push({
        tab: "edges",
        id: edge.id,
        values: { Deleted: date },
        expected: ends,
      });
  }
  if (person) {
    for (const log of rowsOf(reads.logs!)) {
      const about = log.get("Person ID");
      const organizer = log.get("Organizer ID");
      const values: Record<string, string> = {};
      const expected: Record<string, string> = {};
      if (about.trim() === subjectId && !log.deleted) {
        values.Deleted = date;
        expected["Person ID"] = about;
      }
      if (organizer.trim() === subjectId) {
        values.Organizer = "";
        values["Organizer ID"] = "";
        expected["Organizer ID"] = organizer;
      }
      if (Object.keys(values).length)
        edits.push({ tab: "logs", id: log.id, values, expected });
    }
  }
  return edits;
}

/**
 * Deletes a person: first the cascade (idempotent), then the contact row's cells, cleared by
 * the person's tag after confirming the row still holds their WMT ID. The blank row stays.
 */
export async function deletePerson(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  id: string,
): Promise<WriteResult> {
  await requireEditor(api, file);
  if (!ws.people.some((p) => p.id === id)) return "conflict";
  const reads = await readTabs(api, file, ws, [
    "contact",
    "nodes",
    "edges",
    "logs",
  ]);
  const { conflicts } = await applyEdits(
    api,
    file,
    ws,
    reads,
    cascadeEdits(reads, id, true),
  );
  if (conflicts.length) return "conflict";
  const contact = reads.contact;
  const idCol = headerColumn(contact.headers, "WMT ID");
  const tag = subjectTag(ws, "contact", id);
  if (!tag) {
    const row = matchingRow(contact.grid, idCol, id);
    if (!row) return "conflict";
    const erased = await eraseAnchored(api, file, [
      { sheetId: contact.sheetId, row, idCol, id },
    ]);
    return erased.length ? "saved" : "conflict";
  }
  const cells = (await api.readByTag(file, [tag.metadataId])).get(
    tag.metadataId,
  );
  if (cells?.[idCol]?.trim() !== id) return "conflict";
  await api.clearByMetadataIds(file, [tag.metadataId]);
  await api.batch(file, [deleteTag(tag.metadataId)]);
  return "saved";
}

export async function deleteGroup(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  id: string,
): Promise<WriteResult> {
  await requireEditor(api, file);
  const reads = await readTabs(api, file, ws, ["groups", "nodes", "edges"]);
  const edits = [
    ...cascadeEdits(reads, id, false),
    { tab: "groups" as const, id, values: { Deleted: deletionDate() } },
  ];
  return (await applyEdits(api, file, ws, reads, edits)).conflicts.length
    ? "conflict"
    : "saved";
}

export async function deleteGraph(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  id: string,
): Promise<WriteResult> {
  await requireEditor(api, file);
  const reads = await readTabs(api, file, ws, ["graphs", "nodes", "edges"]);
  const date = deletionDate();
  const edits: RowEdit[] = [{ tab: "graphs", id, values: { Deleted: date } }];
  for (const tab of ["nodes", "edges"] as const) {
    for (const row of rowsOf(reads[tab])) {
      const graph = row.get("Graph ID");
      if (graph.trim() === id && !row.deleted)
        edits.push({
          tab,
          id: row.id,
          values: { Deleted: date },
          expected: { "Graph ID": graph },
        });
    }
  }
  return (await applyEdits(api, file, ws, reads, edits)).conflicts.length
    ? "conflict"
    : "saved";
}

/**
 * Erases every row marked Deleted when the workspace loaded: each row is anchored, read back
 * through the anchor, and cleared only while it still holds its WMT ID and a Deleted date.
 * Blank rows stay in place. Erased groups also lose their row tag.
 */
export async function emptyTrash(
  api: GoogleApi,
  file: string,
  ws: Workspace,
): Promise<{ erased: number; conflicts: number }> {
  await requireEditor(api, file);
  const tabs = WMT_TABS.filter((tab) => ws[tab].some((row) => row.deleted));
  const candidates = tabs.reduce(
    (sum, tab) => sum + ws[tab].filter((row) => row.deleted).length,
    0,
  );
  if (!candidates) return { erased: 0, conflicts: 0 };
  const reads = await readTabs(api, file, ws, tabs);
  const targets: Array<AnchorTarget & { tab: WmtTab }> = [];
  for (const tab of tabs) {
    const { grid, headers, sheetId } = reads[tab];
    const idCol = headerColumn(headers, "WMT ID");
    const deletedCol = headerColumn(headers, "Deleted");
    const marked = (cells: string[]) => Boolean(cells[deletedCol]?.trim());
    for (const { id } of ws[tab].filter((row) => row.deleted)) {
      const row = matchingRow(grid, idCol, id);
      if (row && marked(grid[row - 1]))
        targets.push({ tab, sheetId, row, idCol, id, accept: marked });
    }
  }
  const erased = await eraseAnchored(api, file, targets);
  const groupTags = erased.flatMap((target) => {
    const tag =
      target.tab === "groups" ? subjectTag(ws, "groups", target.id) : undefined;
    return tag ? [deleteTag(tag.metadataId)] : [];
  });
  if (groupTags.length) await api.batch(file, groupTags);
  return { erased: erased.length, conflicts: candidates - erased.length };
}
