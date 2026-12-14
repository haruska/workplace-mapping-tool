import {
  GoogleApiError,
  type GoogleApi,
  type TagIdWrite,
  type TagWrite,
} from "../google/api";
import { TAG_BUDGET_CHARS, TAG_KEY } from "../model/parse";
import type { Issue, RowTag, Workspace } from "../model/types";
import {
  ANCHOR_KEY,
  createTag,
  deleteTag,
  metadataId,
  tagColumns,
} from "./anchor";
import {
  at,
  blank,
  headerColumn,
  headersOf,
  loadedOf,
  putCells,
  readTab,
  requireEditor,
  settingsSheets,
  tableRange,
  tabId,
  type Tab,
} from "./tabs";

type TaggedTab = "contact" | "groups";
const WMT_ID_LENGTH = 36;
// Stay below Sheets' 30,000-character limit so anchors and other metadata still fit.
const TAG_BUDGET = Math.min(
  TAG_BUDGET_CHARS,
  700 * (TAG_KEY.length + WMT_ID_LENGTH),
);

export const sameExcept = (a: string[], b: string[], col: number) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++)
    if (i !== col && (a[i] ?? "") !== (b[i] ?? "")) return false;
  return true;
};

interface Assignment {
  row: number;
  id: string;
  original: string[];
  tag: boolean;
  write: boolean;
  move?: RowTag;
}

export interface RepairResult {
  applied: number;
  failed: Issue[];
  /** A write could not be confirmed, so the loaded snapshot no longer matches the sheet. */
  stale: boolean;
}

/**
 * Applies one tab's repairs from the loaded snapshot with a single confirming read, and
 * patches the snapshot with every confirmed change so the caller can re-parse locally.
 */
async function repairTab(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: TaggedTab,
): Promise<RepairResult> {
  const state = loadedOf(ws);
  const grid = state.input.grids[tab];
  let tags = state.input.tags[tab];
  const sheetId = tabId(ws.settings, tab);
  const headers = headersOf(grid);
  const failed: Issue[] = [];
  const issue = (row: number, message: string, id?: string) =>
    failed.push({
      kind: "untagged-row",
      tab,
      row,
      message,
      ...(id ? { id } : {}),
    });
  const result = (applied: number, stale = false): RepairResult => ({
    applied,
    failed,
    stale,
  });
  if (ws.issues.some((i) => i.tab === tab && i.kind === "unmapped-header"))
    return result(0);
  const idCol = headerColumn(headers, "WMT ID");
  const nameCol = headerColumn(
    headers,
    tab === "groups" ? "Name" : ws.settings.mapping.name,
  );
  const idFormulas =
    tab === "contact" ? (state.columns.contact[idCol]?.formulas ?? []) : [];
  const formula = (row: number) => idFormulas[row - 2] === true;
  const tagFor = (id: number) => tags.find((tag) => tag.metadataId === id)!;
  const setId = (row: number, id: string) => {
    const cells = (grid[row - 1] ??= []);
    while (cells.length < idCol) cells.push("");
    cells[idCol] = id;
  };

  const removed = new Set<number>();
  const removalClaims: Array<{
    extra: RowTag;
    kept?: RowTag;
    original: string[];
  }> = [];
  const rewrites: TagIdWrite[] = [];
  const assignments: Assignment[] = [];
  let stale = false;
  for (const repair of ws.repairs[tab]) {
    switch (repair.kind) {
      case "new-identity":
      case "tag-existing-id":
        if (formula(repair.row))
          issue(
            repair.row,
            "The WMT ID cell is a formula and cannot be repaired.",
          );
        else
          assignments.push({
            row: repair.row,
            id:
              repair.kind === "new-identity" ? crypto.randomUUID() : repair.id,
            original: grid[repair.row - 1] ?? [],
            tag: true,
            write: repair.kind === "new-identity",
          });
        break;
      case "rewrite-id-cell": {
        if (formula(repair.row)) {
          issue(
            repair.row,
            "The WMT ID cell is a formula and cannot be repaired.",
          );
          break;
        }
        // Written through the row's own tag, so it lands wherever the row is now.
        {
          const tag = tags.find(
            (candidate) =>
              candidate.row === repair.row && candidate.value === repair.id,
          );
          if (!tag) {
            issue(
              repair.row,
              "The row's tag moved; reload before repairing its ID.",
            );
            break;
          }
          rewrites.push({
            metadataId: tag.metadataId,
            columns: tagColumns({ [idCol]: repair.id }),
          });
          setId(repair.row, repair.id);
        }
        break;
      }
      case "remove-tag": {
        const extra = tags.find(
          (tag) => tag.metadataId === repair.metadataId,
        );
        if (extra)
          removalClaims.push({
            extra,
            kept: tags.find(
              (tag) =>
                tag.row === extra.row && tag.metadataId !== extra.metadataId,
            ),
            // Before any local repair edits the loaded grid.
            original: [...(grid[extra.row - 1] ?? [])],
          });
        break;
      }
      case "move-tag": {
        const old = tagFor(repair.metadataId);
        assignments.push({
          row: repair.toRow,
          id: old.value,
          original: grid[repair.toRow - 1] ?? [],
          tag: true,
          write: false,
          move: old,
        });
        break;
      }
    }
  }
  for (const i of ws.issues) {
    if (
      i.tab !== tab ||
      i.kind !== "tag-limit" ||
      formula(i.row) ||
      assignments.some((a) => a.row === i.row)
    )
      continue;
    // Named rows without any WMT ID still get one; rows that already have one keep it untagged.
    if (!at(grid, i.row, nameCol).trim() || at(grid, i.row, idCol).trim())
      continue;
    assignments.push({
      row: i.row,
      id: crypto.randomUUID(),
      original: grid[i.row - 1] ?? [],
      tag: false,
      write: true,
    });
  }

  if (removalClaims.length) {
    // A discarded claim may have moved with a sort, or the retained tag may have been
    // removed since load. Re-read both tags before deleting anything.
    const observed = await api.readByTag(
      file,
      removalClaims.flatMap(({ extra, kept }) =>
        kept ? [extra.metadataId, kept.metadataId] : [extra.metadataId],
      ),
    );
    for (const { extra, kept, original } of removalClaims) {
      const current = observed.get(extra.metadataId);
      const keptCells = kept ? observed.get(kept.metadataId) : undefined;
      const confirmed =
        current !== undefined &&
        sameExcept(original, current, idCol) &&
        (kept
          ? keptCells !== undefined &&
            sameExcept(keptCells, current, -1) &&
            // The ID cell may hold the edited value that a rewrite-id-cell repair
            // is about to restore, or the retained tag's value.
            [kept.value.trim(), (original[idCol] ?? "").trim()].includes(
              current[idCol]?.trim() ?? "",
            )
          : true);
      if (confirmed) removed.add(extra.metadataId);
      else stale = true;
    }
  }

  const cost = (value: string) => TAG_KEY.length + value.length;
  let used = tags.reduce(
    (sum, tag) => sum + (removed.has(tag.metadataId) ? 0 : cost(tag.value)),
    0,
  );
  for (const a of assignments) {
    if (a.move || !a.tag) continue;
    used += cost(a.id);
    if (used > TAG_BUDGET) a.tag = false;
  }
  // Temporary anchors share the same metadata budget. Compute what is actually left
  // before creating any, and drop the rows that cannot be anchored this load.
  const permanent = assignments.filter((a) => a.tag && !a.move);
  const anchorCost = ANCHOR_KEY.length + WMT_ID_LENGTH;
  let anchorBudget =
    TAG_BUDGET_CHARS -
    tags.reduce(
      (sum, tag) => sum + (removed.has(tag.metadataId) ? 0 : cost(tag.value)),
      0,
    ) -
    permanent.reduce((sum, a) => sum + cost(a.id), 0);
  const bounded = assignments.filter((a) => {
    if (a.move || a.tag) return true;
    anchorBudget -= anchorCost;
    if (anchorBudget < 0) {
      failed.push({
        kind: "tag-limit",
        tab,
        row: a.row,
        message:
          "The tab has no temporary-tag budget left; this row gets no new identity until metadata is freed.",
      });
      return false;
    }
    return true;
  });
  assignments.length = 0;
  assignments.push(...bounded);

  let applied = 0;
  if (rewrites.length) {
    await api.writeByMetadataIds(file, rewrites, "RAW");
    applied += rewrites.length;
  }
  interface Installed {
    a: Assignment;
    key: string;
    token: string;
    mid: number;
  }
  const install = async (): Promise<Installed[]> => {
    const requests: object[] = [...removed].map(deleteTag);
    const installs = assignments.map((a) => {
      const key = a.tag ? TAG_KEY : ANCHOR_KEY;
      const token = a.tag ? a.id : crypto.randomUUID();
      const index = requests.length;
      // One batch puts the tag and the ID cell on the same row, wherever that row is.
      requests.push(createTag(sheetId, a.row, token, key));
      if (a.write) requests.push(putCells(sheetId, a.row, idCol, [[a.id]]));
      return { a, key, token, index };
    });
    // One batch keeps the repair atomic; the metadata budget bounds its size.
    const replies = requests.length ? await api.batch(file, requests) : [];
    return installs.map((entry) => ({
      ...entry,
      mid: metadataId(replies[entry.index]),
    }));
  };
  let installed: Installed[];
  try {
    installed = await install();
  } catch (error) {
    if (
      !(error instanceof GoogleApiError) ||
      !/metadata/i.test(error.message) ||
      !assignments.some((a) => a.tag)
    )
      throw error;
    for (const a of assignments) if (!a.move) a.tag = false;
    installed = await install();
  }
  applied += removed.size;
  tags = tags.filter((tag) => !removed.has(tag.metadataId));
  if (!installed.length) {
    state.input.tags[tab] = tags;
    return result(applied);
  }

  const moved = installed.flatMap(({ a }) =>
    a.move ? [a.move.metadataId] : [],
  );
  const observed = await api.readByTag(file, [
    ...installed.map(({ mid }) => mid),
    ...moved,
  ]);
  const cleanup: object[] = [];
  const restores = new Map<string, TagWrite[]>();
  for (const { a, key, token, mid } of installed) {
    const cells = observed.get(mid);
    const confirmed =
      cells !== undefined &&
      cells[idCol]?.trim() === a.id &&
      sameExcept(a.original, cells, idCol) &&
      (!a.move || blank(observed.get(a.move.metadataId)));
    if (confirmed) {
      if (a.move) {
        cleanup.push(deleteTag(a.move.metadataId));
        tags = tags.filter((tag) => tag !== a.move);
      }
      if (a.tag) tags.push({ metadataId: mid, value: a.id, row: a.row });
      else {
        cleanup.push(deleteTag(mid));
        failed.push({
          kind: "tag-limit",
          tab,
          row: a.row,
          id: a.id,
          message: "Row tag limit reached; this row has a WMT ID only.",
        });
      }
      if (a.write) setId(a.row, a.id);
      applied++;
      continue;
    }
    stale = true;
    if (a.write && cells?.[idCol]?.trim() === a.id) {
      // A sort moved the ID onto another row. Put back that row's previous ID when the
      // loaded snapshot identifies it unambiguously; its own tag repairs it otherwise.
      const matches = grid
        .slice(1)
        .filter((before) => sameExcept(before, cells, idCol));
      if (matches.length === 1) {
        const list = restores.get(key) ?? [];
        list.push({
          value: token,
          columns: tagColumns({ [idCol]: matches[0][idCol] ?? "" }),
        });
        restores.set(key, list);
      }
    }
    cleanup.push(deleteTag(mid));
    issue(
      a.row,
      "Row identity could not be confirmed after writing; reload and retry.",
    );
  }
  for (const [key, entries] of restores)
    await api.writeByTags(file, key, entries, "RAW");
  if (cleanup.length) await api.batch(file, cleanup);
  state.input.tags[tab] = tags;
  return result(applied, stale);
}

export async function applyRepairs(
  api: GoogleApi,
  file: string,
  ws: Workspace,
): Promise<{ applied: number; failed: Issue[] }> {
  const { applied, failed } = await repairWorkspace(api, file, ws);
  return { applied, failed };
}

/** Records ID-only rows so later loads do not attempt their tag again. */
async function recordTagFallbacks(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  ids: Set<string>,
) {
  const known = new Set(ws.settings.tagFallbacks ?? []);
  const fresh = [...ids].filter((id) => !known.has(id));
  if (!fresh.length) return;
  const [settings] = settingsSheets(await api.sheets(file));
  if (!settings) return;
  await api.append(
    file,
    tableRange(settings.title),
    fresh.map((id) => ["tagFallback", id]),
    "RAW",
  );
}

/** Applies the loaded repairs and reports whether the loaded snapshot went stale. */
export async function repairWorkspace(
  api: GoogleApi,
  file: string,
  ws: Workspace,
): Promise<RepairResult> {
  const result: RepairResult = { applied: 0, failed: [], stale: false };
  if (!(await api.file(file)).canEdit) return result;
  for (const tab of ["contact", "groups"] as const) {
    if (
      !ws.repairs[tab].length &&
      !ws.issues.some((i) => i.tab === tab && i.kind === "tag-limit")
    )
      continue;
    const next = await repairTab(api, file, ws, tab);
    result.applied += next.applied;
    result.failed.push(...next.failed);
    result.stale ||= next.stale;
    const fallbacks = new Set(
      [...ws.issues, ...next.failed].flatMap((issue) =>
        issue.tab === tab && issue.kind === "tag-limit" && issue.id
          ? [issue.id]
          : [],
      ),
    );
    if (fallbacks.size) await recordTagFallbacks(api, file, ws, fallbacks);
  }
  return result;
}

export async function resolveDuplicate(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: Tab,
  keepRow: number,
  id: string,
): Promise<void> {
  await requireEditor(api, file);
  const { sheetId, grid, headers } = await readTab(api, file, ws, tab);
  const col = headerColumn(headers, "WMT ID");
  const tagged = tab === "contact" || tab === "groups";
  const tags = tagged ? await api.tags(file, sheetId, TAG_KEY) : [];
  const claims = new Set<number>();
  tags
    .filter((tag) => tag.value.trim() === id)
    .forEach((tag) => claims.add(tag.row));
  grid.forEach((cells, i) => {
    if (i && cells[col]?.trim() === id) claims.add(i + 1);
  });
  const shown = ws.issues
    .filter((i) => i.tab === tab && i.kind === "duplicate-id" && i.id === id)
    .map((i) => i.row);
  if (
    !claims.has(keepRow) ||
    !shown.includes(keepRow) ||
    (claims.size < 2 && tags.filter((t) => t.value === id).length < 2) ||
    [...claims].some((row) => !shown.includes(row))
  )
    throw new Error("The duplicates changed; reload before choosing a row.");
  const snapshots = loadedOf(ws).input.grids[tab];
  if (
    !snapshots ||
    [...claims].some(
      (row) => !sameExcept(grid[row - 1] ?? [], snapshots[row - 1] ?? [], -1),
    )
  )
    throw new Error("The duplicate rows moved or changed; reload and retry.");
  const formulas = (await api.columns(file, sheetId, col + 1))[col]?.formulas;
  const key = "wmt-resolve";
  const candidates = [...claims].map((row) => {
    const value = row === keepRow ? id : crypto.randomUUID();
    const own = tags.filter((tag) => tag.row === row);
    if (own.some((tag) => tag.value !== id))
      throw new Error("A duplicate row has more than one identity.");
    if (at(grid, row, col) !== value && formulas?.[row - 2])
      throw new Error("The WMT ID cell is a formula.");
    return { row, value, own, token: crypto.randomUUID() };
  });
  // Install temporary anchors before changing any IDs. If a sort raced with
  // installation, compare both the row image and any original tag location.
  const replies = await api.batch(
    file,
    candidates.map((c) => createTag(sheetId, c.row, c.token, key)),
  );
  const anchors = replies.map(metadataId);
  const retained = new Set<number>();
  try {
    const [observed, current, pinned] = await Promise.all([
      api.readByTag(file, anchors),
      tagged ? api.tags(file, sheetId, TAG_KEY) : [],
      api.tags(file, sheetId, key),
    ]);
    if (
      candidates.some((c, i) => {
        const mid = anchors[i];
        const row = pinned.find((t) => t.metadataId === mid)?.row;
        const old = current.filter((t) => t.row === row);
        return (
          !row ||
          old.length !== c.own.length ||
          old.some(
            (t) =>
              !c.own.some((original) => original.metadataId === t.metadataId),
          ) ||
          !sameExcept(grid[c.row - 1] ?? [], observed.get(mid) ?? [], -1)
        );
      })
    )
      throw new Error(
        "The duplicate rows changed during resolution. Reload and retry.",
      );
    for (const [i, candidate] of candidates.entries()) {
      const { row, value, token } = candidate;
      if (at(grid, row, col) !== value)
        await api.writeByTag(
          file,
          key,
          token,
          tagColumns({ [col]: value }),
          "RAW",
        );
      if (
        (await api.readByTag(file, [anchors[i]]))
          .get(anchors[i])
          ?.[col]?.trim() !== value
      )
        throw new Error("The duplicate ID could not be confirmed.");
    }
    if (tagged) {
      const requests: object[] = [];
      for (const [i, { value, own }] of candidates.entries()) {
        const [first, ...extra] = own;
        requests.push(...extra.map((tag) => deleteTag(tag.metadataId)));
        const target = first?.metadataId ?? anchors[i];
        requests.push({
          updateDeveloperMetadata: {
            dataFilters: [{ developerMetadataLookup: { metadataId: target } }],
            fields: "metadataKey,metadataValue",
            developerMetadata: { metadataKey: TAG_KEY, metadataValue: value },
          },
        });
      }
      await api.batch(file, requests);
      candidates.forEach(({ own }, i) => {
        if (!own.length) retained.add(anchors[i]);
      });
    }
  } finally {
    const remaining = anchors.filter((mid) => !retained.has(mid));
    if (remaining.length) await api.batch(file, remaining.map(deleteTag));
  }
}
