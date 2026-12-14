import type { DataValidation, NumberFormat } from "../model/fields";
import type { RowTag } from "../model/types";
import {
  GoogleApiError,
  type ColumnInfo,
  type Discovery,
  type TagWrite,
  type TagIdWrite,
  type GoogleApi,
  type InputOption,
  type SheetInfo,
  type WriteRange,
} from "./api";

const SHEETS_API = "https://sheets.googleapis.com/v4/spreadsheets";
const DRIVE_API = "https://www.googleapis.com/drive/v3";
const ALLOWED_HOSTS: Record<string, true> = {
  "www.googleapis.com": true,
  "sheets.googleapis.com": true,
  "content.googleapis.com": true,
};
const MAX_BACKOFF_MS = 32000;

export type TokenProvider = (forceRefresh?: boolean) => Promise<string>;

export interface HttpApiOptions {
  fetch?: typeof globalThis.fetch;
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  onUnauthorized?: (rejectedToken: string) => void;
}

interface SheetProperties {
  sheetId?: number;
  title?: string;
  hidden?: boolean;
}

interface CellData {
  dataValidation?: DataValidation;
  effectiveFormat?: { numberFormat?: NumberFormat };
  userEnteredValue?: { formulaValue?: string };
}

interface RowMetadata {
  developerMetadata?: Array<{ metadataId?: number; metadataKey?: string; metadataValue?: string }>;
}

interface SpreadsheetResponse {
  sheets?: Array<{
    properties?: SheetProperties;
    developerMetadata?: Array<{ metadataKey?: string; visibility?: string }>;
    data?: Array<{
      startRow?: number;
      rowData?: Array<{ values?: CellData[] }>;
      rowMetadata?: RowMetadata[];
    }>;
  }>;
}

type SheetResponse = NonNullable<SpreadsheetResponse["sheets"]>[number];

function sheetInfo({ properties, developerMetadata }: SheetResponse): SheetInfo {
  return {
    sheetId: properties?.sheetId ?? 0,
    title: properties?.title ?? "",
    hidden: properties?.hidden === true,
    ...(developerMetadata?.length
      ? {
          metadataKeys: developerMetadata.flatMap((m) =>
            m.metadataKey && m.visibility === "DOCUMENT" ? [m.metadataKey] : [],
          ),
        }
      : {}),
  };
}

function columnInfos(dataRows: Array<{ values?: CellData[] }>, count: number): ColumnInfo[] {
  const firstRow = dataRows[0]?.values ?? [];
  return Array.from({ length: count }, (_, column) => ({
    validation: firstRow[column]?.dataValidation ?? null,
    numberFormat: firstRow[column]?.effectiveFormat?.numberFormat ?? null,
    formulas: dataRows.map(
      (row) => row.values?.[column]?.userEnteredValue?.formulaValue !== undefined,
    ),
    rangeValues: null,
  }));
}

function rangeTitle(range: string): string {
  const bang = range.lastIndexOf("!");
  const title = (bang >= 0 ? range.slice(0, bang) : range).trim();
  return title.startsWith("'") && title.endsWith("'")
    ? title.slice(1, -1).replace(/''/g, "'")
    : title;
}

function tagFilter(key: string, value: string) {
  return { developerMetadataLookup: { metadataKey: key, metadataValue: value, locationType: "ROW" } };
}

interface ValueRange {
  values?: Array<Array<string | number | boolean | null>>;
}

interface BatchGetResponse {
  valueRanges?: ValueRange[];
}

interface FileResponse {
  name?: string;
  capabilities?: { canEdit?: boolean };
  version?: string | number;
  modifiedTime?: string;
}

interface Revision {
  id?: string;
  modifiedTime?: string;
}

interface RevisionsResponse {
  revisions?: Revision[];
  nextPageToken?: string;
}

interface AboutResponse {
  user?: { displayName?: string; emailAddress?: string };
}

interface MatchedMetadata {
  developerMetadata?: {
    metadataId?: number;
    metadataKey?: string;
    metadataValue?: string;
    location?: {
      dimensionRange?: {
        sheetId?: number;
        dimension?: string;
        startIndex?: number;
        endIndex?: number;
      };
    };
  };
}

interface SearchResponse {
  matchedDeveloperMetadata?: MatchedMetadata[];
}

interface BatchUpdateResponse {
  replies?: object[];
}

type QueryValue = string | number | boolean | string[] | undefined;

function withQuery(url: string, params: Record<string, QueryValue>): string {
  const parsed = new URL(url);
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) parsed.searchParams.append(key, item);
    } else {
      parsed.searchParams.set(key, String(value));
    }
  }
  return parsed.toString();
}

function assertGoogleUrl(url: string): void {
  const host = new URL(url).hostname;
  if (ALLOWED_HOSTS[host] !== true) {
    throw new GoogleApiError(0, `Refusing to contact ${host}`);
  }
}

function quotedTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

function columnLetter(count: number): string {
  let remaining = count;
  let letters = "";
  while (remaining > 0) {
    const offset = (remaining - 1) % 26;
    letters = String.fromCharCode(65 + offset) + letters;
    remaining = Math.floor((remaining - 1) / 26);
  }
  return letters;
}

function cellText(value: string | number | boolean | null | undefined): string {
  return value === null || value === undefined ? "" : String(value);
}

function rowsOf(range: ValueRange | undefined): string[][] {
  return (range?.values ?? []).map((row) => row.map(cellText));
}

function rangeValues(range: ValueRange | undefined): string[] {
  const values: string[] = [];
  for (const row of rowsOf(range)) {
    for (const cell of row) {
      const value = cell.trim();
      if (value !== "") values.push(value);
    }
  }
  return values;
}

async function responseError(response: Response): Promise<GoogleApiError> {
  let message = response.statusText || `HTTP ${response.status}`;
  try {
    const text = await response.text();
    if (text !== "") {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    }
  } catch {
    // A non-JSON error body keeps the status text.
  }
  return new GoogleApiError(response.status, message);
}

export function createHttpApi(getToken: TokenProvider, options: HttpApiOptions = {}): GoogleApi {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis);
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const maxAttempts = options.maxAttempts ?? 5;
  const onUnauthorized = options.onUnauthorized;

  async function request(method: string, url: string, body?: unknown): Promise<unknown> {
    assertGoogleUrl(url);
    let token = await getToken();
    let refreshed = false;
    let attempts = 0;
    for (;;) {
      attempts += 1;
      const response = await doFetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.status === 401) {
        if (!refreshed) {
          refreshed = true;
          token = await getToken(true);
          continue;
        }
        onUnauthorized?.(token);
      }
      if (response.status === 429 && attempts < maxAttempts) {
        await sleep(Math.min(2000 * 2 ** (attempts - 1), MAX_BACKOFF_MS));
        continue;
      }
      if (!response.ok) throw await responseError(response);
      const text = await response.text();
      return text === "" ? {} : JSON.parse(text);
    }
  }

  async function columns(id: string, sheetId: number, count: number): Promise<ColumnInfo[]> {
    if (count <= 0) return [];
    const metadata = (await request(
      "GET",
      withQuery(`${SHEETS_API}/${encodeURIComponent(id)}`, {
        fields: "sheets(properties(sheetId,title))",
      }),
    )) as SpreadsheetResponse;
    const title = metadata.sheets?.find((sheet) => sheet.properties?.sheetId === sheetId)
      ?.properties?.title;
    if (title === undefined) throw new GoogleApiError(404, `Sheet ${sheetId} not found`);
    const sheetRange = quotedTitle(title);
    const lastColumn = columnLetter(count);
    const dataRange = `${sheetRange}!A2:${lastColumn}`;

    const grid = (await request(
      "GET",
      withQuery(`${SHEETS_API}/${encodeURIComponent(id)}`, {
        includeGridData: "true",
        ranges: dataRange,
        fields:
          "sheets(data(rowData(values(userEnteredValue(formulaValue),dataValidation,effectiveFormat(numberFormat)))))",
      }),
    )) as SpreadsheetResponse;
    const result = columnInfos(grid.sheets?.[0]?.data?.[0]?.rowData ?? [], count);

    const optionRanges: string[] = [];
    const rangeByColumn = new Map<number, string>();
    result.forEach((info, column) => {
      if (info.validation?.condition?.type?.toUpperCase() !== "ONE_OF_RANGE") return;
      const range = info.validation.condition.values?.[0]?.userEnteredValue;
      if (!range) return;
      rangeByColumn.set(column, range);
      if (!optionRanges.includes(range)) optionRanges.push(range);
    });
    if (optionRanges.length > 0) {
      const options = (await request(
        "GET",
        withQuery(`${SHEETS_API}/${encodeURIComponent(id)}/values:batchGet`, {
          ranges: optionRanges,
          majorDimension: "ROWS",
        }),
      )) as BatchGetResponse;
      const valuesByRange = new Map<string, string[]>();
      optionRanges.forEach((range, index) => {
        valuesByRange.set(range, rangeValues(options.valueRanges?.[index]));
      });
      for (const [column, range] of rangeByColumn) {
        result[column].rangeValues = valuesByRange.get(range) ?? [];
      }
    }
    return result;
  }

  return {
    async createSpreadsheet(title, sheetTitle, headers) {
      const response = (await request(
        "POST",
        withQuery(SHEETS_API, { fields: "spreadsheetId,sheets.properties.sheetId" }),
        {
          properties: { title },
          sheets: [
            {
              properties: { title: sheetTitle },
              data: [
                {
                  startRow: 0,
                  startColumn: 0,
                  rowData: [{ values: headers.map((header) => ({ userEnteredValue: { stringValue: header } })) }],
                },
              ],
            },
          ],
        },
      )) as { spreadsheetId?: string; sheets?: Array<{ properties?: { sheetId?: number } }> };
      const sheetId = response.sheets?.[0]?.properties?.sheetId;
      if (!response.spreadsheetId || sheetId === undefined) {
        throw new GoogleApiError(0, "Google did not return the new spreadsheet.");
      }
      return { id: response.spreadsheetId, sheetId };
    },

    async file(id) {
      const response = (await request(
        "GET",
        withQuery(`${DRIVE_API}/files/${encodeURIComponent(id)}`, {
          fields: "name,capabilities/canEdit",
        }),
      )) as FileResponse;
      return { name: response.name ?? "", canEdit: response.capabilities?.canEdit === true };
    },

    async changeMarker(id) {
      try {
        const revisions: Revision[] = [];
        let pageToken: string | undefined;
        do {
          const page = (await request(
            "GET",
            withQuery(`${DRIVE_API}/files/${encodeURIComponent(id)}/revisions`, {
              fields: "nextPageToken,revisions(id,modifiedTime)",
              pageSize: 100,
              pageToken,
            }),
          )) as RevisionsResponse;
          revisions.push(...(page.revisions ?? []));
          pageToken = page.nextPageToken;
        } while (pageToken);
        let newest: Revision | undefined;
        for (const revision of revisions) {
          if (newest === undefined || (revision.modifiedTime ?? "") > (newest.modifiedTime ?? "")) {
            newest = revision;
          }
        }
        return newest?.id ?? "";
      } catch (error) {
        if (!(error instanceof GoogleApiError) || error.status !== 403) throw error;
        const file = (await request(
          "GET",
          withQuery(`${DRIVE_API}/files/${encodeURIComponent(id)}`, {
            fields: "version,modifiedTime",
          }),
        )) as FileResponse;
        return `${file.version ?? ""}:${file.modifiedTime ?? ""}`;
      }
    },

    async me() {
      const response = (await request(
        "GET",
        withQuery(`${DRIVE_API}/about`, { fields: "user(displayName,emailAddress)" }),
      )) as AboutResponse;
      return {
        displayName: response.user?.displayName ?? "",
        email: response.user?.emailAddress ?? null,
      };
    },

    async sheets(id) {
      const response = (await request(
        "GET",
        withQuery(`${SHEETS_API}/${encodeURIComponent(id)}`, {
          fields: "sheets(properties(sheetId,title,hidden),developerMetadata(metadataKey,visibility))",
        }),
      )) as SpreadsheetResponse;
      return (response.sheets ?? []).map(sheetInfo);
    },

    async discover(id, key): Promise<Discovery> {
      const response = (await request(
        "GET",
        withQuery(`${SHEETS_API}/${encodeURIComponent(id)}`, {
          fields:
            "sheets(properties(sheetId,title,hidden),developerMetadata(metadataKey,visibility),data(startRow,rowMetadata(developerMetadata(metadataId,metadataKey,metadataValue))))",
        }),
      )) as SpreadsheetResponse;
      const tags: Record<number, RowTag[]> = {};
      for (const sheet of response.sheets ?? []) {
        const sheetId = sheet.properties?.sheetId ?? 0;
        for (const data of sheet.data ?? []) {
          (data.rowMetadata ?? []).forEach((row, index) => {
            for (const metadata of row.developerMetadata ?? []) {
              if (metadata.metadataKey !== key) continue;
              (tags[sheetId] ??= []).push({
                metadataId: metadata.metadataId ?? 0,
                value: metadata.metadataValue ?? "",
                row: (data.startRow ?? 0) + index + 1,
              });
            }
          });
        }
      }
      return { sheets: (response.sheets ?? []).map(sheetInfo), tags };
    },

    async grid(id, ranges) {
      if (ranges.length === 0) return [];
      const response = (await request(
        "GET",
        withQuery(`${SHEETS_API}/${encodeURIComponent(id)}`, {
          includeGridData: "true",
          ranges,
          fields:
            "sheets(properties(title),data(rowData(values(userEnteredValue(formulaValue),dataValidation,effectiveFormat(numberFormat)))))",
        }),
      )) as SpreadsheetResponse;
      // Sheets returns each sheet once, with one GridData per requested range in request order.
      const pending = new Map<string, Array<{ rowData?: Array<{ values?: CellData[] }> }>>();
      for (const sheet of response.sheets ?? []) {
        pending.set(sheet.properties?.title ?? "", [...(sheet.data ?? [])]);
      }
      return ranges.map((range) => {
        const rows = pending.get(rangeTitle(range))?.shift()?.rowData ?? [];
        return columnInfos(rows, Math.max(0, ...rows.map((row) => row.values?.length ?? 0)));
      });
    },

    columns,

    async read(id, ranges) {
      if (ranges.length === 0) return [];
      const response = (await request(
        "GET",
        withQuery(`${SHEETS_API}/${encodeURIComponent(id)}/values:batchGet`, {
          ranges,
          majorDimension: "ROWS",
          valueRenderOption: "FORMATTED_VALUE",
        }),
      )) as BatchGetResponse;
      return ranges.map((_, index) => rowsOf(response.valueRanges?.[index]));
    },

    async write(id, data: WriteRange[], input: InputOption) {
      await request("POST", `${SHEETS_API}/${encodeURIComponent(id)}/values:batchUpdate`, {
        valueInputOption: input,
        data: data.map(({ range, values }) => ({ range, majorDimension: "ROWS", values })),
      });
    },

    async append(id, range, rows, input) {
      await request(
        "POST",
        withQuery(`${SHEETS_API}/${encodeURIComponent(id)}/values/${encodeURIComponent(range)}:append`, {
          valueInputOption: input,
          insertDataOption: "INSERT_ROWS",
        }),
        { values: rows },
      );
    },

    async tags(id, sheetId, key) {
      const response = (await request(
        "POST",
        `${SHEETS_API}/${encodeURIComponent(id)}/developerMetadata:search`,
        {
          dataFilters: [
            { developerMetadataLookup: { metadataKey: key, locationType: "ROW" } },
          ],
        },
      )) as SearchResponse;
      const result: RowTag[] = [];
      for (const match of response.matchedDeveloperMetadata ?? []) {
        const metadata = match.developerMetadata;
        const range = metadata?.location?.dimensionRange;
        if (!range || range.sheetId !== sheetId) continue;
        result.push({
          metadataId: metadata?.metadataId ?? 0,
          value: metadata?.metadataValue ?? "",
          row: (range.startIndex ?? 0) + 1,
        });
      }
      return result.sort((left, right) => left.row - right.row || left.metadataId - right.metadataId);
    },

    async readByTag(id, metadataIds) {
      const result = new Map<number, string[]>();
      if (!metadataIds.length) return result;
      const response = await request("POST", `${SHEETS_API}/${encodeURIComponent(id)}/values:batchGetByDataFilter`, {
        valueRenderOption: "FORMATTED_VALUE",
        majorDimension: "ROWS",
        dataFilters: metadataIds.map((metadataId) => ({ developerMetadataLookup: { metadataId, locationType: "ROW" } })),
      }) as { valueRanges?: Array<{ valueRange?: ValueRange; dataFilters?: Array<{ developerMetadataLookup?: { metadataId?: number } }> }> };
      for (const {valueRange, dataFilters} of response.valueRanges ?? []) {
        for (const filter of dataFilters ?? []) {
          const metadataId = filter.developerMetadataLookup?.metadataId;
          if (metadataId !== undefined) result.set(metadataId, rowsOf(valueRange)[0] ?? []);
        }
      }
      return result;
    },

    async writeByTag(id, key, value, columns, input) {
      await request(
        "POST",
        `${SHEETS_API}/${encodeURIComponent(id)}/values:batchUpdateByDataFilter`,
        {
          valueInputOption: input,
          data: [
            {
              dataFilter: {
                developerMetadataLookup: {
                  metadataKey: key,
                  metadataValue: value,
                  locationType: "ROW",
                },
              },
              majorDimension: "COLUMNS",
              values: columns,
            },
          ],
        },
      );
    },

    async writeByTags(id, key, entries: TagWrite[], input) {
      if (entries.length === 0) return;
      await request("POST", `${SHEETS_API}/${encodeURIComponent(id)}/values:batchUpdateByDataFilter`, {
        valueInputOption: input,
        data: entries.map(({ value, columns }) => ({
          dataFilter: tagFilter(key, value),
          majorDimension: "COLUMNS",
          values: columns,
        })),
      });
    },

    async writeByMetadataIds(id, entries: TagIdWrite[], input) {
      if (entries.length === 0) return;
      await request("POST", `${SHEETS_API}/${encodeURIComponent(id)}/values:batchUpdateByDataFilter`, {
        valueInputOption: input,
        data: entries.map(({ metadataId, columns }) => ({
          dataFilter: {
            developerMetadataLookup: { metadataId, locationType: "ROW" },
          },
          majorDimension: "COLUMNS",
          values: columns,
        })),
      });
    },

    async clearByTags(id, key, values) {
      if (values.length === 0) return;
      await request(
        "POST",
        `${SHEETS_API}/${encodeURIComponent(id)}/values:batchClearByDataFilter`,
        { dataFilters: values.map((value) => tagFilter(key, value)) },
      );
    },

    async clearByMetadataIds(id, metadataIds) {
      if (metadataIds.length === 0) return;
      await request(
        "POST",
        `${SHEETS_API}/${encodeURIComponent(id)}/values:batchClearByDataFilter`,
        {
          dataFilters: metadataIds.map((metadataId) => ({
            developerMetadataLookup: { metadataId, locationType: "ROW" },
          })),
        },
      );
    },

    async clearByTag(id, key, value) {
      await request(
        "POST",
        `${SHEETS_API}/${encodeURIComponent(id)}/values:batchClearByDataFilter`,
        {
          dataFilters: [
            {
              developerMetadataLookup: {
                metadataKey: key,
                metadataValue: value,
                locationType: "ROW",
              },
            },
          ],
        },
      );
    },

    async batch(id, requests) {
      const response = (await request(
        "POST",
        `${SHEETS_API}/${encodeURIComponent(id)}:batchUpdate`,
        { requests },
      )) as BatchUpdateResponse;
      return response.replies ?? [];
    },
  };
}
