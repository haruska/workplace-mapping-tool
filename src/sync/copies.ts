import { fieldGroupSubject } from "../model/fieldGroup";
import type { GoogleApi } from "../google/api";
import type { Workspace } from "../model/types";
import { writeAnchored, type AnchoredEdit } from "./anchor";
import { headersOf, loadedOf, tabId } from "./tabs";

type CopyTab = "nodes" | "edges" | "logs";

/**
 * The readable name copies (Graph, Name, From, To, Person, Organizer) are derived from the ID
 * columns. Lists every loaded row whose copies disagree with the names they point at; rows
 * whose referent is unknown keep their text.
 */
function staleCopies(ws: Workspace): Array<AnchoredEdit & { tab: CopyTab }> {
  const { grids } = loadedOf(ws).input;
  const names = new Map(
    [...ws.people, ...ws.groups].map((subject) => [subject.id, subject.name]),
  );
  for (const node of ws.nodes) {
    const group = fieldGroupSubject(ws, node.subjectId);
    if (group) names.set(group.id, group.name);
  }
  const titles = new Map(ws.graphs.map((graph) => [graph.id, graph.title]));
  const subjects = new Map(ws.nodes.map((node) => [node.id, node.subjectId]));
  const wanted: Record<
    CopyTab,
    Array<{
      id: string;
      row: number;
      copies: Record<string, string | undefined>;
    }>
  > = {
    nodes: ws.nodes.map((node) => ({
      id: node.id,
      row: node.row,
      copies: {
        Graph: titles.get(node.graphId),
        Name: names.get(node.subjectId),
      },
    })),
    edges: ws.edges.map((edge) => ({
      id: edge.id,
      row: edge.row,
      copies: {
        Graph: titles.get(edge.graphId),
        From: names.get(subjects.get(edge.fromNodeId) ?? ""),
        To: names.get(subjects.get(edge.toNodeId) ?? ""),
      },
    })),
    logs: ws.logs.map((log) => ({
      id: log.id,
      row: log.row,
      copies: {
        Person: names.get(log.personId),
        Organizer: log.organizerId === null ? "" : names.get(log.organizerId),
      },
    })),
  };
  return (Object.keys(wanted) as CopyTab[]).flatMap((tab) => {
    const grid = grids[tab];
    const headers = headersOf(grid);
    const idCol = headers.indexOf("WMT ID");
    return wanted[tab].flatMap(({ id, row, copies }) => {
      const cells = grid[row - 1] ?? [];
      const raw: Record<number, string> = {};
      const loadedText: Record<number, string> = {};
      for (const [header, value] of Object.entries(copies)) {
        const col = headers.indexOf(header);
        if (value === undefined || col < 0 || (cells[col] ?? "") === value)
          continue;
        raw[col] = value;
        loadedText[col] = cells[col] ?? "";
      }
      if (!Object.keys(raw).length) return [];
      return [
        {
          tab,
          sheetId: tabId(ws.settings, tab),
          row,
          idCol,
          id,
          raw,
          typed: {},
          // Someone else's newer text in the cell wins until the next load.
          accept: (current: string[]) =>
            Object.entries(loadedText).every(
              ([col, text]) => (current[Number(col)] ?? "") === text,
            ),
        },
      ];
    });
  });
}

/** Refreshes stale readable copies in one anchored batch. Callers must be editors. */
export async function healCopies(
  api: GoogleApi,
  file: string,
  ws: Workspace,
): Promise<number> {
  const edits = staleCopies(ws);
  if (!edits.length) return 0;
  const done = await writeAnchored(api, file, edits);
  const { grids } = loadedOf(ws).input;
  for (const edit of done) {
    const cells = (grids[edit.tab][edit.row - 1] ??= []);
    for (const [col, value] of Object.entries(edit.raw))
      cells[Number(col)] = value;
  }
  return done.length;
}
