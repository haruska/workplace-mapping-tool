import type { DataValidation, NumberFormat } from "../model/fields";
import { TAG_BUDGET_CHARS } from "../model/parse";
import type { RowTag } from "../model/types";
import {
  GoogleApiError,
  type ColumnInfo,
  type CreatedSpreadsheet,
  type Discovery,
  type TagWrite,
  type TagIdWrite,
  type GoogleApi,
  type InputOption,
  type SheetInfo,
  type WriteRange,
} from "./api";

export interface FakeSheetInit {
  sheetId?: number;
  title: string;
  hidden?: boolean;
  grid?: string[][];
  validations?: Record<number, DataValidation | null>;
  numberFormats?: Record<number, NumberFormat | null>;
}

export interface FakeFileInit {
  id: string;
  name?: string;
  sheets?: FakeSheetInit[];
}

export interface FakeGoogleOptions {
  files?: FakeFileInit[];
  tagBudget?: number;
  user?: { displayName: string; email: string | null };
}

interface FakeTag {
  metadataId: number;
  key: string;
  value: string;
  visibility: string;
}

interface FakeRow {
  cells: string[];
  formulas: boolean[];
  tags: FakeTag[];
}

interface FakeSheet {
  sheetId: number;
  title: string;
  hidden: boolean;
  rows: FakeRow[];
  validations: Map<number, DataValidation>;
  numberFormats: Map<number, NumberFormat>;
  conditionalFormats: object[];
}

interface OtherMetadata extends FakeTag {
  locationType: "SPREADSHEET" | "SHEET";
  sheetId?: number;
}

interface FakeFile {
  id: string;
  name: string;
  version: number;
  sheets: FakeSheet[];
  otherMetadata: OtherMetadata[];
  nextMetadataId: number;
}

interface GridCoordinate {
  sheetId: number;
  rowIndex?: number;
  columnIndex?: number;
}

interface GridRange {
  sheetId: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}

interface DimensionRange {
  sheetId: number;
  dimension?: string;
  startIndex?: number;
  endIndex?: number;
}

interface DeveloperMetadataLookup {
  metadataId?: number;
  metadataKey?: string;
  metadataValue?: string;
  locationType?: string;
  visibility?: string;
}

interface DataFilter {
  developerMetadataLookup?: DeveloperMetadataLookup;
  a1Range?: string;
  gridRange?: GridRange;
}

interface DeveloperMetadata {
  metadataId?: number;
  metadataKey?: string;
  metadataValue?: string;
  visibility?: string;
  location?: {
    spreadsheet?: boolean;
    sheetId?: number;
    dimensionRange?: DimensionRange;
  };
}

interface ExtendedValue {
  stringValue?: string;
  numberValue?: number;
  boolValue?: boolean;
  formulaValue?: string;
}

interface CellData {
  userEnteredValue?: ExtendedValue;
}

interface RowData {
  values?: CellData[];
}

interface BatchRequest {
  addSheet?: { properties: { sheetId?: number; title: string; hidden?: boolean } };
  addConditionalFormatRule?: { index: number; rule: { ranges: GridRange[] } };
  setDataValidation?: { range: GridRange; rule?: DataValidation };
  repeatCell?: { range: GridRange; cell: { userEnteredFormat?: { numberFormat?: NumberFormat } } };
  deleteSheet?: { sheetId: number };
  insertDimension?: { range: DimensionRange; inheritFromBefore?: boolean };
  deleteDimension?: { range: DimensionRange };
  moveDimension?: { source: DimensionRange; destinationIndex: number };
  sortRange?: {
    range: GridRange;
    sortSpecs?: Array<{ dimensionIndex: number; sortOrder?: string }>;
  };
  copyPaste?: { source: GridRange; destination: GridRange; pasteType?: string };
  cutPaste?: { source: GridRange; destination: GridCoordinate; pasteType?: string };
  updateCells?: {
    start?: GridCoordinate;
    range?: GridRange;
    rows?: RowData[];
    fields?: string;
  };
  createDeveloperMetadata?: { developerMetadata: DeveloperMetadata };
  updateDeveloperMetadata?: { dataFilters: DataFilter[]; developerMetadata: DeveloperMetadata };
  deleteDeveloperMetadata?: { dataFilter: DataFilter };
  [key: string]: unknown;
}

const REQUEST_KINDS: Record<string, true> = {
  addSheet: true,
  addConditionalFormatRule: true,
  setDataValidation: true,
  repeatCell: true,
  updateDimensionProperties: true,
  deleteSheet: true,
  insertDimension: true,
  deleteDimension: true,
  moveDimension: true,
  sortRange: true,
  copyPaste: true,
  cutPaste: true,
  updateCells: true,
  createDeveloperMetadata: true,
  updateDeveloperMetadata: true,
  deleteDeveloperMetadata: true,
};

interface ParsedRange {
  sheet: FakeSheet;
  startRow: number;
  endRow: number;
  startColumn: number;
  endColumn: number;
}

function blankRow(): FakeRow {
  return { cells: [], formulas: [], tags: [] };
}

function setCellValue(row: FakeRow, column: number, value: string, formula = false): void {
  while (row.cells.length < column) {
    row.cells.push("");
    row.formulas.push(false);
  }
  row.cells[column] = value;
  row.formulas[column] = formula;
}

function trimRow(row: FakeRow): void {
  let end = row.cells.length;
  while (end > 0 && row.cells[end - 1] === "") end -= 1;
  row.cells = row.cells.slice(0, end);
  row.formulas = row.formulas.slice(0, end);
}

function hasContent(row: FakeRow): boolean {
  return row.cells.some((value) => value !== "");
}

function trimmed(cells: string[]): string[] {
  let end = cells.length;
  while (end > 0 && cells[end - 1] === "") end -= 1;
  return cells.slice(0, end);
}

function columnIndex(letters: string): number {
  let index = 0;
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

function unquoteSheetTitle(raw: string): string {
  const trimmedTitle = raw.trim();
  if (trimmedTitle.startsWith("'") && trimmedTitle.endsWith("'")) {
    return trimmedTitle.slice(1, -1).replace(/''/g, "'");
  }
  return trimmedTitle;
}

function parseRange(file: FakeFile, range: string): ParsedRange {
  const bang = range.lastIndexOf("!");
  let sheet: FakeSheet | undefined;
  let reference = range.trim();
  if (bang >= 0) {
    const title = unquoteSheetTitle(range.slice(0, bang));
    sheet = file.sheets.find((candidate) => candidate.title === title);
    reference = range.slice(bang + 1).trim();
  } else {
    sheet = file.sheets.find((candidate) => candidate.title === unquoteSheetTitle(reference));
    if (sheet) reference = "";
    else sheet = file.sheets[0];
  }
  if (!sheet) throw new GoogleApiError(404, `Sheet not found in range "${range}"`);
  if (reference === "") {
    return {
      sheet,
      startRow: 0,
      endRow: sheet.rows.length,
      startColumn: 0,
      endColumn: Number.POSITIVE_INFINITY,
    };
  }
  const match = /^([A-Za-z]*)(\d*)(?::([A-Za-z]*)(\d*))?$/.exec(reference);
  if (!match) throw new GoogleApiError(400, `Cannot read range "${range}"`);
  const [, firstColumn = "", firstRow = "", lastColumn = "", lastRow = ""] = match;
  const hasColon = reference.includes(":");
  const startRow = firstRow === "" ? 0 : Number(firstRow) - 1;
  const endRow =
    lastRow !== ""
      ? Number(lastRow)
      : hasColon
        ? Number.POSITIVE_INFINITY
        : firstRow !== ""
          ? Number(firstRow)
          : Number.POSITIVE_INFINITY;
  return {
    sheet,
    startRow,
    endRow,
    startColumn: firstColumn === "" ? 0 : columnIndex(firstColumn),
    endColumn:
      lastColumn !== ""
        ? columnIndex(lastColumn) + 1
        : firstColumn !== ""
          ? columnIndex(firstColumn) + 1
          : Number.POSITIVE_INFINITY,
  };
}

function matchesLookup(
  lookup: DeveloperMetadataLookup | undefined,
  tag: FakeTag,
  locationType: "SPREADSHEET" | "SHEET" | "ROW",
): boolean {
  if (!lookup) return true;
  if (lookup.metadataId !== undefined && lookup.metadataId !== tag.metadataId) return false;
  if (lookup.metadataKey !== undefined && lookup.metadataKey !== tag.key) return false;
  if (lookup.metadataValue !== undefined && lookup.metadataValue !== tag.value) return false;
  if (lookup.locationType !== undefined && lookup.locationType !== locationType) return false;
  if (lookup.visibility !== undefined && lookup.visibility !== tag.visibility) return false;
  return true;
}

function lookupFrom(filter: DataFilter | undefined): DeveloperMetadataLookup {
  const lookup = filter?.developerMetadataLookup;
  if (!lookup) {
    throw new GoogleApiError(400, "FakeGoogle supports developer metadata data filters only");
  }
  return lookup;
}

function extendedText(value: ExtendedValue | undefined): string {
  if (!value) return "";
  if (value.formulaValue !== undefined) return value.formulaValue;
  if (value.stringValue !== undefined) return value.stringValue;
  if (value.numberValue !== undefined) return String(value.numberValue);
  if (value.boolValue !== undefined) return String(value.boolValue);
  return "";
}

function cloneFile(file: FakeFile): FakeFile {
  return {
    ...file,
    sheets: file.sheets.map((sheet) => ({
      ...sheet,
      rows: sheet.rows.map((row) => ({
        cells: [...row.cells],
        formulas: [...row.formulas],
        tags: row.tags.map((tag) => ({ ...tag })),
      })),
      validations: new Map(sheet.validations),
      numberFormats: new Map(sheet.numberFormats),
      conditionalFormats: [...sheet.conditionalFormats],
    })),
    otherMetadata: file.otherMetadata.map((metadata) => ({ ...metadata })),
  };
}

function restoreFile(target: FakeFile, snapshot: FakeFile): void {
  target.name = snapshot.name;
  target.version = snapshot.version;
  target.sheets = snapshot.sheets;
  target.otherMetadata = snapshot.otherMetadata;
  target.nextMetadataId = snapshot.nextMetadataId;
}

export class FakeGoogle implements GoogleApi {
  canEdit = true;
  /** How Sheets displays a parsed USER_ENTERED value, for example a reformatted date. */
  userEnteredFormat: ((value: string) => string) | null = null;
  user: { displayName: string; email: string | null };
  calls: string[] = [];

  private files = new Map<string, FakeFile>();
  private tagBudget: number;
  private nextSheetId = 1;
  private beforeWrite: Array<() => void> = [];

  constructor(options: FakeGoogleOptions = {}) {
    this.tagBudget = options.tagBudget ?? TAG_BUDGET_CHARS;
    this.user = options.user ?? { displayName: "Fake Organizer", email: "organizer@example.com" };
    for (const file of options.files ?? []) this.addFile(file);
  }

  addFile(init: FakeFileInit): void {
    if (this.files.has(init.id)) throw new GoogleApiError(409, `File ${init.id} already exists`);
    const file: FakeFile = {
      id: init.id,
      name: init.name ?? init.id,
      version: 1,
      sheets: [],
      otherMetadata: [],
      nextMetadataId: 1,
    };
    this.files.set(init.id, file);
    for (const sheet of init.sheets ?? []) this.addSheet(init.id, sheet);
  }

  addSheet(fileId: string, init: FakeSheetInit): number {
    const file = this.fileById(fileId);
    const sheetId = init.sheetId ?? this.allocateSheetId();
    if (file.sheets.some((sheet) => sheet.sheetId === sheetId)) {
      throw new GoogleApiError(400, `Sheet ${sheetId} already exists`);
    }
    if (file.sheets.some((sheet) => sheet.title === init.title)) {
      throw new GoogleApiError(400, `A sheet named "${init.title}" already exists`);
    }
    const validations = new Map<number, DataValidation>();
    for (const [column, validation] of Object.entries(init.validations ?? {})) {
      if (validation) validations.set(Number(column), validation);
    }
    const numberFormats = new Map<number, NumberFormat>();
    for (const [column, format] of Object.entries(init.numberFormats ?? {})) {
      if (format) numberFormats.set(Number(column), format);
    }
    file.sheets.push({
      sheetId,
      title: init.title,
      hidden: init.hidden ?? false,
      rows: (init.grid ?? []).map((cells) => ({
        cells: [...cells],
        formulas: cells.map(() => false),
        tags: [],
      })),
      validations,
      numberFormats,
      conditionalFormats: [],
    });
    file.version += 1;
    return sheetId;
  }

  getGrid(fileId: string, sheetId: number): string[][] {
    return this.sheetById(this.fileById(fileId), sheetId).rows.map((row) => [...row.cells]);
  }

  sortSheet(fileId: string, sheetId: number, column: number, ascending = true): void {
    const file = this.fileById(fileId);
    const sheet = this.sheetById(file, sheetId);
    const [header, ...data] = sheet.rows;
    data.sort((left, right) => {
      const order = (left.cells[column] ?? "").localeCompare(right.cells[column] ?? "", undefined, {
        numeric: true,
        sensitivity: "base",
      });
      return ascending ? order : -order;
    });
    sheet.rows = header ? [header, ...data] : data;
    file.version += 1;
  }

  insertRow(fileId: string, sheetId: number, beforeRow: number, values: string[] = []): void {
    const file = this.fileById(fileId);
    const sheet = this.sheetById(file, sheetId);
    const index = Math.max(0, Math.min(sheet.rows.length, beforeRow - 1));
    sheet.rows.splice(index, 0, {
      cells: [...values],
      formulas: values.map(() => false),
      tags: [],
    });
    file.version += 1;
  }

  copyRow(fileId: string, sheetId: number, fromRow: number, toRow: number): void {
    const file = this.fileById(fileId);
    const sheet = this.sheetById(file, sheetId);
    const source = this.rowAt(sheet, fromRow);
    const destination = this.ensureRow(sheet, toRow - 1);
    destination.cells = [...source.cells];
    destination.formulas = [...source.formulas];
    file.version += 1;
  }

  cutPasteRow(fileId: string, sheetId: number, fromRow: number, toRow: number): void {
    const file = this.fileById(fileId);
    const sheet = this.sheetById(file, sheetId);
    const source = this.rowAt(sheet, fromRow);
    const destination = this.ensureRow(sheet, toRow - 1);
    destination.cells = [...source.cells];
    destination.formulas = [...source.formulas];
    source.cells = [];
    source.formulas = [];
    file.version += 1;
  }

  setCell(fileId: string, sheetId: number, row: number, column: number, value: string): void {
    const file = this.fileById(fileId);
    const sheet = this.sheetById(file, sheetId);
    setCellValue(this.ensureRow(sheet, row - 1), column, value);
    file.version += 1;
  }

  private enter(row: FakeRow, column: number, value: string, input: InputOption): void {
    if (input === "RAW") setCellValue(row, column, value);
    else if (value.startsWith("'")) setCellValue(row, column, value.slice(1));
    else if (value.startsWith("=")) setCellValue(row, column, value, true);
    else setCellValue(row, column, this.userEnteredFormat?.(value) ?? value);
  }

  beforeNextWrite(fn: () => void): void {
    this.beforeWrite.push(fn);
  }

  /** Number of spreadsheets created through `createSpreadsheet`. */
  created = 0;
  /** When set, the next `createSpreadsheet` call rejects with this error. */
  failNextCreate: Error | null = null;

  async createSpreadsheet(title: string, sheetTitle: string, headers: string[]): Promise<CreatedSpreadsheet> {
    this.calls.push("createSpreadsheet");
    if (this.failNextCreate) {
      const error = this.failNextCreate;
      this.failNextCreate = null;
      throw error;
    }
    this.created += 1;
    const id = `created-${this.created}`;
    this.addFile({ id, name: title });
    const sheetId = this.addSheet(id, { title: sheetTitle, grid: [[...headers]] });
    return { id, sheetId };
  }

  async file(id: string): Promise<{ name: string; canEdit: boolean }> {
    this.calls.push("file");
    return { name: this.fileById(id).name, canEdit: this.canEdit };
  }

  async changeMarker(id: string): Promise<string> {
    this.calls.push("changeMarker");
    return `v${this.fileById(id).version}`;
  }

  async me(): Promise<{ displayName: string; email: string | null }> {
    this.calls.push("me");
    return { ...this.user };
  }

  async sheets(id: string): Promise<SheetInfo[]> {
    this.calls.push("sheets");
    return this.sheetInfos(this.fileById(id));
  }

  async discover(id: string, key: string): Promise<Discovery> {
    this.calls.push("discover");
    const file = this.fileById(id);
    const tags: Record<number, RowTag[]> = {};
    for (const sheet of file.sheets) {
      sheet.rows.forEach((row, index) => {
        for (const tag of row.tags) {
          if (tag.key !== key) continue;
          (tags[sheet.sheetId] ??= []).push({ metadataId: tag.metadataId, value: tag.value, row: index + 1 });
        }
      });
    }
    return { sheets: this.sheetInfos(file), tags };
  }

  async grid(id: string, ranges: string[]): Promise<ColumnInfo[][]> {
    this.calls.push("grid");
    const file = this.fileById(id);
    return ranges.map((range) => {
      const { sheet, startRow, endRow } = parseRange(file, range);
      const rows = sheet.rows.slice(startRow, Math.min(endRow, sheet.rows.length));
      const formatted = [...sheet.validations.keys(), ...sheet.numberFormats.keys()];
      const count = Math.max(0, ...rows.map((row) => row.cells.length), ...formatted.map((c) => c + 1));
      return Array.from({ length: count }, (_, column) => ({
        validation: sheet.validations.get(column) ?? null,
        numberFormat: sheet.numberFormats.get(column) ?? null,
        formulas: rows.map((row) => row.formulas[column] === true),
        rangeValues: null,
      }));
    });
  }

  private sheetInfos(file: FakeFile): SheetInfo[] {
    return file.sheets.map(({ sheetId, title, hidden }) => {
      const metadataKeys = file.otherMetadata
        .filter((m) => m.sheetId === sheetId && m.visibility === "DOCUMENT")
        .map((m) => m.key);
      return { sheetId, title, hidden, ...(metadataKeys.length ? { metadataKeys } : {}) };
    });
  }

  async columns(id: string, sheetId: number, count: number): Promise<ColumnInfo[]> {
    this.calls.push("columns");
    const file = this.fileById(id);
    const sheet = this.sheetById(file, sheetId);
    const columns: ColumnInfo[] = [];
    for (let column = 0; column < count; column += 1) {
      const validation = sheet.validations.get(column) ?? null;
      const numberFormat = sheet.numberFormats.get(column) ?? null;
      const formulas = sheet.rows.slice(1).map((row) => row.formulas[column] === true);
      const range = validation?.condition?.values?.[0]?.userEnteredValue;
      const rangeBacked = validation?.condition?.type?.toUpperCase() === "ONE_OF_RANGE";
      columns.push({
        validation,
        numberFormat,
        formulas,
        rangeValues: rangeBacked ? (range ? this.rangeValues(file, range) : []) : null,
      });
    }
    return columns;
  }

  async read(id: string, ranges: string[]): Promise<string[][][]> {
    this.calls.push("read");
    const file = this.fileById(id);
    return ranges.map((range) => {
      const parsed = parseRange(file, range);
      const rows: string[][] = [];
      const lastRow = Math.min(parsed.endRow, parsed.sheet.rows.length);
      for (let rowIndex = parsed.startRow; rowIndex < lastRow; rowIndex += 1) {
        const row = parsed.sheet.rows[rowIndex];
        const cells: string[] = [];
        const lastColumn = Math.min(parsed.endColumn, row?.cells.length ?? 0);
        for (let column = parsed.startColumn; column < lastColumn; column += 1) {
          cells.push(row?.cells[column] ?? "");
        }
        rows.push(trimmed(cells));
      }
      while (rows.length > 0 && rows[rows.length - 1].length === 0) rows.pop();
      return rows;
    });
  }

  async write(id: string, data: WriteRange[], input: InputOption): Promise<void> {
    this.calls.push("write");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    for (const item of data) {
      const parsed = parseRange(file, item.range);
      item.values.forEach((values, rowOffset) => {
        const row = this.ensureRow(parsed.sheet, parsed.startRow + rowOffset);
        values.forEach((value, columnOffset) => {
          this.enter(row, parsed.startColumn + columnOffset, value, input);
        });
      });
    }
    file.version += 1;
  }

  async append(id: string, range: string, rows: string[][], input: InputOption): Promise<void> {
    this.calls.push("append");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    const parsed = parseRange(file, range);
    let last = parsed.sheet.rows.length - 1;
    while (last >= parsed.startRow && !hasContent(parsed.sheet.rows[last])) last -= 1;
    const start = Math.max(last + 1, parsed.startRow);
    rows.forEach((values, rowOffset) => {
      const row = this.ensureRow(parsed.sheet, start + rowOffset);
      values.forEach((value, columnOffset) => {
        this.enter(row, parsed.startColumn + columnOffset, value, input);
      });
    });
    file.version += 1;
  }

  async tags(id: string, sheetId: number, key: string): Promise<RowTag[]> {
    this.calls.push("tags");
    const sheet = this.sheetById(this.fileById(id), sheetId);
    const tags: RowTag[] = [];
    sheet.rows.forEach((row, index) => {
      for (const tag of row.tags) {
        if (tag.key === key) tags.push({ metadataId: tag.metadataId, value: tag.value, row: index + 1 });
      }
    });
    return tags.sort((left, right) => left.row - right.row || left.metadataId - right.metadataId);
  }

  async readByTag(id: string, metadataIds: number[]): Promise<Map<number, string[]>> {
    this.calls.push("readByTag");
    const ids = new Set(metadataIds);
    const result = new Map<number, string[]>();
    for (const sheet of this.fileById(id).sheets) {
      for (const row of sheet.rows) {
        for (const tag of row.tags) {
          if (ids.has(tag.metadataId)) result.set(tag.metadataId, trimmed(row.cells));
        }
      }
    }
    return result;
  }

  async writeByTag(
    id: string,
    key: string,
    value: string,
    columns: (string | null)[][],
    input: InputOption,
  ): Promise<void> {
    this.calls.push("writeByTag");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    const matches: FakeRow[] = [];
    for (const sheet of file.sheets) {
      for (const row of sheet.rows) {
        if (row.tags.some((tag) => tag.key === key && tag.value === value)) matches.push(row);
      }
    }
    if (matches.length === 0) return;
    if (matches.length > 1 || columns.some((column) => column.length > 1)) {
      throw new GoogleApiError(400, "rows cannot fit the data");
    }
    columns.forEach((column, index) => {
      const value = column[0];
      if (value == null) return;
      this.enter(matches[0], index, value, input);
    });
    file.version += 1;
  }

  async writeByTags(id: string, key: string, entries: TagWrite[], input: InputOption): Promise<void> {
    this.calls.push("writeByTags");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    for (const { value, columns } of entries) {
      const matches = file.sheets.flatMap((sheet) =>
        sheet.rows.filter((row) => row.tags.some((tag) => tag.key === key && tag.value === value)),
      );
      if (matches.length > 1 || columns.some((column) => column.length > 1)) {
        throw new GoogleApiError(400, "rows cannot fit the data");
      }
      if (!matches[0]) continue;
      columns.forEach((column, index) => {
        if (column[0] != null) this.enter(matches[0], index, column[0], input);
      });
    }
    file.version += 1;
  }

  async writeByMetadataIds(
    id: string,
    entries: TagIdWrite[],
    input: InputOption,
  ): Promise<void> {
    this.calls.push("writeByMetadataIds");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    for (const { metadataId, columns } of entries) {
      const matches = file.sheets.flatMap((sheet) =>
        sheet.rows.filter((row) =>
          row.tags.some((tag) => tag.metadataId === metadataId),
        ),
      );
      if (matches.length > 1 || columns.some((column) => column.length > 1)) {
        throw new GoogleApiError(400, "rows cannot fit the data");
      }
      if (!matches[0]) continue;
      columns.forEach((column, index) => {
        if (column[0] != null) this.enter(matches[0], index, column[0], input);
      });
    }
    file.version += 1;
  }

  async clearByMetadataIds(id: string, metadataIds: number[]): Promise<void> {
    this.calls.push("clearByMetadataIds");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    const wanted = new Set(metadataIds);
    for (const sheet of file.sheets) {
      for (const row of sheet.rows) {
        if (row.tags.some((tag) => wanted.has(tag.metadataId))) {
          row.cells = [];
          row.formulas = [];
        }
      }
    }
    file.version += 1;
  }

  async clearByTags(id: string, key: string, values: string[]): Promise<void> {
    this.calls.push("clearByTags");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    const wanted = new Set(values);
    for (const sheet of file.sheets) {
      for (const row of sheet.rows) {
        if (row.tags.some((tag) => tag.key === key && wanted.has(tag.value))) {
          row.cells = [];
          row.formulas = [];
        }
      }
    }
    file.version += 1;
  }

  async clearByTag(id: string, key: string, value: string): Promise<void> {
    this.calls.push("clearByTag");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    let cleared = false;
    for (const sheet of file.sheets) {
      for (const row of sheet.rows) {
        if (row.tags.some((tag) => tag.key === key && tag.value === value)) {
          row.cells = [];
          row.formulas = [];
          cleared = true;
        }
      }
    }
    if (cleared) file.version += 1;
  }

  async batch(id: string, requests: object[]): Promise<object[]> {
    this.calls.push("batch");
    this.assertWritable();
    this.runBeforeWrite();
    const file = this.fileById(id);
    const snapshot = cloneFile(file);
    try {
      const replies = requests.map((request) => this.applyRequest(file, request as BatchRequest));
      file.version += 1;
      return replies;
    } catch (error) {
      restoreFile(file, snapshot);
      throw error;
    }
  }

  private applyRequest(file: FakeFile, request: BatchRequest): object {
    const kinds = Object.keys(request).filter((key) => request[key] !== undefined);
    if (kinds.length !== 1) {
      throw new GoogleApiError(400, `A batch request must name one operation, got ${kinds.length}`);
    }
    const kind = kinds[0];
    if (REQUEST_KINDS[kind] !== true) {
      throw new GoogleApiError(400, `FakeGoogle does not implement "${kind}"`);
    }
    switch (kind) {
      case "updateDimensionProperties":
        return {}; // Column visibility does not affect the fake's values interface.
      case "addConditionalFormatRule": {
        const { index, rule } = request.addConditionalFormatRule!;
        this.sheetById(file, rule.ranges[0].sheetId).conditionalFormats.splice(index, 0, rule);
        return {};
      }
      case "setDataValidation": {
        const {range, rule} = request.setDataValidation!;
        const sheet = this.sheetById(file, range.sheetId);
        for (let col = range.startColumnIndex ?? 0; col < (range.endColumnIndex ?? 0); col++) {
          if (rule) sheet.validations.set(col, rule);
          else sheet.validations.delete(col);
        }
        return {};
      }
      case "repeatCell": {
        const {range, cell} = request.repeatCell!;
        const sheet = this.sheetById(file, range.sheetId);
        for (let col = range.startColumnIndex ?? 0; col < (range.endColumnIndex ?? 0); col++) {
          const format = cell.userEnteredFormat?.numberFormat;
          if (format) sheet.numberFormats.set(col, format);
          else sheet.numberFormats.delete(col);
        }
        return {};
      }
      case "addSheet": {
        const properties = request.addSheet?.properties;
        if (!properties) throw new GoogleApiError(400, "addSheet needs properties");
        const sheetId = this.addSheet(file.id, {
          sheetId: properties.sheetId,
          title: properties.title,
          hidden: properties.hidden,
        });
        return { addSheet: { properties: { sheetId, title: properties.title } } };
      }
      case "deleteSheet": {
        const sheetId = request.deleteSheet?.sheetId;
        if (sheetId === undefined) throw new GoogleApiError(400, "deleteSheet needs sheetId");
        file.otherMetadata = file.otherMetadata.filter(m => m.sheetId !== sheetId);
        this.sheetById(file, sheetId);
        file.sheets = file.sheets.filter((sheet) => sheet.sheetId !== sheetId);
        return {};
      }
      case "insertDimension": {
        const range = request.insertDimension?.range;
        if (range?.dimension === "COLUMNS") {
          const sheet = this.sheetById(file, range.sheetId);
          const start = range.startIndex ?? 0;
          const count = (range.endIndex ?? start) - start;
          for (const row of sheet.rows) {
            if (row.cells.length <= start) continue;
            row.cells.splice(start, 0, ...Array<string>(count).fill(""));
            row.formulas.splice(start, 0, ...Array<boolean>(count).fill(false));
          }
          sheet.validations = new Map([...sheet.validations].map(([i, value]) => [i < start ? i : i + count, value]));
          sheet.numberFormats = new Map([...sheet.numberFormats].map(([i, value]) => [i < start ? i : i + count, value]));
          return {};
        }
        const sheet = this.dimensionSheet(file, range);
        const start = range?.startIndex ?? 0;
        const count = Math.max(0, (range?.endIndex ?? 0) - start);
        sheet.rows.splice(start, 0, ...Array.from({ length: count }, blankRow));
        return {};
      }
      case "deleteDimension": {
        const range = request.deleteDimension?.range;
        const sheet = this.dimensionSheet(file, range);
        const start = range?.startIndex ?? 0;
        const count = Math.max(0, (range?.endIndex ?? 0) - start);
        sheet.rows.splice(start, count);
        return {};
      }
      case "moveDimension": {
        const source = request.moveDimension?.source;
        const sheet = this.dimensionSheet(file, source);
        if (!source) throw new GoogleApiError(400, "moveDimension needs a source");
        const start = source.startIndex ?? 0;
        const count = Math.max(0, (source.endIndex ?? 0) - start);
        if (count === 0) return {};
        const destination = request.moveDimension?.destinationIndex ?? start;
        const moved = sheet.rows.splice(start, count);
        const target = destination > start ? destination - count : destination;
        sheet.rows.splice(Math.max(0, Math.min(sheet.rows.length, target)), 0, ...moved);
        return {};
      }
      case "sortRange": {
        const range = request.sortRange?.range;
        if (!range) throw new GoogleApiError(400, "sortRange needs a range");
        const sheet = this.sheetById(file, range.sheetId);
        const start = range.startRowIndex ?? 0;
        const end = Math.min(range.endRowIndex ?? sheet.rows.length, sheet.rows.length);
        const specs = request.sortRange?.sortSpecs ?? [];
        const sorted = sheet.rows.slice(start, end).sort((left, right) => {
          for (const spec of specs) {
            const order = (left.cells[spec.dimensionIndex] ?? "").localeCompare(
              right.cells[spec.dimensionIndex] ?? "",
              undefined,
              { numeric: true, sensitivity: "base" },
            );
            if (order !== 0) return spec.sortOrder === "DESCENDING" ? -order : order;
          }
          return 0;
        });
        sheet.rows.splice(start, sorted.length, ...sorted);
        return {};
      }
      case "copyPaste": {
        const copy = request.copyPaste;
        if (!copy) throw new GoogleApiError(400, "copyPaste needs source and destination");
        const source = this.sheetById(file, copy.source.sheetId);
        const destination = this.sheetById(file, copy.destination.sheetId);
        const sourceStartRow = copy.source.startRowIndex ?? 0;
        const sourceEndRow = copy.source.endRowIndex ?? source.rows.length;
        const sourceStartColumn = copy.source.startColumnIndex ?? 0;
        const sourceColumns = Math.max(
          0,
          (copy.source.endColumnIndex ?? sourceStartColumn + 1) - sourceStartColumn,
        );
        const sourceCells: string[][] = [];
        const sourceFormulas: boolean[][] = [];
        for (let rowIndex = sourceStartRow; rowIndex < sourceEndRow; rowIndex += 1) {
          const sourceRow = source.rows[rowIndex];
          const cells: string[] = [];
          const formulas: boolean[] = [];
          for (let column = 0; column < sourceColumns; column += 1) {
            const sourceColumn = sourceStartColumn + column;
            cells.push(sourceRow?.cells[sourceColumn] ?? "");
            formulas.push(sourceRow?.formulas[sourceColumn] === true);
          }
          sourceCells.push(cells);
          sourceFormulas.push(formulas);
        }
        const startRow = copy.destination.startRowIndex ?? 0;
        const endRow = copy.destination.endRowIndex ?? startRow + sourceCells.length;
        const startColumn = copy.destination.startColumnIndex ?? 0;
        const endColumn = copy.destination.endColumnIndex ?? startColumn + sourceColumns;
        for (let rowIndex = startRow; rowIndex < endRow; rowIndex += 1) {
          const sourceIndex = (rowIndex - startRow) % Math.max(1, sourceCells.length);
          const row = this.ensureRow(destination, rowIndex);
          for (let column = startColumn; column < endColumn; column += 1) {
            const offset = (column - startColumn) % Math.max(1, sourceColumns);
            setCellValue(
              row,
              column,
              sourceCells[sourceIndex]?.[offset] ?? "",
              sourceFormulas[sourceIndex]?.[offset] === true,
            );
          }
        }
        return {};
      }
      case "cutPaste": {
        const cut = request.cutPaste;
        if (!cut) throw new GoogleApiError(400, "cutPaste needs source and destination");
        const source = this.sheetById(file, cut.source.sheetId);
        const destination = this.sheetById(file, cut.destination.sheetId);
        const startRow = cut.source.startRowIndex ?? 0;
        const endRow = cut.source.endRowIndex ?? startRow + 1;
        const startColumn = cut.source.startColumnIndex ?? 0;
        const endColumn = cut.source.endColumnIndex ?? startColumn + 1;
        const values: string[][] = [];
        const formulas: boolean[][] = [];
        for (let rowIndex = startRow; rowIndex < endRow; rowIndex += 1) {
          const row = source.rows[rowIndex];
          const cells: string[] = [];
          const rowFormulas: boolean[] = [];
          for (let column = startColumn; column < endColumn; column += 1) {
            cells.push(row?.cells[column] ?? "");
            rowFormulas.push(row?.formulas[column] === true);
            if (row) setCellValue(row, column, "");
          }
          values.push(cells);
          formulas.push(rowFormulas);
        }
        values.forEach((cells, rowOffset) => {
          const row = this.ensureRow(destination, (cut.destination.rowIndex ?? 0) + rowOffset);
          cells.forEach((value, columnOffset) => {
            setCellValue(
              row,
              (cut.destination.columnIndex ?? 0) + columnOffset,
              value,
              formulas[rowOffset]?.[columnOffset] === true,
            );
          });
        });
        return {};
      }
      case "updateCells": {
        const update = request.updateCells;
        if (!update) throw new GoogleApiError(400, "updateCells needs a start or range");
        const sheet = this.sheetById(file, update.start?.sheetId ?? update.range?.sheetId ?? -1);
        if (update.rows) {
          const rowStart = update.start?.rowIndex ?? update.range?.startRowIndex ?? 0;
          const columnStart = update.start?.columnIndex ?? update.range?.startColumnIndex ?? 0;
          update.rows.forEach((rowData, rowOffset) => {
            const row = this.ensureRow(sheet, rowStart + rowOffset);
            (rowData.values ?? []).forEach((cell, columnOffset) => {
              setCellValue(
                row,
                columnStart + columnOffset,
                extendedText(cell.userEnteredValue),
                cell.userEnteredValue?.formulaValue !== undefined,
              );
            });
          });
        } else if (update.range) {
          this.clearGridRange(sheet, update.range);
        }
        return {};
      }
      case "createDeveloperMetadata": {
        const metadata = request.createDeveloperMetadata?.developerMetadata;
        if (!metadata?.metadataKey) throw new GoogleApiError(400, "developer metadata needs a key");
        const tag: FakeTag = {
          metadataId: file.nextMetadataId,
          key: metadata.metadataKey,
          value: metadata.metadataValue ?? "",
          visibility: metadata.visibility ?? "DOCUMENT",
        };
        file.nextMetadataId += 1;
        const range = metadata.location?.dimensionRange;
        if (range) {
          const sheet = this.sheetById(file, range.sheetId);
          if (range.dimension !== "ROWS") {
            throw new GoogleApiError(400, "FakeGoogle supports row developer metadata only");
          }
          if ((range.endIndex ?? 0) - (range.startIndex ?? 0) !== 1) {
            throw new GoogleApiError(400, "FakeGoogle creates one row's metadata at a time");
          }
          this.ensureRow(sheet, range.startIndex ?? 0).tags.push(tag);
          this.assertBudgets(file);
        } else {
          file.otherMetadata.push({
            ...tag,
            sheetId: metadata.location?.sheetId,
            locationType: metadata.location?.sheetId === undefined ? "SPREADSHEET" : "SHEET",
          });
        }
        return {
          createDeveloperMetadata: {
            developerMetadata: {
              metadataId: tag.metadataId,
              metadataKey: tag.key,
              metadataValue: tag.value,
              visibility: tag.visibility,
              location: metadata.location,
            },
          },
        };
      }
      case "updateDeveloperMetadata": {
        const requestBody = request.updateDeveloperMetadata;
        if (!requestBody) throw new GoogleApiError(400, "updateDeveloperMetadata needs metadata");
        const patch = requestBody.developerMetadata;
        for (const filter of requestBody.dataFilters) {
          const lookup = lookupFrom(filter);
          for (const sheet of file.sheets) {
            for (const row of sheet.rows) {
              row.tags = row.tags.filter((tag) => {
                if (!matchesLookup(lookup, tag, "ROW")) return true;
                if (patch.metadataKey !== undefined) tag.key = patch.metadataKey;
                if (patch.metadataValue !== undefined) tag.value = patch.metadataValue;
                const range = patch.location?.dimensionRange;
                if (range) {
                  const target = this.sheetById(file, range.sheetId);
                  this.ensureRow(target, range.startIndex ?? 0).tags.push(tag);
                  return false;
                }
                return true;
              });
            }
          }
          file.otherMetadata = file.otherMetadata.filter((metadata) => {
            if (!matchesLookup(lookup, metadata, metadata.locationType)) return true;
            if (patch.metadataKey !== undefined) metadata.key = patch.metadataKey;
            if (patch.metadataValue !== undefined) metadata.value = patch.metadataValue;
            return true;
          });
        }
        this.assertBudgets(file);
        return {};
      }
      case "deleteDeveloperMetadata": {
        const lookup = lookupFrom(request.deleteDeveloperMetadata?.dataFilter);
        for (const sheet of file.sheets) {
          for (const row of sheet.rows) {
            row.tags = row.tags.filter((tag) => !matchesLookup(lookup, tag, "ROW"));
          }
        }
        file.otherMetadata = file.otherMetadata.filter(
          (metadata) => !matchesLookup(lookup, metadata, metadata.locationType),
        );
        return {};
      }
      default:
        throw new GoogleApiError(400, `FakeGoogle does not implement "${kind}"`);
    }
  }

  private clearGridRange(sheet: FakeSheet, range: GridRange): void {
    const startRow = range.startRowIndex ?? 0;
    const endRow = Math.min(range.endRowIndex ?? sheet.rows.length, sheet.rows.length);
    for (let rowIndex = startRow; rowIndex < endRow; rowIndex += 1) {
      const row = sheet.rows[rowIndex];
      const startColumn = range.startColumnIndex ?? 0;
      const endColumn = Math.min(range.endColumnIndex ?? row.cells.length, row.cells.length);
      for (let column = startColumn; column < endColumn; column += 1) {
        row.cells[column] = "";
        row.formulas[column] = false;
      }
      trimRow(row);
    }
  }

  private rangeValues(file: FakeFile, range: string): string[] {
    const parsed = parseRange(file, range.replace(/^=/, ""));
    const values: string[] = [];
    const lastRow = Math.min(parsed.endRow, parsed.sheet.rows.length);
    for (let rowIndex = parsed.startRow; rowIndex < lastRow; rowIndex += 1) {
      const row = parsed.sheet.rows[rowIndex];
      const lastColumn = Math.min(parsed.endColumn, row.cells.length);
      for (let column = parsed.startColumn; column < lastColumn; column += 1) {
        const value = row.cells[column].trim();
        if (value !== "") values.push(value);
      }
    }
    return values;
  }

  private assertBudgets(file: FakeFile): void {
    for (const sheet of file.sheets) {
      const used = sheet.rows.reduce(
        (total, row) =>
          total + row.tags.reduce((sum, tag) => sum + tag.key.length + tag.value.length, 0),
        0,
      );
      if (used > this.tagBudget) {
        throw new GoogleApiError(
          400,
          `Developer metadata budget of ${this.tagBudget} characters exceeded on sheet "${sheet.title}"`,
        );
      }
    }
  }

  private assertWritable(): void {
    if (!this.canEdit) throw new GoogleApiError(403, "You do not have edit access to this spreadsheet");
  }

  private runBeforeWrite(): void {
    const next = this.beforeWrite.shift();
    if (next) next();
  }

  private fileById(id: string): FakeFile {
    const file = this.files.get(id);
    if (!file) throw new GoogleApiError(404, `File ${id} not found`);
    return file;
  }

  private sheetById(file: FakeFile, sheetId: number): FakeSheet {
    const sheet = file.sheets.find((candidate) => candidate.sheetId === sheetId);
    if (!sheet) throw new GoogleApiError(404, `Sheet ${sheetId} not found`);
    return sheet;
  }

  private dimensionSheet(file: FakeFile, range: DimensionRange | undefined): FakeSheet {
    if (!range) throw new GoogleApiError(400, "dimension request needs a range");
    if (range.dimension !== "ROWS") throw new GoogleApiError(400, "FakeGoogle supports row dimensions only");
    return this.sheetById(file, range.sheetId);
  }

  private rowAt(sheet: FakeSheet, row: number): FakeRow {
    const target = sheet.rows[row - 1];
    if (!target) throw new GoogleApiError(404, `Row ${row} not found`);
    return target;
  }

  private ensureRow(sheet: FakeSheet, index: number): FakeRow {
    while (sheet.rows.length <= index) sheet.rows.push(blankRow());
    return sheet.rows[index];
  }

  private allocateSheetId(): number {
    const used = new Set(
      [...this.files.values()].flatMap((file) => file.sheets.map((sheet) => sheet.sheetId)),
    );
    while (used.has(this.nextSheetId)) this.nextSheetId += 1;
    const sheetId = this.nextSheetId;
    this.nextSheetId += 1;
    return sheetId;
  }
}
