import type { ColumnInfo, GoogleApi, SheetInfo } from "../google/api";
import type {
  Grid,
  RowTag,
  Settings,
  WorkbookInput,
  Workspace,
} from "../model/types";

export type WmtTab = keyof Settings["tabs"];
export type Tab = WmtTab | "contact";
export const WMT_TITLES = {
  groups: "WMT Groups",
  graphs: "WMT Graphs",
  nodes: "WMT Nodes",
  edges: "WMT Edges",
  logs: "WMT Logs",
} satisfies Record<WmtTab, string>;
export const WMT_TABS = Object.keys(WMT_TITLES) as WmtTab[];
export const SETTINGS_KEY = "wmt-settings";
export const SETTINGS_TITLE = "WMT Settings";

export function settingsSheets(sheets: SheetInfo[]) {
  return sheets
    .filter((sheet) => sheet.metadataKeys?.includes(SETTINGS_KEY))
    .sort((a, b) => a.sheetId - b.sheetId);
}

export function sheetFor(sheets: SheetInfo[], id: number) {
  const sheet = sheets.find((sheet) => sheet.sheetId === id);
  if (!sheet) throw new Error(`WMT sheet ${id} is missing.`);
  return sheet;
}

export const tableRange = (title: string) => `'${title.replaceAll("'", "''")}'`;
export const tabId = (settings: Settings, tab: Tab) =>
  tab === "contact" ? settings.contactSheetId : settings.tabs[tab];
export const headersOf = (grid: Grid) =>
  (grid[0] ?? []).map((header) => header.trim());
export const blank = (row?: string[]) => !row?.some((value) => value !== "");
export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function headerColumn(headers: string[], header: string) {
  const column = headers.indexOf(header);
  if (column < 0 || column !== headers.lastIndexOf(header))
    throw new Error(`Missing or ambiguous header: ${header}.`);
  return column;
}

export function letter(i: number): string {
  let result = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    result = String.fromCharCode(65 + ((n - 1) % 26)) + result;
  }
  return result;
}

export const rowDimension = (sheetId: number, row: number) => ({
  sheetId,
  dimension: "ROWS",
  startIndex: row - 1,
  endIndex: row,
});
export const columnDimension = (sheetId: number, col: number) => ({
  sheetId,
  dimension: "COLUMNS",
  startIndex: col,
  endIndex: col + 1,
});

export function putCells(
  sheetId: number,
  row: number,
  col: number,
  values: string[][],
) {
  return {
    updateCells: {
      start: { sheetId, rowIndex: row - 1, columnIndex: col },
      fields: "userEnteredValue",
      rows: values.map((values) => ({
        values: values.map((value) =>
          value === "" ? {} : { userEnteredValue: { stringValue: value } },
        ),
      })),
    },
  };
}

export function matchingRow(
  grid: Grid,
  column: number,
  id: string,
): number | undefined {
  let found: number | undefined;
  for (let i = 1; i < grid.length; i++) {
    if (grid[i][column]?.trim() !== id) continue;
    if (found !== undefined) return undefined;
    found = i + 1;
  }
  return found;
}

export const at = (grid: Grid, row: number, col: number) =>
  grid[row - 1]?.[col] ?? "";

/** What one load read, kept beside its Workspace so later edits need no rediscovery. */
export interface LoadedWorkbook {
  sheets: SheetInfo[];
  input: WorkbookInput;
  columns: Record<"contact" | "logs", ColumnInfo[]>;
}

export const loaded = new WeakMap<Workspace, LoadedWorkbook>();

export function loadedOf(ws: Workspace): LoadedWorkbook {
  const state = loaded.get(ws);
  if (!state) throw new Error("Reload the workbook before editing.");
  return state;
}

export function rangeOf(ws: Workspace, tab: Tab) {
  return tableRange(
    sheetFor(loadedOf(ws).sheets, tabId(ws.settings, tab)).title,
  );
}

export interface TabRead {
  sheetId: number;
  range: string;
  grid: Grid;
  headers: string[];
}

/** Reads the current values of several tabs in one Sheets read. */
export async function readTabs<T extends Tab>(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tabs: T[],
) {
  const unique = [...new Set(tabs)];
  const grids = unique.length
    ? await api.read(
        file,
        unique.map((tab) => rangeOf(ws, tab)),
      )
    : [];
  return Object.fromEntries(
    unique.map((tab, i) => [
      tab,
      {
        sheetId: tabId(ws.settings, tab),
        range: rangeOf(ws, tab),
        grid: grids[i],
        headers: headersOf(grids[i]),
      },
    ]),
  ) as Record<T, TabRead>;
}

export async function readTab(
  api: GoogleApi,
  file: string,
  ws: Workspace,
  tab: Tab,
) {
  return (await readTabs(api, file, ws, [tab]))[tab];
}

/** The loaded tag that identifies a person or group, when exactly one exists. */
export function subjectTag(
  ws: Workspace,
  tab: "contact" | "groups",
  id: string,
): RowTag | undefined {
  const { tags } = loadedOf(ws).input;
  const all = [...tags.contact, ...tags.groups].filter(
    (tag) => tag.value.trim() === id,
  );
  return all.length === 1 && tags[tab].includes(all[0]) ? all[0] : undefined;
}

export async function requireEditor(api: GoogleApi, file: string) {
  if (!(await api.file(file)).canEdit)
    throw new Error("This workbook is read-only.");
}
