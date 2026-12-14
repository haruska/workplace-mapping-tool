import { FakeGoogle } from "../google/fake";
import { loadWorkbook, setupWorkbook } from "./connect";

export const file = "workbook";
export const alice = "00000000-0000-4000-8000-000000000001";
export const bob = "00000000-0000-4000-8000-000000000002";
export function workbook(
  rows = [
    ["Zoe", "z@example.test"],
    ["Ada", "a@example.test"],
  ],
) {
  return new FakeGoogle({
    files: [
      {
        id: file,
        sheets: [
          {
            sheetId: 1,
            title: "Team's Contacts",
            grid: [["Name", "Email"], ...rows],
          },
        ],
      },
    ],
  });
}
export async function ready(api: FakeGoogle) {
  const result = await loadWorkbook(api, file);
  if (result.kind !== "ready")
    throw new Error("Expected a configured workbook");
  return result.workspace;
}
export async function configured(api = workbook()) {
  await setupWorkbook(api, file, {
    sheetId: 1,
    mapping: { name: "Name", email: "Email" },
  });
  return ready(api);
}

const SHEETS_READS = new Set([
  "sheets",
  "read",
  "tags",
  "columns",
  "readByTag",
  "discover",
  "grid",
]);
export function sheetsReads(api: FakeGoogle) {
  return api.calls.filter((call) => SHEETS_READS.has(call)).length;
}
export function callsTo(api: FakeGoogle, name: string) {
  return api.calls.filter((call) => call === name).length;
}
