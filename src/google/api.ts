import type { DataValidation, NumberFormat } from "../model/fields";
import type { RowTag } from "../model/types";

export interface SheetInfo {
  sheetId: number;
  title: string;
  hidden: boolean;
  metadataKeys?: string[];
}

export interface ColumnInfo {
  validation: DataValidation | null;
  numberFormat: NumberFormat | null;
  formulas: boolean[];
  rangeValues: string[] | null;
}

export type InputOption = "RAW" | "USER_ENTERED";

export interface WriteRange {
  range: string;
  values: string[][];
}

/** One spreadsheet read: sheet properties, sheet markers, and row tags with one key. */
export interface Discovery {
  sheets: SheetInfo[];
  tags: Record<number, RowTag[]>;
}

export interface TagWrite {
  value: string;
  columns: (string | null)[][];
}

/** A write addressed by the exact tag's metadata ID, never by its value. */
export interface TagIdWrite {
  metadataId: number;
  columns: (string | null)[][];
}

/** A new spreadsheet's ID and the sheet ID of its only tab. */
export interface CreatedSpreadsheet {
  id: string;
  sheetId: number;
}

export interface GoogleApi {
  /** Creates a native Google Sheet with one tab whose first row is `headers`. */
  createSpreadsheet(title: string, sheetTitle: string, headers: string[]): Promise<CreatedSpreadsheet>;
  file(id: string): Promise<{ name: string; canEdit: boolean }>;
  changeMarker(id: string): Promise<string>;
  me(): Promise<{ displayName: string; email: string | null }>;
  sheets(id: string): Promise<SheetInfo[]>;
  discover(id: string, key: string): Promise<Discovery>;
  /** Column info for each A1 range (starting at column A) in one read; rangeValues stay null. */
  grid(id: string, ranges: string[]): Promise<ColumnInfo[][]>;
  columns(id: string, sheetId: number, count: number): Promise<ColumnInfo[]>;
  read(id: string, ranges: string[]): Promise<string[][][]>;
  write(id: string, data: WriteRange[], input: InputOption): Promise<void>;
  append(id: string, range: string, rows: string[][], input: InputOption): Promise<void>;
  tags(id: string, sheetId: number, key: string): Promise<RowTag[]>;
  readByTag(id: string, metadataIds: number[]): Promise<Map<number, string[]>>;
  writeByTag(id: string, key: string, value: string, columns: (string | null)[][], input: InputOption): Promise<void>;
  writeByTags(id: string, key: string, entries: TagWrite[], input: InputOption): Promise<void>;
  /** Writes cells through each tag's exact metadata ID. */
  writeByMetadataIds(id: string, entries: TagIdWrite[], input: InputOption): Promise<void>;
  clearByTag(id: string, key: string, value: string): Promise<void>;
  clearByTags(id: string, key: string, values: string[]): Promise<void>;
  /** Clears the rows carrying these exact metadata IDs. */
  clearByMetadataIds(id: string, metadataIds: number[]): Promise<void>;
  batch(id: string, requests: object[]): Promise<object[]>;
}

export class GoogleApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "GoogleApiError";
    this.status = status;
  }
}
