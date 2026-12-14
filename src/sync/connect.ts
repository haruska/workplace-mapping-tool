import {
  GoogleApiError,
  type ColumnInfo,
  type Discovery,
  type GoogleApi,
  type SheetInfo,
} from "../google/api";
import { fieldFromSheet } from "../model/fields";
import { parseWorkspace, TAB_HEADERS, TAG_KEY } from "../model/parse";
import { parseSettings, serializeSettings } from "../model/settings";
import type {
  ContactMapping,
  Field,
  Grid,
  Issue,
  RowTag,
  Settings,
  WorkbookInput,
  Workspace,
} from "../model/types";
import { healCopies } from "./copies";
import { repairWorkspace, sameExcept } from "./identity";
import {
  headersOf,
  letter,
  loaded,
  loadedOf,
  putCells,
  requireEditor,
  SETTINGS_KEY,
  SETTINGS_TITLE,
  settingsSheets,
  sheetFor,
  tableRange,
  tabId,
  WMT_TABS,
  WMT_TITLES,
  type Tab,
} from "./tabs";

export type WorkbookLoad =
  | { kind: "needs-setup"; sheets: SheetInfo[] }
  | { kind: "ready"; workspace: Workspace; canEdit: boolean };
const TABS: Tab[] = ["contact", ...WMT_TABS];

function parsedSettings(grid: Grid): Settings {
  const settings = parseSettings(grid);
  if ("kind" in settings) throw new Error(settings.message);
  return settings;
}

const layoutIds = (settings: Settings) => [
  settings.contactSheetId,
  ...WMT_TABS.map((tab) => settings.tabs[tab]),
];

function optionRange(info: ColumnInfo | undefined): string | undefined {
  const condition = info?.validation?.condition;
  if (condition?.type?.toUpperCase() !== "ONE_OF_RANGE") return undefined;
  return (
    condition.values?.[0]?.userEnteredValue?.replace(/^=/, "") || undefined
  );
}

function fieldsOf(
  tab: "contact" | "logs",
  grid: Grid,
  columns: ColumnInfo[],
  options: Map<string, string[]>,
  settings: Settings,
): Field[] {
  return headersOf(grid).flatMap((header, column) => {
    if (
      !header ||
      (tab === "contact"
        ? header === "WMT ID"
        : TAB_HEADERS.logs.includes(header))
    )
      return [];
    const info = columns[column];
    const field = fieldFromSheet(
      header,
      column,
      info?.validation ?? undefined,
      info?.numberFormat ?? undefined,
      info?.formulas ?? [],
      settings.multiselectColumns,
      settings.multiselectOptions?.[header],
    );
    if (field.optionsFromRange)
      field.options = [...new Set(options.get(optionRange(info) ?? "") ?? [])];
    return [field];
  });
}

/**
 * Checks that every discovered tag still names the row the values read found at its
 * position. Tags are read before the values, so a whole-tab sort between the two requests
 * would pair a tag with a different row's cells. When a row's ID cell disagrees with its
 * tag, one metadata-filtered read tells an in-place ID edit (the tag and the row agree on
 * the edited cell) from a sort (they do not). A mismatch means the snapshot is incoherent.
 */
async function tagsMatchRows(
  api: GoogleApi,
  file: string,
  found: Discovery,
  settings: Settings,
  grids: WorkbookInput["grids"],
): Promise<boolean> {
  const suspects: Array<{ tag: RowTag; grid: Grid; idCol: number }> = [];
  for (const [tab, sheetId] of [
    ["contact", settings.contactSheetId],
    ["groups", settings.tabs.groups],
  ] as const) {
    const idCol = headersOf(grids[tab]).indexOf("WMT ID");
    if (idCol < 0) continue;
    for (const tag of found.tags[sheetId] ?? []) {
      const cell = (grids[tab][tag.row - 1]?.[idCol] ?? "").trim();
      const expected = tag.value.trim();
      if (cell !== expected) suspects.push({ tag, grid: grids[tab], idCol });
    }
  }
  if (!suspects.length) return true;
  const rows = await api.readByTag(
    file,
    suspects.map(({ tag }) => tag.metadataId),
  );
  return suspects.every(({ tag, grid, idCol }) => {
    const current = rows.get(tag.metadataId);
    if (!current) return false;
    // Every cell except the ID column must match the row found at the tag's
    // position: an edited ID cell is a supported repair, but a row whose other
    // cells differ is a different person and means the sheet moved under us.
    return sameExcept(current, grid[tag.row - 1] ?? [], idCol);
  });
}

/**
 * Reads a configured workbook with one grid read (column types and formulas of the contact
 * and log tabs) and one batched values read (settings, every tab, and range-backed options).
 * `hint` is the settings of the previous load; without it the settings are read first.
 */
async function readWorkspace(
  api: GoogleApi,
  file: string,
  found: Discovery,
  settingsSheet: SheetInfo,
  hint?: Settings,
) {
  let { sheets } = found;
  const exists = (settings: Settings) =>
    layoutIds(settings).every((id) =>
      sheets.some((sheet) => sheet.sheetId === id),
    );
  let settings =
    hint && exists(hint)
      ? hint
      : parsedSettings(
          (await api.read(file, [tableRange(settingsSheet.title)]))[0],
        );
  let retried = false;
  for (let attempt = 0; ; attempt++) {
    const range = (tab: Tab) =>
      tableRange(sheetFor(sheets, tabId(settings, tab)).title);
    const [contactColumns, logColumns] = await api.grid(file, [
      `${range("contact")}!A2:ZZZ`,
      `${range("logs")}!A2:ZZZ`,
    ]);
    const optionRanges = [
      ...new Set(
        [...contactColumns, ...logColumns].flatMap(
          (info) => optionRange(info) ?? [],
        ),
      ),
    ];
    const values = await api.read(file, [
      tableRange(settingsSheet.title),
      ...TABS.map(range),
      ...optionRanges,
    ]);
    const current = parsedSettings(values[0]);
    if (
      layoutIds(current).join() !== layoutIds(settings).join() &&
      attempt === 0
    ) {
      settings = current;
      continue;
    }
    settings = current;
    const options = new Map(
      optionRanges.map((ref, i) => [
        ref,
        values[1 + TABS.length + i]
          .flat()
          .map((v) => v.trim())
          .filter(Boolean),
      ]),
    );
    const grids = Object.fromEntries(
      TABS.map((tab, i) => [tab, values[1 + i]]),
    ) as WorkbookInput["grids"];
    // Discovery and the values read are separate requests. If the tab was sorted
    // between them, a tag's discovered position no longer holds its row; joining the
    // two would publish someone else's details under an existing ID. Re-discover once,
    // then refuse to publish rather than trust a still-incoherent snapshot.
    if (!(await tagsMatchRows(api, file, found, settings, grids))) {
      if (retried)
        throw new Error(
          "The sheet changed while loading. Reload the page to try again.",
        );
      retried = true;
      found = await api.discover(file, TAG_KEY);
      sheets = found.sheets;
      continue;
    }
    const input: WorkbookInput = {
      grids,
      tags: {
        contact: found.tags[settings.contactSheetId] ?? [],
        groups: found.tags[settings.tabs.groups] ?? [],
      },
      contactFields: fieldsOf(
        "contact",
        grids.contact,
        contactColumns,
        options,
        settings,
      ),
      logFields: fieldsOf("logs", grids.logs, logColumns, options, settings),
    };
    const workspace = parseWorkspace(settings, input);
    loaded.set(workspace, {
      sheets,
      input,
      columns: { contact: contactColumns, logs: logColumns },
    });
    return workspace;
  }
}

function reparse(ws: Workspace): Workspace {
  const state = loadedOf(ws);
  const next = parseWorkspace(ws.settings, state.input);
  loaded.set(next, state);
  return next;
}

/** Shows rows typed in Sheets to viewers before an editor has given them an identity. */
function addUntaggedForViewers(ws: Workspace) {
  const grid = loadedOf(ws).input.grids.contact;
  const { mapping } = ws.settings;
  const fields = ws.contactFields;
  const name = fields.find((field) => field.header === mapping.name);
  if (!name) return;
  const rows = new Set([
    ...ws.repairs.contact.flatMap((repair) =>
      repair.kind === "new-identity" ? [repair.row] : [],
    ),
    ...ws.issues.flatMap((issue) =>
      issue.tab === "contact" && issue.kind === "tag-limit" ? [issue.row] : [],
    ),
  ]);
  const represented = new Set(ws.people.map((person) => person.row));
  for (const row of rows) {
    const cells = grid[row - 1];
    if (!cells || represented.has(row) || !cells[name.column]?.trim()) continue;
    const values = Object.fromEntries(
      fields.map((field) => [field.header, cells[field.column]?.trim() ?? ""]),
    );
    ws.people.push({
      id: `untagged:contact:${row}`,
      row,
      name: values[name.header],
      values,
      email: mapping.email ? values[mapping.email] || undefined : undefined,
      phone: mapping.phone ? values[mapping.phone] || undefined : undefined,
    });
  }
  ws.people.sort((a, b) => a.row - b.row);
}

function duplicateSetIssue(sheet: SheetInfo): Issue {
  return {
    kind: "malformed-row",
    tab: "WMT Settings",
    row: 1,
    message: `Another set of WMT tabs is configured by the settings tab "${sheet.title}". WMT uses the set whose settings tab has the lowest sheet ID and never deletes the other set; check it and remove it in Sheets.`,
  };
}

/** Loads the workbook. Editors also apply identity repairs and refresh stale readable copies. */
export async function loadWorkbook(
  api: GoogleApi,
  file: string,
  hint?: Settings,
): Promise<WorkbookLoad> {
  const [{ canEdit }, found] = await Promise.all([
    api.file(file),
    api.discover(file, TAG_KEY),
  ]);
  const [winner, ...losers] = settingsSheets(found.sheets);
  if (!winner) return { kind: "needs-setup", sheets: found.sheets };
  let workspace = await readWorkspace(api, file, found, winner, hint);
  if (canEdit) {
    let stale = false;
    if (
      workspace.repairs.contact.length ||
      workspace.repairs.groups.length ||
      workspace.issues.some((issue) => issue.kind === "tag-limit")
    ) {
      const result = await repairWorkspace(api, file, workspace);
      stale = result.stale;
      if (stale)
        workspace = await readWorkspace(
          api,
          file,
          await api.discover(file, TAG_KEY),
          winner,
          workspace.settings,
        );
      else if (result.applied) workspace = reparse(workspace);
      workspace.issues.push(...result.failed);
    }
    if (!stale) await healCopies(api, file, workspace);
  } else {
    addUntaggedForViewers(workspace);
  }
  workspace.issues.push(...losers.map(duplicateSetIssue));
  return { kind: "ready", workspace, canEdit };
}

function tabRules(sheetId: number, headers: string[]) {
  const deleted = letter(headers.indexOf("Deleted"));
  return [
    {
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: "COLUMNS",
          startIndex: headers.indexOf("WMT ID"),
          endIndex: headers.length,
        },
        properties: { hiddenByUser: true },
        fields: "hiddenByUser",
      },
    },
    {
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [{ sheetId, startRowIndex: 1 }],
          booleanRule: {
            condition: {
              type: "CUSTOM_FORMULA",
              values: [{ userEnteredValue: `=$${deleted}2<>\"\"` }],
            },
            format: { backgroundColor: { red: 0.9, green: 0.9, blue: 0.9 } },
          },
        },
      },
    },
  ];
}

export async function setupWorkbook(
  api: GoogleApi,
  file: string,
  contact: { sheetId: number; mapping: ContactMapping } | "create",
): Promise<void> {
  await requireEditor(api, file);
  const sheets = await api.sheets(file);
  if (settingsSheets(sheets).length) {
    await loadWorkbook(api, file);
    return;
  }
  const usedIds = new Set(sheets.map((sheet) => sheet.sheetId));
  const titles = new Set(sheets.map((sheet) => sheet.title));
  const requests: object[] = [];
  function addSheet(base: string, hidden = false) {
    let sheetId: number;
    do {
      sheetId = crypto.getRandomValues(new Uint32Array(1))[0] >>> 1;
    } while (usedIds.has(sheetId));
    usedIds.add(sheetId);
    let title = base;
    for (let suffix = 2; titles.has(title); suffix++)
      title = `${base} (${suffix})`;
    titles.add(title);
    requests.push({ addSheet: { properties: { title, sheetId, hidden } } });
    return sheetId;
  }

  if (contact === "create") {
    contact = {
      sheetId: addSheet("Contacts"),
      mapping: { name: "Name", email: "Email", phone: "Phone" },
    };
    requests.push(
      putCells(contact.sheetId, 1, 0, [["Name", "Email", "Phone", "WMT ID"]]),
    );
  } else {
    const sheet = sheetFor(sheets, contact.sheetId);
    const [grid] = await api.read(file, [tableRange(sheet.title)]);
    const headers = headersOf(grid);
    for (const header of Object.values(contact.mapping)) {
      if (
        !header ||
        header === "WMT ID" ||
        headers.filter((h) => h === header).length !== 1
      )
        throw new Error(`Missing or ambiguous contact header: ${header}.`);
    }
    if (headers.filter((h) => h === "WMT ID").length > 1)
      throw new Error("Duplicate WMT ID columns.");
    if (!headers.includes("WMT ID"))
      requests.push(
        putCells(
          contact.sheetId,
          1,
          grid.reduce((max, row) => Math.max(max, row.length), 0),
          [["WMT ID"]],
        ),
      );
  }
  const tabs = Object.fromEntries(
    WMT_TABS.map((tab) => [tab, addSheet(WMT_TITLES[tab])]),
  ) as Settings["tabs"];
  for (const tab of WMT_TABS)
    requests.push(
      putCells(tabs[tab], 1, 0, [TAB_HEADERS[tab]]),
      ...tabRules(tabs[tab], TAB_HEADERS[tab]),
    );
  requests.push(
    putCells(tabs.graphs, 2, 0, [
      ["Workplace", "", "", "", "", "", crypto.randomUUID()],
    ]),
  );
  const settingsId = addSheet(SETTINGS_TITLE, true);
  requests.push(
    putCells(
      settingsId,
      1,
      0,
      serializeSettings({
        formatVersion: 1,
        contactSheetId: contact.sheetId,
        mapping: contact.mapping,
        tabs,
        multiselectColumns: [],
        groupTypes: (
          [
            ["Department", "rectangle"],
            ["Shift", "ellipse"],
            ["Committee", "diamond"],
          ] as const
        ).map(([name, shape]) => ({ id: crypto.randomUUID(), name, shape })),
      }),
    ),
    {
      createDeveloperMetadata: {
        developerMetadata: {
          metadataKey: SETTINGS_KEY,
          visibility: "DOCUMENT",
          location: { sheetId: settingsId },
        },
      },
    },
  );
  try {
    await api.batch(file, requests);
  } catch (error) {
    if (
      !(error instanceof GoogleApiError) ||
      ![400, 409].includes(error.status) ||
      !settingsSheets(await api.sheets(file)).length
    )
      throw error;
  }
  await loadWorkbook(api, file);
}
