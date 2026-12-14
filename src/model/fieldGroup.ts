import type { Field, Group, Workspace } from "./types";

/**
 * Groups derived from a dropdown People field have no WMT Groups row. A graph node for one
 * stores `field-group:["<field>","<value>"]` in "Person or Group ID", which names the field
 * and value in the sheet and never collides with a UUID.
 */
const PREFIX = "field-group:";

export function fieldGroupId(field: string, value: string): string {
  return PREFIX + JSON.stringify([field, value]);
}

export function parseFieldGroupId(id: string): { field: string; value: string } | null {
  if (!id.startsWith(PREFIX)) return null;
  try {
    const parsed: unknown = JSON.parse(id.slice(PREFIX.length));
    if (
      Array.isArray(parsed) &&
      parsed.length === 2 &&
      typeof parsed[0] === "string" &&
      typeof parsed[1] === "string" &&
      parsed[0].trim() !== "" &&
      parsed[1].trim() !== ""
    )
      return { field: parsed[0], value: parsed[1] };
  } catch {
    // Not JSON: not a field group.
  }
  return null;
}

export function fieldGroupName(field: string, value: string): string {
  return `${field}: ${value}`;
}

/** True when the ID names a value of an existing People field. */
export function isFieldGroupId(fields: readonly Field[], id: string): boolean {
  const parsed = parseFieldGroupId(id);
  return parsed !== null && fields.some((field) => field.header === parsed.field);
}

/** A field group shaped like a saved group, for graph nodes and name copies. */
export function fieldGroupSubject(workspace: Workspace, id: string): Group | null {
  if (!isFieldGroupId(workspace.contactFields, id)) return null;
  const { field, value } = parseFieldGroupId(id)!;
  return { id, row: 0, name: fieldGroupName(field, value), typeId: "", deleted: false };
}
