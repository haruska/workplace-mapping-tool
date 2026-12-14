import type { Grid, GroupType, Issue, Settings, Shape } from "./types";

const TAB_KEYS = ["groups", "graphs", "nodes", "edges", "logs"] as const;
const SHAPES: Record<string, true> = { rectangle: true, ellipse: true, diamond: true };

export function serializeSettings(settings: Settings): Grid {
  const grid: Grid = [
    ["formatVersion", "1"],
    ["contactSheetId", String(settings.contactSheetId)],
    ...TAB_KEYS.map((tab): string[] => [`tab.${tab}`, String(settings.tabs[tab])]),
    ["contact.name", settings.mapping.name],
  ];
  if (settings.mapping.email !== undefined) {
    grid.push(["contact.email", settings.mapping.email]);
  }
  if (settings.mapping.phone !== undefined) {
    grid.push(["contact.phone", settings.mapping.phone]);
  }
  for (const header of settings.multiselectColumns) {
    grid.push(["multiselectColumn", header]);
    for (const option of settings.multiselectOptions?.[header] ?? [])
      grid.push(["multiselectOption", header, option]);
  }
  for (const groupType of settings.groupTypes) {
    grid.push(["groupType", groupType.id, groupType.name, groupType.shape]);
  }
  for (const id of settings.tagFallbacks ?? []) {
    grid.push(["tagFallback", id]);
  }
  for (const header of settings.groupingOff ?? []) {
    grid.push(["groupingField", header, "off"]);
  }
  return grid;
}

interface SettingRow {
  key: string;
  values: string[];
  row: number;
}

function settingsIssue(row: number, message: string): Issue {
  return { kind: "malformed-row", tab: "WMT Settings", row, message };
}

export function parseSettings(grid: Grid): Settings | Issue {
  const rows: SettingRow[] = [];
  for (const [index, line] of grid.entries()) {
    const key = (line[0] ?? "").trim();
    if (!key) continue;
    rows.push({ key, values: line.slice(1).map((value) => value.trim()), row: index + 1 });
  }

  const first = (key: string): SettingRow | undefined => rows.find((row) => row.key === key);
  const all = (key: string): SettingRow[] => rows.filter((row) => row.key === key);

  const version = first("formatVersion");
  if (!version || version.values[0] !== "1") {
    return settingsIssue(version?.row ?? 1, 'Expected WMT Settings row "formatVersion" with value 1.');
  }

  const readNumber = (key: string): number | Issue => {
    const setting = first(key);
    const parsed = Number(setting?.values[0]);
    if (!setting || setting.values[0] === "" || !Number.isInteger(parsed) || parsed < 0) {
      return settingsIssue(setting?.row ?? 1, `Expected WMT Settings row "${key}" with a sheet ID.`);
    }
    return parsed;
  };

  const contactSheetId = readNumber("contactSheetId");
  if (typeof contactSheetId !== "number") return contactSheetId;

  const tabs = {} as Settings["tabs"];
  for (const tab of TAB_KEYS) {
    const sheetId = readNumber(`tab.${tab}`);
    if (typeof sheetId !== "number") return sheetId;
    tabs[tab] = sheetId;
  }

  const name = first("contact.name")?.values[0] ?? "";
  if (!name) {
    return settingsIssue(first("contact.name")?.row ?? 1, 'Expected WMT Settings row "contact.name".');
  }

  const groupTypes: GroupType[] = [];
  for (const row of all("groupType")) {
    const [id, typeName, rawShape] = row.values;
    if (!id || !typeName) {
      return settingsIssue(row.row, "A groupType row needs an ID and a name.");
    }
    const shape = rawShape && SHAPES[rawShape] === true ? (rawShape as Shape) : "rectangle";
    groupTypes.push({ id, name: typeName, shape });
  }

  const email = first("contact.email")?.values[0];
  const phone = first("contact.phone")?.values[0];

  const tagFallbacks = all("tagFallback")
    .map((row) => row.values[0] ?? "")
    .filter((id) => id !== "");

  // Append-only: the last row for a field decides whether it is a grouping field.
  const grouping = new Map<string, boolean>();
  for (const row of all("groupingField")) {
    const [header, state] = row.values;
    if (header) grouping.set(header, state !== "off");
  }
  const groupingOff = [...grouping].filter(([, on]) => !on).map(([header]) => header);

  const multiselectOptions: Record<string, string[]> = {};
  for (const row of all("multiselectOption")) {
    const [header, option] = row.values;
    if (!header || !option) continue;
    (multiselectOptions[header] ??= []).push(option);
  }

  return {
    formatVersion: 1,
    contactSheetId,
    tabs,
    mapping: {
      name,
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
    },
    groupTypes,
    multiselectColumns: all("multiselectColumn")
      .map((row) => row.values[0] ?? "")
      .filter((header) => header !== ""),
    ...(Object.keys(multiselectOptions).length ? { multiselectOptions } : {}),
    ...(tagFallbacks.length ? { tagFallbacks } : {}),
    ...(groupingOff.length ? { groupingOff } : {}),
  };
}
