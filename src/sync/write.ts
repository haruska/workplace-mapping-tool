import type { ColumnInfo, GoogleApi, InputOption } from "../google/api";
import { TAB_HEADERS } from "../model/parse";
import type { FieldType, Workspace } from "../model/types";
import { tagColumns, writeAnchored, type AnchoredEdit } from "./anchor";
import {
  at,
  columnDimension,
  headerColumn,
  headersOf,
  loadedOf,
  matchingRow,
  putCells,
  rangeOf,
  readTab,
  readTabs,
  requireEditor,
  settingsSheets,
  subjectTag,
  tableRange,
  type Tab,
  type TabRead,
} from "./tabs";

export type WriteResult = "saved" | "conflict";
export type Values = Record<string, string>;
export type FieldTab = "contact" | "logs";

export async function appendRows(
  api: GoogleApi,
  file: string,
  range: string,
  rows: string[][],
  input: InputOption,
) {
  await requireEditor(api, file);
  if (rows.length) await api.append(file, range, rows, input);
}

/** Contact cells and custom log fields are written as if typed; every other WMT cell is RAW. */
function typed(tab: Tab, header: string) {
  return (
    tab === "contact" || (tab === "logs" && !TAB_HEADERS.logs.includes(header))
  );
}

/** Formula flags for the contact/log rows being edited, read immediately before writing. */
async function formulasAtWrite(
  api: GoogleApi,
  file: string,
  reads: Array<[Tab, TabRead]>,
): Promise<(tab: Tab, row: number | undefined, col: number) => boolean> {
  const relevant = reads.filter(
    ([tab]) => tab === "contact" || tab === "logs",
  );
  const fresh = new Map<Tab, ColumnInfo[]>();
  if (relevant.length) {
    const infos = await api.grid(
      file,
      relevant.map(([, read]) => `${read.range}!A2:ZZZ`),
    );
    relevant.forEach(([tab], i) => fresh.set(tab, infos[i]));
  }
  return (tab, row, col) =>
    row !== undefined && fresh.get(tab)?.[col]?.formulas[row - 2] === true;
}

export interface RowEdit {
  tab: Tab;
  id: string;
  values: Values;
  /** Cells that must still hold these values; otherwise the edit is a conflict. */
  expected?: Values;
}

export interface EditOutcome {
  saved: RowEdit[];
  conflicts: RowEdit[];
}

const holds = (cells: string[], expected: Record<number, string>) =>
  Object.entries(expected).every(
    ([col, value]) => (cells[Number(col)] ?? "") === value,
  );

/**
 * Applies edits against tabs read just before. People and groups are written by their row
 * tag; every other row is written through an anchor confirmed to hold its WMT ID.
 */
export async function applyEdits(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  reads: Partial<Record<Tab, TabRead>>,
  edits: RowEdit[],
): Promise<EditOutcome> {
  const outcome: EditOutcome = { saved: [], conflicts: [] };
  const tagged: Array<{
    edit: RowEdit;
    mid: number;
    cols: Record<number, string>;
    expected: Record<number, string>;
  }> = [];
  const anchored: Array<AnchoredEdit & { edit: RowEdit }> = [];
  const isFormula = await formulasAtWrite(
    api,
    file,
    Object.entries(reads) as Array<[Tab, TabRead]>,
  );
  for (const edit of edits) {
    const read = reads[edit.tab];
    if (!read) throw new Error(`The ${edit.tab} tab was not read.`);
    const columnOf = (header: string) => headerColumn(read.headers, header);
    const byColumn = (values: Values) =>
      Object.fromEntries(
        Object.entries(values).map(([header, value]) => [
          columnOf(header),
          value,
        ]),
      );
    const cols = byColumn(edit.values);
    const expected = byColumn(edit.expected ?? {});
    const idCol = columnOf("WMT ID");
    const row = matchingRow(read.grid, idCol, edit.id);
    for (const col of Object.keys(cols).map(Number)) {
      if (col === idCol) throw new Error("WMT IDs cannot be edited.");
      if (isFormula(edit.tab, row, col))
        throw new Error("Formula cells are read-only.");
    }
    const tag =
      edit.tab === "contact" || edit.tab === "groups"
        ? subjectTag(ws, edit.tab, edit.id)
        : undefined;
    if (tag) {
      tagged.push({ edit, mid: tag.metadataId, cols, expected });
      continue;
    }
    if (!row || !holds(read.grid[row - 1], expected)) {
      outcome.conflicts.push(edit);
      continue;
    }
    const raw: Record<number, string> = {};
    const typedCells: Record<number, string> = {};
    for (const [col, value] of Object.entries(cols))
      (typed(edit.tab, read.headers[Number(col)]) ? typedCells : raw)[
        Number(col)
      ] = value;
    anchored.push({
      edit,
      sheetId: read.sheetId,
      row,
      idCol,
      id: edit.id,
      raw,
      typed: typedCells,
      accept: (cells) => holds(cells, expected),
    });
  }
  if (tagged.length) {
    const rows = await api.readByTag(
      file,
      tagged.map(({ mid }) => mid),
    );
    const ready = tagged.filter(({ mid, expected }) => {
      const cells = rows.get(mid);
      return cells?.some(Boolean) && holds(cells, expected);
    });
    for (const entry of tagged)
      (ready.includes(entry) ? outcome.saved : outcome.conflicts).push(
        entry.edit,
      );
    for (const input of ["RAW", "USER_ENTERED"] as const) {
      const entries = ready
        .filter(
          ({ edit }) => (edit.tab === "contact") === (input === "USER_ENTERED"),
        )
        .map(({ mid, cols }) => ({
          metadataId: mid,
          columns: tagColumns(cols),
        }));
      if (entries.length) await api.writeByMetadataIds(file, entries, input);
    }
  }
  if (anchored.length) {
    const done = new Set(await writeAnchored(api, file, anchored));
    for (const entry of anchored)
      (done.has(entry) ? outcome.saved : outcome.conflicts).push(entry.edit);
  }
  return outcome;
}

export async function editRows(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  edits: RowEdit[],
) {
  if (!edits.length) return { saved: [], conflicts: [] };
  return applyEdits(
    api,
    file,
    ws,
    await readTabs(
      api,
      file,
      ws,
      edits.map(({ tab }) => tab),
    ),
    edits,
  );
}

export async function editRow(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: Tab,
  id: string,
  values: Values,
  expected?: Values,
): Promise<WriteResult> {
  const { conflicts } = await editRows(api, file, ws, [
    { tab, id, values, ...(expected ? { expected } : {}) },
  ]);
  return conflicts.length ? "conflict" : "saved";
}

function sheetTitle(range: string) {
  const title = range
    .slice(0, range.includes("!") ? range.lastIndexOf("!") : undefined)
    .trim();
  return title.startsWith("'") && title.endsWith("'")
    ? title.slice(1, -1).replace(/''/g, "'")
    : title;
}

/** Writes one row located by its WMT ID through a confirmed anchor. */
export async function updateById(
  api: GoogleApi,
  file: string,
  range: string,
  idColumn: number,
  id: string,
  values: Record<number, string>,
  edit: { input?: InputOption; expected?: Record<number, string> } = {},
): Promise<WriteResult> {
  await requireEditor(api, file);
  if (idColumn in values) throw new Error("WMT IDs cannot be edited.");
  if (!Object.keys(values).length) return "saved";
  const sheetId = (await api.sheets(file)).find(
    (sheet) => sheet.title === sheetTitle(range),
  )?.sheetId;
  if (sheetId === undefined)
    throw new Error("Could not locate the edited sheet.");
  const [grid] = await api.read(file, [range]);
  const expected = edit.expected ?? {};
  const row = matchingRow(grid, idColumn, id);
  if (!row || !holds(grid[row - 1], expected)) return "conflict";
  const asTyped = edit.input === "USER_ENTERED";
  const done = await writeAnchored(api, file, [
    {
      sheetId,
      row,
      idCol: idColumn,
      id,
      raw: asTyped ? {} : values,
      typed: asTyped ? values : {},
      accept: (cells) => holds(cells, expected),
    },
  ]);
  return done.length ? "saved" : "conflict";
}

export async function writeSubject(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  id: string,
  values: Values,
): Promise<void> {
  await requireEditor(api, file);
  const person = ws.people.find((p) => p.id === id);
  const group = ws.groups.find((g) => g.id === id && !g.deleted);
  const subject = person ?? group;
  if (!subject || (person && group))
    throw new Error("Expected one editable person or group.");
  if ("WMT ID" in values || (group && "Deleted" in values))
    throw new Error("Cannot edit an identity column.");
  const newName = values[person ? ws.settings.mapping.name : "Name"];
  if (newName !== undefined && !newName.trim())
    throw new Error("A name is required.");
  const tab = person ? "contact" : "groups";
  // The loaded values are the baseline: a newer edit made in Sheets is never overwritten.
  const baseline = loadedOf(ws).input.grids[tab];
  const headers = headersOf(baseline);
  const expected = Object.fromEntries(
    Object.keys(values).map((header) => [
      header,
      at(baseline, subject.row, headerColumn(headers, header)),
    ]),
  );
  if ((await editRow(api, file, ws, tab, id, values, expected)) === "conflict")
    throw new Error("The subject changed. Reload and retry.");
}

const fieldRange = (sheetId: number, col: number) => ({
  sheetId,
  startRowIndex: 1,
  startColumnIndex: col,
  endColumnIndex: col + 1,
});
const validation = (sheetId: number, col: number, options: string[]) => ({
  setDataValidation: {
    range: fieldRange(sheetId, col),
    ...(options.length
      ? {
          rule: {
            condition: {
              type: "ONE_OF_LIST",
              values: options.map((userEnteredValue) => ({ userEnteredValue })),
            },
            strict: true,
            showCustomUi: true,
          },
        }
      : {}),
  },
});

export async function addField(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  where: FieldTab,
  header: string,
  type: FieldType,
  options: string[] = [],
) {
  await requireEditor(api, file);
  const { sheetId, headers } = await readTab(api, file, ws, where);
  header = header.trim();
  if (!header || headers.includes(header) || header === "WMT ID")
    throw new Error("Choose a unique, nonempty field name.");
  const col = headerColumn(headers, "WMT ID");
  options = [...new Set(options.map((o) => o.trim()).filter(Boolean))];
  const requests: object[] = [
    {
      insertDimension: {
        range: columnDimension(sheetId, col),
        inheritFromBefore: false,
      },
    },
    putCells(sheetId, 1, col, [[header]]),
    validation(sheetId, col, type === "select" ? options : []),
    {
      repeatCell: {
        range: fieldRange(sheetId, col),
        fields: "userEnteredFormat.numberFormat",
        cell: {
          userEnteredFormat:
            type === "date"
              ? { numberFormat: { type: "DATE" } }
              : type === "numeric"
                ? { numberFormat: { type: "NUMBER" } }
                : {},
        },
      },
    },
    {
      updateDimensionProperties: {
        range: columnDimension(sheetId, col),
        properties: { hiddenByUser: false },
        fields: "hiddenByUser",
      },
    },
  ];
  if (type === "select" && options.length === 0)
    throw new Error("A dropdown needs at least one option.");
  if (type === "multiselect") {
    const [settings] = settingsSheets(await api.sheets(file));
    if (!settings) throw new Error("Missing WMT Settings.");
    const [grid] = await api.read(file, [tableRange(settings.title)]);
    let nextRow = grid.length + 1;
    const recorded = (key: string, option?: string) =>
      grid.some(
        (line) =>
          line[0] === key &&
          line[1] === header &&
          (option === undefined || line[2] === option),
      );
    if (!recorded("multiselectColumn"))
      requests.push(
        putCells(settings.sheetId, nextRow++, 0, [
          ["multiselectColumn", header],
        ]),
      );
    for (const option of options)
      if (!recorded("multiselectOption", option))
        requests.push(
          putCells(settings.sheetId, nextRow++, 0, [
            ["multiselectOption", header, option],
          ]),
        );
  }
  await api.batch(file, requests);
}

async function changeOption(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  where: FieldTab,
  header: string,
  from: string | undefined,
  to: string | undefined,
): Promise<WriteResult> {
  await requireEditor(api, file);
  if (where === "logs" && TAB_HEADERS.logs.includes(header))
    throw new Error("Choose a custom field.");
  const read = await readTab(api, file, ws, where);
  const { sheetId, grid, headers } = read;
  const col = headerColumn(headers, header);
  const info = (await api.grid(file, [`${read.range}!A2:ZZZ`]))[0][col];
  const condition = info?.validation?.condition;
  const isMultiselect = ws.settings.multiselectColumns.includes(header);
  const persisted = isMultiselect
    ? ws.settings.multiselectOptions?.[header]
    : undefined;
  const hasDropdown =
    condition?.type === "ONE_OF_LIST" || condition?.type === "ONE_OF_RANGE";
  if (!isMultiselect && !hasDropdown)
    throw new Error("This field does not have a Sheets dropdown.");
  if (hasDropdown && condition?.type === "ONE_OF_RANGE" && persisted === undefined)
    throw new Error("This dropdown uses a range. Edit its options in Sheets.");
  // Options live in WMT settings for a dropdown-less multiselect (Sheets cannot
  // build a multi-selection dropdown), and in the dropdown otherwise.
  const settingsOptions = persisted !== undefined || !hasDropdown;
  const options = settingsOptions
    ? [...(persisted ?? [])]
    : (condition?.values ?? []).map((v) => v.userEnteredValue ?? "");
  if (to !== undefined && !to.trim())
    throw new Error("Choose a nonempty option.");
  if (from !== undefined && !options.includes(from))
    throw new Error("Choose an existing option.");
  if (from === undefined && to !== undefined && options.includes(to))
    throw new Error("This option already exists.");
  if (from !== undefined && from === to) return "saved";
  // Multiselect cells hold comma-separated options; a cell uses an option when any part equals it.
  const multiple =
    ws.settings.multiselectColumns.includes(header) ||
    info.validation?.multipleSelections === true;
  const parts = (value: string) =>
    multiple ? value.split(",").map((part) => part.trim()) : [value];
  const used = grid
    .slice(1)
    .flatMap((cells, i) =>
      from !== undefined && parts(cells[col] ?? "").includes(from)
        ? [i + 2]
        : [],
    );
  if (from !== undefined && to === undefined && used.length)
    throw new Error("This option is still used in the sheet.");
  if (used.some((row) => info.formulas[row - 2]))
    throw new Error("A formula uses this option and cannot be edited.");
  // While cells move to the new spelling, a strict dropdown must accept both. A rename that
  // stops on a conflict keeps both, and repeating it resumes the migration.
  if (!settingsOptions && to !== undefined && !options.includes(to))
    await api.batch(file, [validation(sheetId, col, [...options, to])]);
  if (from !== undefined && to !== undefined && used.length) {
    const idCol = headerColumn(headers, "WMT ID");
    const edits = used.map((row) => {
      const id = at(grid, row, idCol).trim();
      if (!id)
        throw new Error("Resolve row identities before renaming this option.");
      const previous = at(grid, row, col);
      const next = [
        ...new Set(parts(previous).map((part) => (part === from ? to : part))),
      ];
      return {
        tab: where,
        id,
        values: { [header]: next.join(", ") },
        expected: { [header]: previous },
      };
    });
    const { conflicts } = await applyEdits(
      api,
      file,
      ws,
      { [where]: read },
      edits,
    );
    if (conflicts.length) return "conflict";
  }
  const next =
    from === undefined
      ? [...options, to!]
      : [
          ...new Set(
            options.flatMap((option) =>
              option === from ? (to === undefined ? [] : [to]) : [option],
            ),
          ),
        ];
  if (settingsOptions)
    await writeMultiselectOptions(api, file, header, next);
  else await api.batch(file, [validation(sheetId, col, next)]);
  return "saved";
}

/** Rewrites the settings rows that hold a dropdown-less multiselect column's options. */
async function writeMultiselectOptions(
  api: GoogleApi,
  file: string,
  header: string,
  options: string[],
) {
  const [settings] = settingsSheets(await api.sheets(file));
  if (!settings) throw new Error("Missing WMT Settings.");
  const [grid] = await api.read(file, [tableRange(settings.title)]);
  const rows = grid.flatMap((line, index) =>
    line[0] === "multiselectOption" && line[1] === header ? [index + 1] : [],
  );
  let nextRow = grid.length + 1;
  const requests: object[] = [];
  for (let i = 0; i < Math.max(rows.length, options.length); i++) {
    const row = rows[i] ?? nextRow++;
    requests.push(
      putCells(
        settings.sheetId,
        row,
        0,
        [i < options.length ? ["multiselectOption", header, options[i]] : ["", "", ""]],
      ),
    );
  }
  if (requests.length) await api.batch(file, requests);
}

export const renameOption = (
  api: GoogleApi,
  file: string,
  ws: Workspace,
  where: FieldTab,
  header: string,
  from: string,
  to: string,
) => changeOption(api, file, ws, where, header, from, to.trim());
export const addOption = (
  api: GoogleApi,
  file: string,
  ws: Workspace,
  where: FieldTab,
  header: string,
  to: string,
) => changeOption(api, file, ws, where, header, undefined, to.trim());
export const removeOption = (
  api: GoogleApi,
  file: string,
  ws: Workspace,
  where: FieldTab,
  header: string,
  from: string,
) => changeOption(api, file, ws, where, header, from, undefined);

export async function renameField(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  where: FieldTab,
  from: string,
  to: string,
) {
  await requireEditor(api, file);
  to = to.trim();
  const { sheetId, headers } = await readTab(api, file, ws, where);
  if (
    !to ||
    headers.includes(to) ||
    from === "WMT ID" ||
    (where === "logs" && TAB_HEADERS.logs.includes(from))
  )
    throw new Error("Choose a custom field and a unique, nonempty name.");
  const col = headerColumn(headers, from);
  const [settings] = settingsSheets(await api.sheets(file));
  if (!settings) throw new Error("Missing WMT Settings.");
  const [grid] = await api.read(file, [tableRange(settings.title)]);
  const requests = [putCells(sheetId, 1, col, [[to]])];
  grid.forEach(([key, name], i) => {
    if (
      name === from &&
      (key === "multiselectColumn" ||
        key === "multiselectOption" ||
        (where === "contact" && key.startsWith("contact.")))
    )
      requests.push(putCells(settings.sheetId, i + 1, 1, [[to]]));
  });
  await api.batch(file, requests);
}

export interface NewRow {
  id: string;
  values: Values;
}

const literal = (value: string) => (value === "" ? "" : `'${value}`);

/**
 * Appends new rows with one header read and one append per tab. Contact and log rows go in
 * as typed input, with RAW cells quoted so Sheets stores them as literal text.
 */
export async function appendNewRows(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  rows: Partial<Record<Tab, NewRow[]>>,
) {
  await requireEditor(api, file);
  const tabs = (Object.keys(rows) as Tab[]).filter((tab) => rows[tab]?.length);
  if (!tabs.length) return;
  const headerRows = await api.read(
    file,
    tabs.map((tab) => `${rangeOf(ws, tab)}!1:1`),
  );
  for (const [i, tab] of tabs.entries()) {
    const headers = headersOf(headerRows[i]);
    const anyTyped = tab === "contact" || tab === "logs";
    const cells = rows[tab]!.map(({ id, values }) => {
      for (const header of Object.keys(values)) {
        if (header === "WMT ID") throw new Error("WMT IDs are generated.");
        headerColumn(headers, header);
      }
      return headers.map((header) => {
        const value = header === "WMT ID" ? id : (values[header] ?? "");
        return anyTyped && (header === "WMT ID" || !typed(tab, header))
          ? literal(value)
          : value;
      });
    });
    headerColumn(headers, "WMT ID");
    await api.append(
      file,
      rangeOf(ws, tab),
      cells,
      anyTyped ? "USER_ENTERED" : "RAW",
    );
  }
}

export async function appendRecord(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: Tab,
  values: Values,
) {
  const id = crypto.randomUUID();
  await appendNewRows(api, file, ws, { [tab]: [{ id, values }] });
  return id;
}
