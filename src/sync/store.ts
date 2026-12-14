import { DEFAULT_RELATIONSHIPS } from "../graph/appearance";
import { fieldGroupSubject } from "../model/fieldGroup";
import type { GoogleApi, SheetInfo } from "../google/api";
import { applyOptionToggle, type OptionToggle } from "../model/fields";
import type {
  ContactMapping,
  Edge,
  FieldType,
  Graph,
  GroupType,
  Log,
  Shape,
  Workspace,
} from "../model/types";
import { writeAnchored } from "./anchor";
import { loadWorkbook, setupWorkbook } from "./connect";
import { resolveDuplicate } from "./identity";
import {
  at,
  headerColumn,
  headersOf,
  loadedOf,
  messageOf,
  putCells,
  readTab,
  requireEditor,
  settingsSheets,
  subjectTag,
  tableRange,
  type Tab,
} from "./tabs";
import {
  deleteGraph,
  deleteGroup,
  deletePerson,
  markDeleted,
} from "./trash";
import {
  addField,
  addOption,
  appendNewRows,
  appendRecord,
  editRow,
  editRows,
  renameField,
  renameOption,
  removeOption,
  writeSubject,
  type FieldTab,
  type NewRow,
  type RowEdit,
  type Values,
  type WriteResult,
} from "./write";

export interface StoreState {
  status: "loading" | "needs-setup" | "ready" | "error";
  workspace?: Workspace;
  sheets?: SheetInfo[];
  canEdit: boolean;
  saving: "idle" | "saving" | "saved" | "failed";
  error?: string;
  me?: { displayName: string; email: string | null };
}

export type LogDraft = Pick<
  Log,
  "personId" | "organizerId" | "date" | "notes" | "assessment"
> & { values?: Values };
export type FieldChanges = Record<string, string | OptionToggle>;
export type LogChanges = Partial<Omit<LogDraft, "values">> & { values?: FieldChanges };
type GraphAppearance = Partial<
  Pick<Graph, "solid" | "dashed" | "dotted" | "colorBy" | "shapeBy">
>;
export type ImportRef = string | { created: string };
export type ImportStep =
  | {
      kind: "addField";
      where: FieldTab;
      header: string;
      type: FieldType;
      options?: string[];
    }
  | { kind: "addPerson"; values: Values }
  | { kind: "editPerson"; id: string; values: Values; expected?: Values }
  | { kind: "addLog"; log: LogDraft }
  | {
      kind: "addNode";
      key: string;
      graphId: string;
      subjectId: string;
      x: number;
      y: number;
    }
  | {
      kind: "addEdge";
      graphId: string;
      from: ImportRef;
      to: ImportRef;
      style?: Edge["style"];
      direction?: Edge["direction"];
    };
export interface SyncImportPlan {
  apply: readonly ImportStep[];
}

export interface ImportOutcome {
  status: "done" | "denied" | "failed" | "partial";
  applied: number;
  skipped: number;
  message?: string;
}

function required(value: string) {
  const text = value.trim();
  if (!text) throw new Error("A name is required.");
  return text;
}

function getEntity<T extends { id: string; deleted?: boolean }>(
  items: T[],
  id: string,
  label: string,
): T {
  const item = items.find((row) => row.id === id && !row.deleted);
  if (!item) throw new Error(`${label} is no longer available.`);
  return item;
}

function coordinate(value: number) {
  if (!Number.isFinite(value))
    throw new Error("Coordinates must be finite numbers.");
  return String(value);
}

function personRow(ws: Workspace, values: Values): NewRow {
  required(values[ws.settings.mapping.name] ?? "");
  return { id: crypto.randomUUID(), values };
}

const displayName = (ws: Workspace, id: string) =>
  fieldGroupSubject(ws, id)?.name ?? getEntity([...ws.people, ...ws.groups], id, "Subject").name;

/** Only rows with a WMT tag can be linked; viewers' untagged rows wait for an editor. */
function requireTagged(ws: Workspace, id: string) {
  const tab = ws.people.some((p) => p.id === id) ? "contact" : "groups";
  if (!subjectTag(ws, tab, id))
    throw new Error("This row has no WMT tag yet. Reload and try again.");
}

interface PlacedNode {
  id: string;
  graphId: string;
  subjectId: string;
}

function nodeRow(
  ws: Workspace,
  placed: PlacedNode[],
  graphId: string,
  subjectId: string,
  x: number,
  y: number,
): NewRow {
  const graph = getEntity(ws.graphs, graphId, "Graph");
  if (placed.some((n) => n.graphId === graphId && n.subjectId === subjectId))
    throw new Error("This subject is already on this graph.");
  // Field groups are a dropdown value, not a row, so there is no tag to check.
  if (!fieldGroupSubject(ws, subjectId)) requireTagged(ws, subjectId);
  const id = crypto.randomUUID();
  placed.push({ id, graphId, subjectId });
  return {
    id,
    values: {
      Graph: graph.title,
      Name: displayName(ws, subjectId),
      "Graph ID": graphId,
      "Person or Group ID": subjectId,
      X: coordinate(x),
      Y: coordinate(y),
    },
  };
}

function edgeRow(
  ws: Workspace,
  placed: PlacedNode[],
  graphId: string,
  from: string,
  to: string,
  style: Edge["style"] = "solid",
  direction: Edge["direction"] = "undirected",
): NewRow {
  const graph = getEntity(ws.graphs, graphId, "Graph");
  const a = placed.find((n) => n.id === from);
  const b = placed.find((n) => n.id === to);
  if (!a || !b) throw new Error("A node is no longer available.");
  if (a.graphId !== graphId || b.graphId !== graphId)
    throw new Error("Both nodes must belong to the selected graph.");
  return {
    id: crypto.randomUUID(),
    values: {
      Graph: graph.title,
      From: displayName(ws, a.subjectId),
      To: displayName(ws, b.subjectId),
      Style: style,
      Direction: direction,
      "Graph ID": graphId,
      "From node ID": from,
      "To node ID": to,
    },
  };
}

const livePlacements = (ws: Workspace): PlacedNode[] =>
  ws.nodes.filter((n) => !n.deleted);

function fieldCells(changes: FieldChanges, current: Values): Values {
  return Object.fromEntries(Object.entries(changes).map(([header, change]) => [
    header,
    typeof change === "string" ? change : applyOptionToggle(current[header] ?? "", change),
  ]));
}

function logCells(ws: Workspace, changes: LogChanges, current: Values = {}): Values {
  const values = fieldCells(changes.values ?? {}, current);
  for (const header of Object.keys(values)) {
    if (!ws.logFields.some((field) => field.header === header))
      throw new Error(`Unknown log field: ${header}.`);
  }
  if (changes.personId !== undefined) {
    const person = getEntity(ws.people, changes.personId, "Person");
    requireTagged(ws, person.id);
    values.Person = person.name;
    values["Person ID"] = person.id;
  }
  if (changes.organizerId !== undefined) {
    const organizer = changes.organizerId
      ? getEntity(ws.people, changes.organizerId, "Organizer")
      : undefined;
    if (organizer) requireTagged(ws, organizer.id);
    values.Organizer = organizer?.name ?? "";
    values["Organizer ID"] = organizer?.id ?? "";
  }
  if (changes.date !== undefined) values.Date = changes.date;
  if (changes.notes !== undefined) values.Notes = changes.notes;
  if (changes.assessment !== undefined) values.Assessment = changes.assessment?.toString() ?? "";
  return values;
}

async function appendOne(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: Tab,
  row: NewRow,
) {
  await appendNewRows(api, file, ws, { [tab]: [row] });
  return row.id;
}

function typeRow(grid: string[][], id: string): number {
  return (
    grid.findIndex(
      (line) => line[0]?.trim() === "groupType" && line[1]?.trim() === id,
    ) + 1
  );
}

/**
 * Writes only the settings cells the editor changed, through an anchor confirmed to sit on
 * that type's row. A teammate's rename of an untouched cell is therefore never overwritten.
 */
async function updateGroupType(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  id: string,
  changes: { name?: string; shape?: Shape },
) {
  const type = ws.settings.groupTypes.find((candidate) => candidate.id === id);
  if (!type) throw new Error("This group type no longer exists.");
  const name = changes.name?.trim();
  if (changes.name !== undefined && !name)
    throw new Error("A group type needs a name.");
  if (
    name !== undefined &&
    name !== type.name &&
    ws.settings.groupTypes.some(
      (candidate) => candidate.id !== id && candidate.name === name,
    )
  )
    throw new Error("This group type already exists.");
  const [sheet] = settingsSheets(await api.sheets(file));
  if (!sheet) throw new Error("Missing WMT Settings.");
  const [grid] = await api.read(file, [tableRange(sheet.title)]);
  const row = typeRow(grid, id);
  if (!row) throw new Error("This group type no longer exists.");
  const raw: Record<number, string> = {};
  const expected: Record<number, string> = {};
  if (name !== undefined && name !== type.name) {
    raw[2] = name;
    expected[2] = type.name;
  }
  if (changes.shape !== undefined && changes.shape !== type.shape) {
    raw[3] = changes.shape;
    expected[3] = type.shape;
  }
  if (!Object.keys(raw).length) return;
  const done = await writeAnchored(api, file, [
    {
      sheetId: sheet.sheetId,
      row,
      idCol: 1,
      id,
      raw,
      typed: {},
      // A teammate's newer value for a cell this edit writes wins: nothing is written.
      accept: (cells) =>
        Object.entries(expected).every(
          ([column, value]) => (cells[Number(column)] ?? "") === value,
        ),
    },
  ]);
  if (!done.length)
    throw new Error("The group type changed in Sheets. Reload and try again.");
}

/** Clears a type's settings row through the same anchored protocol. */
async function removeGroupType(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  id: string,
) {
  if (!ws.settings.groupTypes.some((type) => type.id === id))
    throw new Error("This group type no longer exists.");
  if (ws.groups.some((group) => group.typeId === id))
    throw new Error("This group type is still in use.");
  const [sheet] = settingsSheets(await api.sheets(file));
  if (!sheet) throw new Error("Missing WMT Settings.");
  const [grid] = await api.read(file, [tableRange(sheet.title)]);
  const row = typeRow(grid, id);
  if (!row) throw new Error("This group type no longer exists.");
  const done = await writeAnchored(api, file, [
    {
      sheetId: sheet.sheetId,
      row,
      idCol: 1,
      id,
      raw: { 0: "", 1: "", 2: "", 3: "" },
      typed: {},
    },
  ]);
  if (!done.length)
    throw new Error("The group type changed in Sheets. Reload and try again.");
}

async function createGroupType(
  api: GoogleApi,
  file: string,
  type: GroupType,
) {
  const [sheet] = settingsSheets(await api.sheets(file));
  if (!sheet) throw new Error("Missing WMT Settings.");
  const [grid] = await api.read(file, [tableRange(sheet.title)]);
  if (
    grid.some(
      (line) => line[0] === "groupType" && line[2] === type.name,
    )
  )
    throw new Error("This group type already exists.");
  await appendRecordSettings(api, file, sheet, type);
}

async function appendRecordSettings(
  api: GoogleApi,
  file: string,
  sheet: SheetInfo,
  type: GroupType,
) {
  await api.append(
    file,
    tableRange(sheet.title),
    [["groupType", type.id, type.name, type.shape]],
    "RAW",
  );
}

function saved(result: WriteResult) {
  if (result === "conflict")
    throw new Error("The sheet changed during the save. Reload and try again.");
}

/** The store object returned by `createStore`; UI code depends on this name, not on inference. */
export type WmtStore = ReturnType<typeof createStore>;

export function createStore(api: GoogleApi, file: string) {
  let state: StoreState = { status: "loading", saving: "idle", canEdit: false };
  const listeners = new Set<() => void>();
  let pending: Promise<unknown> = Promise.resolve();
  function publish(patch: Partial<StoreState>) {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  }
  function enqueue<T>(operation: () => Promise<T>) {
    const next = pending.then(operation);
    pending = next.catch(() => undefined);
    return next;
  }
  async function reread() {
    const result = await loadWorkbook(api, file, state.workspace?.settings);
    if (result.kind === "ready")
      publish({
        status: "ready",
        workspace: result.workspace,
        canEdit: result.canEdit,
        sheets: undefined,
      });
    else
      publish({
        status: "needs-setup",
        workspace: undefined,
        sheets: result.sheets,
        canEdit: (await api.file(file)).canEdit,
      });
    if (!state.me) {
      try {
        publish({ me: await api.me() });
      } catch {
        /* The profile is optional. */
      }
    }
  }
  const reload = () =>
    enqueue(async () => {
      try {
        await reread();
        if (state.saving !== "failed") publish({ error: undefined });
        return true;
      } catch (error) {
        publish({
          status: "error",
          workspace: undefined,
          canEdit: false,
          error: messageOf(error),
        });
        return false;
      }
    });

  function mutate<T>(
    work: (ws: Workspace) => Promise<T>,
    onboarding = false,
  ): Promise<T | undefined> {
    return enqueue(async () => {
      if (!state.canEdit || (!onboarding && !state.workspace)) return undefined;
      publish({ saving: "saving", error: undefined });
      try {
        await requireEditor(api, file);
        const result = await work(state.workspace!);
        if (result === "conflict") saved("conflict");
        await reread();
        publish({ saving: "saved" });
        return result;
      } catch (error) {
        try {
          await reread();
        } catch {
          publish({ status: "error", workspace: undefined, canEdit: false });
        }
        publish({ saving: "failed", error: messageOf(error) });
        return undefined;
      }
    });
  }

  const change = (tab: Tab, id: string, values: Values) =>
    mutate((ws) => editRow(api, file, ws, tab, id, values));
  const actions = {
    reload,
    setup: (contact: { sheetId: number; mapping: ContactMapping } | "create") =>
      mutate(() => setupWorkbook(api, file, contact), true),
    remapContact: (mapping: ContactMapping) =>
      mutate(async (ws) => {
        const { headers } = await readTab(api, file, ws, "contact");
        for (const header of Object.values(mapping))
          if (
            !header ||
            header === "WMT ID" ||
            headers.filter((h) => h === header).length !== 1
          )
            throw new Error(`Missing or ambiguous contact header: ${header}.`);
        const [settings] = settingsSheets(await api.sheets(file));
        const [grid] = await api.read(file, [tableRange(settings.title)]);
        const requests: object[] = [];
        let nextRow = grid.length + 1;
        for (const field of ["name", "email", "phone"] as const) {
          const key = `contact.${field}`;
          const row = grid.findIndex((line) => line[0] === key) + 1;
          if (row || mapping[field])
            requests.push(
              putCells(settings.sheetId, row || nextRow++, 0, [
                [key, mapping[field] ?? ""],
              ]),
            );
        }
        await api.batch(file, requests);
      }),
    addPerson: (values: Values) =>
      mutate((ws) =>
        appendOne(api, file, ws, "contact", personRow(ws, values)),
      ),
    editPerson: (id: string, changes: FieldChanges) =>
      mutate((ws) => {
        const person = getEntity(ws.people, id, "Person");
        return writeSubject(api, file, ws, id, fieldCells(changes, person.values));
      }),
    deletePerson: (id: string) =>
      mutate((ws) => deletePerson(api, file, ws, id)),
    addField: (
      where: FieldTab,
      header: string,
      type: FieldType,
      options: string[] = [],
    ) => mutate((ws) => addField(api, file, ws, where, header, type, options)),
    renameField: (where: FieldTab, from: string, to: string) =>
      mutate((ws) => renameField(api, file, ws, where, from, to)),
    addOption: (where: FieldTab, header: string, option: string) =>
      mutate((ws) => addOption(api, file, ws, where, header, option)),
    renameOption: (where: FieldTab, header: string, from: string, to: string) =>
      mutate((ws) => renameOption(api, file, ws, where, header, from, to)),
    removeOption: (where: FieldTab, header: string, option: string) =>
      mutate((ws) => removeOption(api, file, ws, where, header, option)),
    addGroup: (name: string, typeId: string) =>
      mutate((ws) => {
        getEntity(ws.settings.groupTypes, typeId, "Group type");
        return appendRecord(api, file, ws, "groups", {
          Name: required(name),
          Type: typeId,
        });
      }),
    renameGroup: (id: string, name: string) =>
      mutate((ws) => writeSubject(api, file, ws, id, { Name: required(name) })),
    setGroupType: (id: string, typeId: string) =>
      mutate((ws) => {
        getEntity(ws.settings.groupTypes, typeId, "Group type");
        return editRow(api, file, ws, "groups", id, { Type: typeId });
      }),
    deleteGroup: (id: string) => mutate((ws) => deleteGroup(api, file, ws, id)),
    /** Turns a select or multiselect People field on or off as a source of groups. */
    setGroupingField: (header: string, on: boolean) =>
      mutate(async () => {
        const [sheet] = settingsSheets(await api.sheets(file));
        if (!sheet) throw new Error("Missing WMT Settings.");
        await api.append(file, tableRange(sheet.title), [["groupingField", header, on ? "on" : "off"]], "RAW");
      }),
    addGroupType: (name: string, shape: Shape) =>
      mutate(() =>
        createGroupType(api, file, {
          id: crypto.randomUUID(),
          name: required(name),
          shape,
        }),
      ),
    editGroupType: (id: string, changes: { name?: string; shape?: Shape }) =>
      mutate((ws) => updateGroupType(api, file, ws, id, changes)),
    removeGroupType: (id: string) =>
      mutate((ws) => removeGroupType(api, file, ws, id)),
    createGraph: (title: string) =>
      mutate((ws) =>
        appendRecord(api, file, ws, "graphs", {
          Title: required(title),
          "Solid means": DEFAULT_RELATIONSHIPS.solid,
          "Dashed means": DEFAULT_RELATIONSHIPS.dashed,
          "Dotted means": DEFAULT_RELATIONSHIPS.dotted,
        }),
      ),
    renameGraph: (id: string, title: string) =>
      mutate(async (ws) => {
        const name = required(title);
        // Readable copies of the title are refreshed by the next editor load.
        saved(await editRow(api, file, ws, "graphs", id, { Title: name }));
      }),
    deleteGraph: (id: string) => mutate((ws) => deleteGraph(api, file, ws, id)),
    setGraphAppearance: (id: string, appearance: GraphAppearance) =>
      mutate((ws) => {
        const keys = {
          solid: "Solid means",
          dashed: "Dashed means",
          dotted: "Dotted means",
          colorBy: "Color by",
          shapeBy: "Shape by",
        };
        return editRow(
          api,
          file,
          ws,
          "graphs",
          id,
          Object.fromEntries(
            Object.entries(appearance).map(([key, value]) => [
              keys[key as keyof GraphAppearance],
              value ?? "",
            ]),
          ),
        );
      }),
    addNode: (graphId: string, subjectId: string, x: number, y: number) =>
      mutate((ws) =>
        appendOne(
          api,
          file,
          ws,
          "nodes",
          nodeRow(ws, livePlacements(ws), graphId, subjectId, x, y),
        ),
      ),
    moveNode: (id: string, x: number, y: number) =>
      mutate((ws) =>
        editRow(api, file, ws, "nodes", id, {
          X: coordinate(x),
          Y: coordinate(y),
        }),
      ),
    removeNode: (id: string) =>
      mutate(async (ws) => {
        saved(await markDeleted(api, file, ws, "nodes", [id]));
        return markDeleted(
          api,
          file,
          ws,
          "edges",
          ws.edges
            .filter(
              (e) => !e.deleted && (e.fromNodeId === id || e.toNodeId === id),
            )
            .map((e) => e.id),
        );
      }),
    addEdge: (
      graphId: string,
      from: string,
      to: string,
      style?: Edge["style"],
      direction?: Edge["direction"],
    ) =>
      mutate((ws) =>
        appendOne(
          api,
          file,
          ws,
          "edges",
          edgeRow(ws, livePlacements(ws), graphId, from, to, style, direction),
        ),
      ),
    setEdgeStyle: (id: string, style: Edge["style"]) =>
      change("edges", id, { Style: style }),
    setEdgeDirection: (id: string, direction: Edge["direction"]) =>
      change("edges", id, { Direction: direction }),
    setEdgeMidpoint: (id: string, dx: number | null, dy: number | null) =>
      mutate((ws) =>
        editRow(api, file, ws, "edges", id, {
          "Midpoint dx": dx === null ? "" : coordinate(dx),
          "Midpoint dy": dy === null ? "" : coordinate(dy),
        }),
      ),
    removeEdge: (id: string) =>
      mutate((ws) => markDeleted(api, file, ws, "edges", [id])),
    addLog: (log: LogDraft) =>
      mutate((ws) => appendRecord(api, file, ws, "logs", logCells(ws, log))),
    editLog: (id: string, changes: LogChanges) =>
      mutate((ws) => {
        const log = getEntity(ws.logs, id, "Log");
        const values = logCells(ws, changes, log.values);
        // The loaded cells are the baseline: a newer value written in Sheets for any
        // cell this edit touches makes the edit a conflict instead of an overwrite.
        const grid = loadedOf(ws).input.grids.logs;
        const headers = headersOf(grid);
        const expected = Object.fromEntries(
          Object.keys(values).map((header) => [
            header,
            at(grid, log.row, headerColumn(headers, header)),
          ]),
        );
        return editRow(api, file, ws, "logs", id, values, expected);
      }),
    deleteLog: (id: string) =>
      mutate((ws) => markDeleted(api, file, ws, "logs", [id])),
    resolveDuplicate: (tab: Tab, keepRow: number, id: string) =>
      mutate((ws) => resolveDuplicate(api, file, ws, tab, keepRow, id)),
    // One tagged-edit pass, one append per tab, and the usual single reload afterwards.
    applyImport: (plan: SyncImportPlan): Promise<ImportOutcome> =>
      enqueue(async () => {
        const total = plan ? plan.apply.length : 0;
        const failed = (
          status: "denied" | "failed" | "partial",
          applied: number,
          skipped: number,
          message: string,
        ): ImportOutcome => {
          publish({ saving: "failed", error: message });
          return { status, applied, skipped, message };
        };
        if (!plan) return failed("failed", 0, 0, "Nothing to import.");
        if (!state.canEdit || !state.workspace)
          return failed(
            "denied",
            0,
            total,
            "You do not have edit access to this spreadsheet.",
          );
        publish({ saving: "saving", error: undefined });
        try {
          await requireEditor(api, file);
        } catch (error) {
          return failed("denied", 0, total, messageOf(error));
        }
        let applied = 0;
        let skipped = 0;
        try {
          let current = state.workspace;
          const fieldSteps = plan.apply.filter(
            (step): step is Extract<ImportStep, { kind: "addField" }> =>
              step.kind === "addField",
          );
          for (const step of fieldSteps) {
            await addField(
              api,
              file,
              current,
              step.where,
              step.header,
              step.type,
              step.options ?? [],
            );
            applied++;
          }
          if (fieldSteps.length) {
            // Row writes need the freshly added headers and field metadata.
            const loaded = await loadWorkbook(api, file, current.settings);
            if (loaded.kind !== "ready")
              throw new Error("The workbook changed. Reload and try again.");
            current = loaded.workspace;
          }
          const placed = livePlacements(current);
          const created = new Map<string, string>();
          const resolve = (ref: ImportRef) => {
            const id =
              typeof ref === "string" ? ref : created.get(ref.created);
            if (!id)
              throw new Error(
                "The import references a node that was not created.",
              );
            return id;
          };
          const rows: Partial<Record<Tab, NewRow[]>> = {};
          const add = (tab: Tab, row: NewRow) => (rows[tab] ??= []).push(row);
          const edits: RowEdit[] = [];
          for (const step of plan.apply) {
            switch (step.kind) {
              case "addField":
                break;
              case "addPerson":
                add("contact", personRow(current, step.values));
                break;
              case "editPerson":
                getEntity(current.people, step.id, "Person");
                edits.push({
                  tab: "contact",
                  id: step.id,
                  values: step.values,
                  ...(step.expected ? { expected: step.expected } : {}),
                });
                break;
              case "addLog":
                add("logs", {
                  id: crypto.randomUUID(),
                  values: logCells(current, step.log),
                });
                break;
              case "addNode": {
                const row = nodeRow(
                  current,
                  placed,
                  step.graphId,
                  step.subjectId,
                  step.x,
                  step.y,
                );
                created.set(step.key, row.id);
                add("nodes", row);
                break;
              }
              case "addEdge":
                add(
                  "edges",
                  edgeRow(
                    current,
                    placed,
                    step.graphId,
                    resolve(step.from),
                    resolve(step.to),
                    step.style,
                    step.direction,
                  ),
                );
                break;
            }
          }
          const outcome = await editRows(api, file, current, edits);
          applied += outcome.saved.length;
          skipped += outcome.conflicts.length;
          await appendNewRows(api, file, current, rows);
          applied += Object.values(rows).reduce(
            (sum, list) => sum + (list?.length ?? 0),
            0,
          );
        } catch (error) {
          const message = messageOf(error);
          try {
            await reread();
          } catch {
            publish({ status: "error", workspace: undefined, canEdit: false });
          }
          return failed(
            applied ? "partial" : "failed",
            applied,
            Math.max(0, total - applied),
            message,
          );
        }
        const message = skipped
          ? `${skipped} ${
              skipped === 1 ? "row" : "rows"
            } changed in Sheets and ${skipped === 1 ? "was" : "were"} not updated.`
          : undefined;
        try {
          await reread();
        } catch {
          publish({ status: "error", workspace: undefined, canEdit: false });
          return failed(
            applied ? "partial" : "failed",
            applied,
            skipped,
            "The import finished, but the sheet could not be reloaded.",
          );
        }
        publish({
          saving: skipped ? "failed" : "saved",
          ...(message === undefined ? { error: undefined } : { error: message }),
        });
        return {
          status: skipped ? (applied ? "partial" : "failed") : "done",
          applied,
          skipped,
          ...(message === undefined ? {} : { message }),
        };
      }),
  };
  return {
    get: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    actions,
  };
}
