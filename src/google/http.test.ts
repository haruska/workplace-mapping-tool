import { describe, expect, it, vi } from "vitest";
import { createHttpApi } from "./http";

const ALLOWED_HOSTS: Record<string, true> = {
  "www.googleapis.com": true,
  "sheets.googleapis.com": true,
  "content.googleapis.com": true,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function googleResponse(url: string): Response {
  const path = new URL(url).pathname;
  if (path.includes("/about")) {
    return json({ user: { displayName: "Ada", emailAddress: "ada@example.com" } });
  }
  if (path.includes("/revisions")) {
    return json({ revisions: [] });
  }
  if (path.startsWith("/drive/v3/files/")) {
    return json({ name: "Workplace", canEdit: true, version: "7" });
  }
  if (path.endsWith("/values:batchGet")) {
    return json({ valueRanges: [] });
  }
  if (path.endsWith("/developerMetadata:search")) {
    return json({ matchedDeveloperMetadata: [] });
  }
  if (path.endsWith("/values:batchUpdate") || path.endsWith("/values:batchUpdateByDataFilter")) {
    return json({ spreadsheetId: "sheet-1", totalUpdatedCells: 1 });
  }
  if (path.endsWith("/values:batchClearByDataFilter")) {
    return json({ spreadsheetId: "sheet-1" });
  }
  if (path.includes(":append")) {
    return json({ spreadsheetId: "sheet-1" });
  }
  if (path.endsWith(":batchUpdate")) {
    return json({ spreadsheetId: "sheet-1", replies: [] });
  }
  return json({ sheets: [] });
}

describe("createHttpApi", () => {
  it("retriesOn429ThenSucceeds", async () => {
    const sleeps: number[] = [];
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ error: { code: 429, message: "Quota exceeded" } }, 429))
      .mockResolvedValueOnce(json({ spreadsheetId: "sheet-1" }));
    const api = createHttpApi(async () => "token", {
      fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    await api.write("sheet-1", [{ range: "'People'!A2", values: [["Ann"]] }], "RAW");

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(sleeps).toEqual([2000]);
  });

  it("gives up after five attempts when 429 persists", async () => {
    const sleeps: number[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      json({ error: { code: 429, message: "Quota exceeded" } }, 429),
    );
    const api = createHttpApi(async () => "token", {
      fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    await expect(api.read("sheet-1", ["'People'!A1:B2"])).rejects.toMatchObject({ status: 429 });

    expect(fetch).toHaveBeenCalledTimes(5);
    expect(sleeps).toEqual([2000, 4000, 8000, 16000]);
  });

  it("refreshesTokenOnceOn401", async () => {
    const getToken = vi.fn(async () => (getToken.mock.calls.length === 1 ? "stale" : "fresh"));
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ error: { code: 401, message: "Invalid credentials" } }, 401))
      .mockResolvedValueOnce(json({ name: "Workplace", capabilities: { canEdit: true } }));
    const onUnauthorized = vi.fn();
    const api = createHttpApi(getToken, { fetch, sleep: async () => {}, onUnauthorized });

    await expect(api.file("sheet-1")).resolves.toEqual({ name: "Workplace", canEdit: true });

    expect(getToken).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenLastCalledWith(true);
    const headers = new Headers(fetch.mock.calls[1]?.[1]?.headers);
    expect(headers.get("authorization")).toBe("Bearer fresh");
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("retries a second 401 only with the one refresh, then signals reauthorization", async () => {
    const getToken = vi.fn(async (forceRefresh?: boolean) =>
      forceRefresh ? "retry-token" : "initial-token",
    );
    const onUnauthorized = vi.fn();
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      json({ error: { code: 401, message: "Invalid credentials" } }, 401),
    );
    const api = createHttpApi(getToken, { fetch, sleep: async () => {}, onUnauthorized });

    await expect(api.file("sheet-1")).rejects.toMatchObject({ status: 401 });

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenCalledTimes(2);
    expect(getToken).toHaveBeenLastCalledWith(true);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith("retry-token");
  });

  it("requestsOnlyGoogleHosts", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => googleResponse(String(input)));
    const api = createHttpApi(async () => "token", { fetch, sleep: async () => {} });

    await api.file("sheet-1");
    await api.changeMarker("sheet-1");
    await api.me();
    await api.sheets("sheet-1");
    await api.columns("sheet-1", 1, 0);
    await api.read("sheet-1", ["'People'!A1:B2"]);
    await api.write("sheet-1", [{ range: "'People'!A2", values: [["Ann"]] }], "RAW");
    await api.append("sheet-1", "'People'!A1", [["Zed"]], "RAW");
    await api.tags("sheet-1", 1, "wmt-id");
    await api.writeByTag("sheet-1", "wmt-id", "id-ann", [["Ann"]], "RAW");
    await api.clearByTag("sheet-1", "wmt-id", "id-ann");
    await api.writeByMetadataIds("sheet-1", [{ metadataId: 7, columns: [["Ann"]] }], "RAW");
    await api.clearByMetadataIds("sheet-1", [7]);
    await api.batch("sheet-1", []);

    expect(fetch).toHaveBeenCalledTimes(13);
    for (const [url] of fetch.mock.calls) {
      expect(ALLOWED_HOSTS[new URL(String(url)).hostname]).toBe(true);
    }
  });

  it("writeByTagSendsColumnMajor", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => json({ spreadsheetId: "sheet-1" }));
    const api = createHttpApi(async () => "token", { fetch, sleep: async () => {} });
    const columns = [["Ann"], ["ann@example.com"]];

    await api.writeByTag("sheet-1", "wmt-id", "id-ann", columns, "RAW");

    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toContain("/values:batchUpdateByDataFilter");
    const body = JSON.parse(String(init?.body));
    expect(body.valueInputOption).toBe("RAW");
    expect(body.data).toHaveLength(1);
    expect(body.data[0].majorDimension).toBe("COLUMNS");
    expect(body.data[0].values).toEqual(columns);
    expect(body.data[0].dataFilter).toEqual({
      developerMetadataLookup: {
        metadataKey: "wmt-id",
        metadataValue: "id-ann",
        locationType: "ROW",
      },
    });
  });

  it("columnsReadFormulaFlagFromTypedGrid", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ sheets: [{ properties: { sheetId: 7, title: "People" } }] }))
      .mockResolvedValueOnce(
        json({
          sheets: [
            {
              data: [
                {
                  rowData: [
                    {
                      values: [
                        {
                          userEnteredValue: { stringValue: "=pending" },
                          formattedValue: "=pending",
                        },
                        {
                          userEnteredValue: { formulaValue: "=pending" },
                          formattedValue: "=pending",
                        },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        }),
      );
    const api = createHttpApi(async () => "token", { fetch, sleep: async () => {} });

    const columns = await api.columns("sheet-1", 7, 2);

    expect(columns[0].formulas).toEqual([false]);
    expect(columns[1].formulas).toEqual([true]);
    expect(String(fetch.mock.calls[1]?.[0])).toContain("includeGridData=true");
  });

  it("changeMarkerUsesNewestRevision", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      json({
        revisions: [
          { id: "1", modifiedTime: "2026-12-08T04:38:57.518Z" },
          { id: "56", modifiedTime: "2026-12-09T22:41:07.951Z" },
        ],
      }),
    );
    const api = createHttpApi(async () => "token", { fetch, sleep: async () => {} });

    expect(await api.changeMarker("sheet-1")).toBe("56");
    expect(String(fetch.mock.calls[0]?.[0])).toContain("/revisions");
  });

  it("changeMarkerFollowsRevisionPages", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        json({
          revisions: [{ id: "1", modifiedTime: "2026-12-08T04:38:57.518Z" }],
          nextPageToken: "page-2",
        }),
      )
      .mockResolvedValueOnce(
        json({ revisions: [{ id: "56", modifiedTime: "2026-12-09T22:41:07.951Z" }] }),
      );
    const api = createHttpApi(async () => "token", { fetch, sleep: async () => {} });

    expect(await api.changeMarker("sheet-1")).toBe("56");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(String(fetch.mock.calls[1]?.[0])).toContain("pageToken=page-2");
  });

  it("changeMarkerFallsBackToVersionAndModifiedTimeWhenRevisionsAreForbidden", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json({ error: { code: 403, message: "No revision access" } }, 403))
      .mockResolvedValueOnce(
        json({ version: "23", modifiedTime: "2026-12-09T22:41:08.020Z" }),
      );
    const api = createHttpApi(async () => "token", { fetch, sleep: async () => {} });

    expect(await api.changeMarker("sheet-1")).toBe("23:2026-12-09T22:41:08.020Z");
    expect(String(fetch.mock.calls[1]?.[0])).toContain("modifiedTime");
  });
});

it("discovers the settings marker on a renamed sheet", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({sheets: [{
    properties: {sheetId: 7, title: "Renamed", hidden: true},
    developerMetadata: [{metadataKey: "wmt-settings", visibility: "DOCUMENT"}],
  }]}));
  const api = createHttpApi(async () => "token", {fetch});
  expect(await api.sheets("workbook")).toEqual([{sheetId: 7, title: "Renamed", hidden: true, metadataKeys: ["wmt-settings"]}]);
  expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get("fields")).toContain("developerMetadata");
});

it("reads the row by metadata ID rather than by position", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({valueRanges: [{valueRange: {values: [["Ada", "night"]]}, dataFilters: [{developerMetadataLookup: {metadataId: 27}}]}]}));
  const api = createHttpApi(async () => "token", {fetch});
  expect((await api.readByTag("workbook", [27])).get(27)).toEqual(["Ada", "night"]);
  const [url, init] = fetch.mock.calls[0];
  expect(String(url)).toContain("/values:batchGetByDataFilter");
  expect(JSON.parse(String(init?.body)).dataFilters).toEqual([{developerMetadataLookup: {metadataId: 27, locationType: "ROW"}}]);
});

it("discovers sheets and row tags with one spreadsheet read", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    json({
      sheets: [
        {
          properties: { sheetId: 4, title: "Contacts", hidden: false },
          developerMetadata: [{ metadataKey: "wmt-settings", visibility: "DOCUMENT" }],
          data: [
            {
              startRow: 0,
              rowMetadata: [
                {},
                {
                  developerMetadata: [
                    { metadataId: 9, metadataKey: "wmt-id", metadataValue: "id-1" },
                    { metadataId: 10, metadataKey: "other", metadataValue: "x" },
                  ],
                },
              ],
            },
          ],
        },
      ],
    }),
  );
  const api = createHttpApi(async () => "token", { fetch });
  const found = await api.discover("workbook", "wmt-id");
  expect(found.sheets).toEqual([
    { sheetId: 4, title: "Contacts", hidden: false, metadataKeys: ["wmt-settings"] },
  ]);
  expect(found.tags).toEqual({ 4: [{ metadataId: 9, value: "id-1", row: 2 }] });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(new URL(String(fetch.mock.calls[0][0])).searchParams.get("fields")).toContain(
    "rowMetadata",
  );
});

it("reads column info for several ranges with one spreadsheet read", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () =>
    json({
      sheets: [
        {
          properties: { title: "A" },
          data: [{ rowData: [{ values: [{ userEnteredValue: { formulaValue: "=1" } }] }] }],
        },
        {
          properties: { title: "B's" },
          data: [
            { rowData: [{ values: [{}, { dataValidation: { condition: { type: "ONE_OF_LIST" } } }] }] },
          ],
        },
      ],
    }),
  );
  const api = createHttpApi(async () => "token", { fetch });
  const [b, a] = await api.grid("workbook", ["'B''s'!A2:ZZZ", "'A'!A2:ZZZ"]);
  expect(b[1].validation).toEqual({ condition: { type: "ONE_OF_LIST" } });
  expect(a[0].formulas).toEqual([true]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("writes and clears the exact metadata id, never a duplicate value", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({}));
  const api = createHttpApi(async () => "token", { fetch });
  await api.writeByMetadataIds(
    "workbook",
    [{ metadataId: 27, columns: [["Ann"]] }],
    "RAW",
  );
  await api.clearByMetadataIds("workbook", [27, 31]);
  const [write, clear] = fetch.mock.calls.map(
    ([, init]) => JSON.parse(String(init?.body)),
  );
  expect(write.data[0].dataFilter).toEqual({
    developerMetadataLookup: { metadataId: 27, locationType: "ROW" },
  });
  expect(clear.dataFilters).toEqual([
    { developerMetadataLookup: { metadataId: 27, locationType: "ROW" } },
    { developerMetadataLookup: { metadataId: 31, locationType: "ROW" } },
  ]);
});

it("writes and clears several tagged rows with one request each", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => json({}));
  const api = createHttpApi(async () => "token", { fetch });
  await api.writeByTags(
    "workbook",
    "k",
    [
      { value: "a", columns: [["1"]] },
      { value: "b", columns: [[null], ["2"]] },
    ],
    "RAW",
  );
  await api.clearByTags("workbook", "k", ["a", "b"]);
  const [write, clear] = fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
  expect(write.data.map((entry: { dataFilter: unknown }) => entry.dataFilter)).toEqual([
    { developerMetadataLookup: { metadataKey: "k", metadataValue: "a", locationType: "ROW" } },
    { developerMetadataLookup: { metadataKey: "k", metadataValue: "b", locationType: "ROW" } },
  ]);
  expect(clear.dataFilters).toHaveLength(2);
});

it("createsSpreadsheetWithHeaderRow", async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json({ spreadsheetId: "new-sheet", sheets: [{ properties: { sheetId: 42 } }] }));
  const api = createHttpApi(async () => "token", { fetch });

  await expect(api.createSpreadsheet("Workplace map", "Contacts", ["Name", "Email", "Phone"])).resolves.toEqual({
    id: "new-sheet",
    sheetId: 42,
  });

  const [url, init] = fetch.mock.calls[0];
  const parsed = new URL(String(url));
  expect(init?.method).toBe("POST");
  expect(parsed.origin + parsed.pathname).toBe("https://sheets.googleapis.com/v4/spreadsheets");
  const body = JSON.parse(String(init?.body));
  expect(body.properties.title).toBe("Workplace map");
  expect(body.sheets[0].properties.title).toBe("Contacts");
  expect(body.sheets[0].data[0].rowData[0].values.map((cell: { userEnteredValue: { stringValue: string } }) => cell.userEnteredValue.stringValue))
    .toEqual(["Name", "Email", "Phone"]);
});
