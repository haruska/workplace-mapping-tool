// Pure CSV import planning: previews the rows an import would create or update.

import { ASSESSMENT_LABELS, relationships } from "../graph/appearance";
import { TAB_HEADERS } from "../model/parse";
import type { Edge, Field, FieldType, Person, Workspace } from "../model/types";
import type { ImportStep, LogDraft } from "../sync/store";
import type { Values } from "../sync/write";

export type ImportKind = "people" | "logs" | "edges";

export type ImportField =
  | "name"
  | "email"
  | "phone"
  | "person"
  | "date"
  | "organizer"
  | "notes"
  | "assessment"
  | "personEmail"
  | "from"
  | "to"
  | "relationship"
  | "style"
  | "direction";

/** Field kinds an import can create as a new column. */
export type NewFieldType = Extract<FieldType, "text" | "numeric" | "date">;

export type ColumnTarget =
  | { type: "ignore" }
  | { type: "field"; name: ImportField }
  | { type: "column"; header: string }
  | { type: "newColumn"; header: string; fieldType: NewFieldType };

export interface RowError {
  row: number;
  message: string;
}

export interface ImportSummary {
  peopleCreated: number;
  peopleUpdated: number;
  logsCreated: number;
  nodesCreated: number;
  edgesCreated: number;
  fieldsCreated: number;
}

export interface ImportPlan {
  kind: ImportKind;
  creates: number;
  updates: number;
  errors: RowError[];
  /** Rows that import, but not quite as written (for example an unknown relationship). */
  warnings: RowError[];
  apply: ImportStep[];
  summary: ImportSummary;
  /** A short human description of each row the import will create or update. */
  proposed: string[];
}

export const kindFields: Record<
  ImportKind,
  ReadonlyArray<{ name: ImportField; label: string }>
> = {
  people: [
    { name: "name", label: "Name" },
    { name: "email", label: "Email" },
    { name: "phone", label: "Phone" },
  ],
  logs: [
    { name: "person", label: "Person (name or email)" },
    { name: "date", label: "Date" },
    { name: "organizer", label: "Organizer" },
    { name: "notes", label: "Notes" },
    { name: "assessment", label: "Assessment" },
    { name: "personEmail", label: "Person email" },
  ],
  edges: [
    { name: "from", label: "From" },
    { name: "to", label: "To" },
    { name: "relationship", label: "Relationship" },
    { name: "style", label: "Style (legacy)" },
    { name: "direction", label: "Direction" },
  ],
};

const requiredFields: Record<ImportKind, ImportField[]> = {
  people: ["name"],
  logs: ["person", "date"],
  edges: ["from", "to"],
};

const synonyms: Record<ImportKind, Record<string, ImportField>> = {
  people: {
    fullname: "name",
    emailaddress: "email",
    phonenumber: "phone",
    cell: "phone",
    mobile: "phone",
  },
  logs: {
    coworker: "person",
    worker: "person",
    employee: "person",
    by: "organizer",
    contactedby: "organizer",
    when: "date",
    note: "notes",
    comments: "notes",
    rating: "assessment",
    score: "assessment",
    email: "personEmail",
  },
  edges: {
    from: "from",
    source: "from",
    persona: "from",
    to: "to",
    target: "to",
    personb: "to",
    type: "relationship",
    relationship: "relationship",
    relation: "relationship",
    style: "style",
    direction: "direction",
  },
};

function normalizeHeader(header: string) {
  return header
    .split("")
    .filter((character) => /[\p{L}\p{N}]/u.test(character))
    .join("")
    .toLowerCase();
}

export function importableFields(kind: ImportKind, ws: Workspace): Field[] {
  if (kind === "people") {
    const reserved = new Set([
      "WMT ID",
      ...Object.values(ws.settings.mapping),
    ]);
    return ws.contactFields.filter((field) => !reserved.has(field.header));
  }
  if (kind === "logs")
    return ws.logFields.filter(
      (field) => !TAB_HEADERS.logs.includes(field.header),
    );
  return [];
}

/** Suggest one target per header, preferring the kind's own fields. */
export function suggestColumns(
  kind: ImportKind,
  headers: string[],
  ws: Workspace,
): ColumnTarget[] {
  const assignedFields = new Set<ImportField>();
  const assignedColumns = new Set<string>();
  const assignedNew = new Set<string>();
  const available = importableFields(kind, ws);
  return headers.map((header) => {
    if (header.trim() === "") return { type: "ignore" };
    const normalized = normalizeHeader(header);
    const field = kindFields[kind].find(
      ({ name }) =>
        normalizeHeader(name) === normalized || synonyms[kind][normalized] === name,
    );
    if (field) {
      if (assignedFields.has(field.name)) return { type: "ignore" };
      assignedFields.add(field.name);
      return { type: "field", name: field.name };
    }
    const candidates = available.filter(
      (candidate) =>
        candidate.header.trim() === header.trim() ||
        normalizeHeader(candidate.header) === normalized,
    );
    const existing = candidates.find(
      (candidate) => !assignedColumns.has(candidate.header),
    );
    if (existing) {
      assignedColumns.add(existing.header);
      return { type: "column", header: existing.header };
    }
    if (candidates.length > 0) return { type: "ignore" };
    if (kind !== "edges" && !assignedNew.has(normalized)) {
      assignedNew.add(normalized);
      return { type: "newColumn", header: header.trim(), fieldType: "text" };
    }
    return { type: "ignore" };
  });
}

/** The first non-empty trimmed cells of a column. */
export function columnSamples(
  table: { rows: string[][] },
  column: number,
  count = 3,
): string[] {
  const samples: string[] = [];
  for (const row of table.rows) {
    const cell = row[column]?.trim() ?? "";
    if (!cell) continue;
    samples.push(cell);
    if (samples.length === count) break;
  }
  return samples;
}

export function targetKey(target: ColumnTarget): string {
  switch (target.type) {
    case "ignore":
      return "ignore";
    case "field":
      return `field:${target.name}`;
    case "column":
      return `column:${target.header}`;
    case "newColumn":
      return "new";
  }
}

export function targetFromKey(key: string, header: string): ColumnTarget {
  if (key === "new")
    return {
      type: "newColumn",
      header: header.trim(),
      fieldType: "text",
    };
  if (key.startsWith("field:"))
    return { type: "field", name: key.slice("field:".length) as ImportField };
  if (key.startsWith("column:"))
    return { type: "column", header: key.slice("column:".length) };
  return { type: "ignore" };
}

interface CustomColumn {
  column: number;
  header: string;
  fieldType: FieldType;
  options: string[];
  optionsFromRange: boolean;
  created: boolean;
}

function customColumns(
  kind: ImportKind,
  columns: ColumnTarget[],
  ws: Workspace,
): CustomColumn[] {
  const custom: CustomColumn[] = [];
  for (const [column, target] of columns.entries()) {
    if (kind === "edges" && (target.type === "column" || target.type === "newColumn"))
      throw new Error("connections cannot import fields");
    if (target.type === "column") {
      const fields = kind === "people" ? ws.contactFields : ws.logFields;
      const field = fields.find((candidate) => candidate.header === target.header);
      if (!field) throw new Error(`unknown field: ${target.header}`);
      if (custom.some((entry) => entry.header === field.header))
        throw new Error(`field mapped twice: ${field.header}`);
      custom.push({
        column,
        header: field.header,
        fieldType: field.type,
        options: field.options,
        optionsFromRange: field.optionsFromRange,
        created: false,
      });
    } else if (target.type === "newColumn") {
      if (kind === "edges") throw new Error("connections cannot import fields");
      const header = target.header.trim();
      if (!header) throw new Error("new field needs a name");
      const reserved = kind === "people" ? ["WMT ID"] : TAB_HEADERS.logs;
      if (reserved.includes(header))
        throw new Error(`field already exists: ${header}`);
      const fields = kind === "people" ? ws.contactFields : ws.logFields;
      const collision = fields.find(
        (field) =>
          field.header === header ||
          normalizeHeader(field.header) === normalizeHeader(header),
      );
      if (collision) throw new Error(`field already exists: ${header}`);
      if (custom.some((entry) => normalizeHeader(entry.header) === normalizeHeader(header)))
        throw new Error(`new field mapped twice: ${header}`);
      custom.push({
        column,
        header,
        fieldType: target.fieldType,
        options: [],
        optionsFromRange: false,
        created: true,
      });
    }
  }
  return custom;
}

const MAX_DROPDOWN_OPTIONS = 12;

/**
 * A new People column whose values repeat among a few choices, such as
 * Department or Shift, becomes a dropdown field so it forms groups.
 */
function inferDropdowns(custom: CustomColumn[], rows: string[][]) {
  for (const column of custom) {
    if (!column.created || column.fieldType !== "text") continue;
    const cells = rows.map((row) => row[column.column]?.trim() ?? "").filter(Boolean);
    const options = [...new Set(cells)];
    if (options.length === 0 || options.length > MAX_DROPDOWN_OPTIONS || options.length === cells.length) continue;
    column.fieldType = "select";
    column.options = options;
  }
}

function fieldColumn(columns: ColumnTarget[], name: ImportField) {
  return columns.findIndex(
    (target) => target.type === "field" && target.name === name,
  );
}

function validatePlan(
  ws: Workspace,
  kind: ImportKind,
  headers: string[],
  columns: ColumnTarget[],
  graphId: string | undefined,
) {
  if (columns.length !== headers.length)
    throw new Error("column mapping count does not match headers");
  const mapped = new Set<ImportField>();
  const allowed = new Set(kindFields[kind].map(({ name }) => name));
  for (const target of columns) {
    if (target.type !== "field") continue;
    if (!allowed.has(target.name))
      throw new Error(`unknown import field: ${target.name}`);
    if (mapped.has(target.name))
      throw new Error(`field mapped twice: ${target.name}`);
    mapped.add(target.name);
  }
  for (const required of requiredFields[kind])
    if (!mapped.has(required))
      throw new Error(`required field is not mapped: ${required}`);
  if (kind === "people") {
    const { mapping } = ws.settings;
    if (mapped.has("email") && !mapping.email)
      throw new Error("the contact sheet has no email column to update");
    if (mapped.has("phone") && !mapping.phone)
      throw new Error("the contact sheet has no phone column to update");
  }
  if (kind === "edges") {
    if (!graphId) throw new Error("choose a graph for the imported connections");
    if (!ws.graphs.some((graph) => graph.id === graphId && !graph.deleted))
      throw new Error(`graph not found: ${graphId}`);
  }
  return customColumns(kind, columns, ws);
}

function parseNumber(cell: string): number | null {
  const cleaned = cell.replace(/[,$%\s]/g, "");
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function digits(value: string, min: number, max: number): number | null {
  if (value.length < min || value.length > max || !/^\d+$/.test(value)) return null;
  return Number(value);
}

/** Accept the desktop parser's `YYYY-MM-DD` and `M/D/YYYY` forms, returning ISO. */
export function parseDate(cell: string): string | null {
  const trimmed = cell.trim();
  let year: number | null;
  let month: number | null;
  let day: number | null;
  if (trimmed.includes("/")) {
    const parts = trimmed.split("/");
    if (parts.length !== 3) return null;
    month = digits(parts[0], 1, 2);
    day = digits(parts[1], 1, 2);
    year =
      parts[2].length === 2
        ? digits(parts[2], 2, 2)
        : digits(parts[2], 4, 4);
    if (year !== null && parts[2].length === 2) year += 2000;
  } else {
    const parts = trimmed.split("-");
    if (parts.length !== 3) return null;
    year = digits(parts[0], 4, 4);
    month = digits(parts[1], 2, 2);
    day = digits(parts[2], 2, 2);
  }
  if (year === null || month === null || day === null) return null;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days =
    month === 2
      ? 28 + Number(leap)
      : [4, 6, 9, 11].includes(month)
        ? 30
        : [1, 3, 5, 7, 8, 10, 12].includes(month)
          ? 31
          : 0;
  if (day < 1 || day > days) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function customValues(
  custom: CustomColumn[],
  row: string[],
): { values: Values; error?: string } {
  const values: Values = {};
  for (const column of custom) {
    const cell = row[column.column] ?? "";
    const trimmed = cell.trim();
    if (!trimmed) continue;
    if (column.fieldType === "text") {
      values[column.header] = cell;
    } else if (column.fieldType === "numeric") {
      if (parseNumber(trimmed) === null)
        return { values, error: `invalid number: ${trimmed}` };
      values[column.header] = trimmed;
    } else if (column.fieldType === "date") {
      const date = parseDate(trimmed);
      if (date === null)
        return { values, error: `invalid date: ${trimmed}` };
      values[column.header] = date;
    } else {
      const names =
        column.fieldType === "multiselect"
          ? trimmed.split(",").map((name) => name.trim()).filter(Boolean)
          : [trimmed];
      if (column.options.length > 0 && !column.optionsFromRange) {
        const unknown = names.find((name) => !column.options.includes(name));
        if (unknown) return { values, error: `unknown option: ${unknown}` };
      }
      values[column.header] =
        column.fieldType === "multiselect" ? names.join(", ") : trimmed;
    }
  }
  return { values };
}

const emailKey = (value: string) => value.trim().toLowerCase();
const nameKey = (value: string) =>
  value.split(/\s+/).filter(Boolean).join(" ").toLowerCase();

type Resolve =
  | { kind: "found"; id: string }
  | { kind: "missing" }
  | { kind: "ambiguous" };

interface PersonIndex {
  byId: Map<string, Person>;
  emails: Map<string, Set<string>>;
  names: Map<string, Set<string>>;
  createdValues: Map<string, Values>;
}

function personEmail(ws: Workspace, person: Person): string {
  return (
    person.email?.trim() ||
    (ws.settings.mapping.email
      ? (person.values[ws.settings.mapping.email] ?? "").trim()
      : "")
  );
}

function removeIndexedPerson(index: PersonIndex, ws: Workspace, id: string) {
  const person = index.byId.get(id);
  if (!person) return;
  const email = emailKey(personEmail(ws, person));
  const emailIds = index.emails.get(email);
  emailIds?.delete(id);
  if (emailIds?.size === 0) index.emails.delete(email);
  const name = nameKey(person.name);
  const nameIds = index.names.get(name);
  nameIds?.delete(id);
  if (nameIds?.size === 0) index.names.delete(name);
  index.byId.delete(id);
}

function insertIndexedPerson(index: PersonIndex, ws: Workspace, person: Person) {
  index.byId.set(person.id, person);
  const name = nameKey(person.name);
  index.names.set(name, (index.names.get(name) ?? new Set()).add(person.id));
  const email = emailKey(personEmail(ws, person));
  if (email)
    index.emails.set(email, (index.emails.get(email) ?? new Set()).add(person.id));
}

function createPersonIndex(ws: Workspace): PersonIndex {
  const index: PersonIndex = {
    byId: new Map(),
    emails: new Map(),
    names: new Map(),
    createdValues: new Map(),
  };
  for (const person of ws.people)
    if (!person.id.startsWith("untagged:"))
      insertIndexedPerson(index, ws, person);
  return index;
}

function bucket(ids: Set<string> | undefined): Resolve {
  if (!ids || ids.size === 0) return { kind: "missing" };
  if (ids.size > 1) return { kind: "ambiguous" };
  return { kind: "found", id: [...ids][0] };
}

function resolveEmail(
  index: PersonIndex,
  email: string,
  name: string,
): Resolve {
  const ids = index.emails.get(emailKey(email));
  if (!ids) return { kind: "missing" };
  if (ids.size === 1) return bucket(ids);
  const key = nameKey(name);
  const named = [...ids].filter(
    (id) => nameKey(index.byId.get(id)?.name ?? "") === key,
  );
  if (named.length === 1) return { kind: "found", id: named[0] };
  return { kind: "ambiguous" };
}

function resolveCell(index: PersonIndex, cell: string): Resolve {
  const email = emailKey(cell);
  if (email && index.emails.has(email)) return bucket(index.emails.get(email));
  return bucket(index.names.get(nameKey(cell)));
}

function resolvePersonRow(
  ws: Workspace,
  index: PersonIndex,
  name: string,
  email: string,
): Resolve {
  if (email) {
    const byEmail = resolveEmail(index, email, name);
    if (byEmail.kind !== "missing") return byEmail;
    // An unknown email may belong to a person entered by hand without one.
    const key = nameKey(name);
    const emailLess = [...(index.names.get(key) ?? [])].filter((id) => {
      const person = index.byId.get(id);
      return person !== undefined && personEmail(ws, person) === "";
    });
    return bucket(new Set(emailLess));
  }
  return bucket(index.names.get(nameKey(name)));
}

function identityValues(
  ws: Workspace,
  name: string,
  email: string,
  phone: string,
): Values {
  const values: Values = { [ws.settings.mapping.name]: name };
  if (email && ws.settings.mapping.email)
    values[ws.settings.mapping.email] = email;
  if (phone && ws.settings.mapping.phone)
    values[ws.settings.mapping.phone] = phone;
  return values;
}

function planPeople(
  ws: Workspace,
  table: { headers: string[]; rows: string[][] },
  columns: ColumnTarget[],
  custom: CustomColumn[],
  summary: ImportSummary,
): Omit<ImportPlan, "kind" | "summary" | "proposed" | "warnings"> & { warnings?: RowError[] } {
  const apply: ImportStep[] = [];
  const errors: RowError[] = [];
  const index = createPersonIndex(ws);
  const edits = new Map<string, Values>();
  const baselines = new Map<string, Values>();
  const updated = new Set<string>();
  const usedNewFields = new Set<string>();
  let creates = 0;
  const nameColumn = fieldColumn(columns, "name");
  const emailColumn = fieldColumn(columns, "email");
  const phoneColumn = fieldColumn(columns, "phone");

  const cellAt = (row: string[], column: number) =>
    column < 0 ? "" : (row[column] ?? "").trim();

  for (const [position, row] of table.rows.entries()) {
    if (row.every((cell) => cell.trim() === "")) continue;
    const rowNumber = position + 2;
    const name = cellAt(row, nameColumn);
    const email = cellAt(row, emailColumn);
    const phone = cellAt(row, phoneColumn);
    const resolved = resolvePersonRow(ws, index, name, email);
    if (resolved.kind === "ambiguous") {
      errors.push({
        row: rowNumber,
        message: `ambiguous person: ${email || name}`,
      });
      continue;
    }
    const customRow = customValues(custom, row);
    if (customRow.error) {
      errors.push({ row: rowNumber, message: customRow.error });
      continue;
    }

    if (resolved.kind === "missing") {
      if (!name) {
        errors.push({ row: rowNumber, message: "name is required" });
        continue;
      }
      const id = crypto.randomUUID();
      const values = {
        ...identityValues(ws, name, email, phone),
        ...customRow.values,
      };
      for (const column of custom)
        if (column.created && column.header in values)
          usedNewFields.add(column.header);
      apply.push({ kind: "addPerson", values });
      index.createdValues.set(id, values);
      insertIndexedPerson(index, ws, {
        id,
        row: 0,
        name,
        ...(email ? { email } : {}),
        ...(phone ? { phone } : {}),
        values,
      });
      creates += 1;
      continue;
    }

    const person = index.byId.get(resolved.id);
    if (!person) continue;
    const created = index.createdValues.get(person.id);
    const pending = created ?? edits.get(person.id) ?? {};
    const currentEmail = personEmail(ws, person);
    const changed: Values = {};
    const baseline = baselines.get(person.id) ?? {};
    const change = (header: string, value: string) => {
      changed[header] = value;
      // The preview's baseline is the cell's value at preview time; the write asserts it.
      if (!(header in baseline)) baseline[header] = person.values[header] ?? "";
      baselines.set(person.id, baseline);
    };
    if (name && name !== person.name)
      change(ws.settings.mapping.name, name);
    if (email && ws.settings.mapping.email && email !== currentEmail)
      change(ws.settings.mapping.email, email);
    const phoneHeader = ws.settings.mapping.phone;
    if (phone && phoneHeader && phone !== (person.phone ?? ""))
      change(phoneHeader, phone);
    for (const [header, value] of Object.entries(customRow.values))
      if ((pending[header] ?? person.values[header] ?? "") !== value)
        change(header, value);
    if (Object.keys(changed).length === 0) continue;
    const formula = Object.keys(changed).find(
      (header) =>
        ws.contactFields.find((field) => field.header === header)?.formula[
          person.row - 2
        ] === true,
    );
    if (formula) {
      errors.push({
        row: rowNumber,
        message: `${formula} is a formula and cannot be updated`,
      });
      continue;
    }
    for (const column of custom)
      if (column.created && column.header in changed)
        usedNewFields.add(column.header);

    if (created) Object.assign(created, changed);
    else {
      const target = edits.get(person.id) ?? {};
      Object.assign(target, changed);
      edits.set(person.id, target);
      updated.add(person.id);
    }
    if (changed[ws.settings.mapping.name] || changed[ws.settings.mapping.email ?? ""]) {
      removeIndexedPerson(index, ws, person.id);
      insertIndexedPerson(
        index,
        ws,
        {
          ...person,
          name: name || person.name,
          ...(email ? { email } : {}),
        },
      );
    }
  }

  for (const [id, values] of edits) {
    const expected = baselines.get(id);
    apply.push({
      kind: "editPerson",
      id,
      values,
      ...(expected ? { expected } : {}),
    });
  }
  summary.peopleCreated = creates;
  summary.peopleUpdated = updated.size;
  return {
    creates,
    updates: updated.size,
    errors,
    apply: withNewFields("contact", custom, usedNewFields, apply),
  };
}

function withNewFields(
  where: "contact" | "logs",
  custom: CustomColumn[],
  used: Set<string>,
  apply: ImportStep[],
): ImportStep[] {
  const created = custom
    .filter((column) => column.created && used.has(column.header))
    .map(
      (column): ImportStep => ({
        kind: "addField",
        where,
        header: column.header,
        type: column.fieldType,
        ...(column.options.length ? { options: column.options } : {}),
      }),
    );
  return [...created, ...apply];
}

/** A log is a duplicate only when its custom fields match too. */
function logKey(
  personId: string,
  date: string,
  organizerId: string | null,
  assessment: number | null,
  notes: string,
  values: Values,
) {
  return JSON.stringify([
    personId,
    date,
    organizerId,
    assessment,
    notes,
    Object.entries(values).sort(([left], [right]) => left.localeCompare(right)),
  ]);
}

function planLogs(
  ws: Workspace,
  table: { headers: string[]; rows: string[][] },
  columns: ColumnTarget[],
  custom: CustomColumn[],
  summary: ImportSummary,
): Omit<ImportPlan, "kind" | "summary" | "proposed" | "warnings"> & { warnings?: RowError[] } {
  const apply: ImportStep[] = [];
  const errors: RowError[] = [];
  const index = createPersonIndex(ws);
  const usedNewFields = new Set<string>();
  const livePeople = new Set(ws.people.map((person) => person.id));
  const seen = new Set(
    ws.logs
      .filter((log) => !log.deleted)
      .map((log) =>
        logKey(
          log.personId,
          log.date,
          log.organizerId && livePeople.has(log.organizerId)
            ? log.organizerId
            : null,
          log.assessment,
          log.notes,
          log.values,
        ),
      ),
  );
  let creates = 0;
  const personColumn = fieldColumn(columns, "person");
  const dateColumn = fieldColumn(columns, "date");
  const organizerColumn = fieldColumn(columns, "organizer");
  const notesColumn = fieldColumn(columns, "notes");
  const assessmentColumn = fieldColumn(columns, "assessment");
  const personEmailColumn = fieldColumn(columns, "personEmail");
  const cellAt = (row: string[], column: number) =>
    column < 0 ? "" : (row[column] ?? "").trim();

  for (const [position, row] of table.rows.entries()) {
    if (row.every((cell) => cell.trim() === "")) continue;
    const rowNumber = position + 2;
    const personCell = cellAt(row, personColumn);
    let personId: string | null = null;
    const personEmailCell = cellAt(row, personEmailColumn);
    if (personEmailCell) {
      const byEmail = resolveEmail(index, personEmailCell, personCell);
      if (byEmail.kind === "ambiguous") {
        errors.push({
          row: rowNumber,
          message: `ambiguous person email: ${personEmailCell}`,
        });
        continue;
      }
      if (byEmail.kind === "found") personId = byEmail.id;
    }
    if (personId === null) {
      if (!personCell) {
        errors.push({ row: rowNumber, message: "person is required" });
        continue;
      }
      const resolved = resolveCell(index, personCell);
      if (resolved.kind === "ambiguous") {
        errors.push({
          row: rowNumber,
          message: `ambiguous person: ${personCell}`,
        });
        continue;
      }
      if (resolved.kind === "missing") {
        errors.push({
          row: rowNumber,
          message: `person not found: ${personCell}`,
        });
        continue;
      }
      personId = resolved.id;
    }

    const organizerCell = cellAt(row, organizerColumn);
    let organizerId: string | null = null;
    if (organizerCell) {
      const resolved = resolveCell(index, organizerCell);
      if (resolved.kind !== "found") {
        errors.push({
          row: rowNumber,
          message:
            resolved.kind === "ambiguous"
              ? `ambiguous person: ${organizerCell}`
              : `organizer not found: ${organizerCell}`,
        });
        continue;
      }
      organizerId = resolved.id;
    }

    const dateCell = cellAt(row, dateColumn);
    if (!dateCell) {
      errors.push({ row: rowNumber, message: "date is required" });
      continue;
    }
    const date = parseDate(dateCell);
    if (date === null) {
      errors.push({ row: rowNumber, message: `invalid date: ${dateCell}` });
      continue;
    }

    const assessmentCell = cellAt(row, assessmentColumn);
    let assessment: LogDraft["assessment"] = null;
    if (assessmentCell) {
      const parsed = parseAssessment(assessmentCell);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
        errors.push({
          row: rowNumber,
          message: `invalid assessment: ${assessmentCell}`,
        });
        continue;
      }
      assessment = parsed as LogDraft["assessment"];
    }

    const customRow = customValues(custom, row);
    if (customRow.error) {
      errors.push({ row: rowNumber, message: customRow.error });
      continue;
    }
    const notes = notesColumn < 0 ? "" : (row[notesColumn] ?? "");
    const key = logKey(
      personId,
      date,
      organizerId,
      assessment,
      notes,
      customRow.values,
    );
    if (seen.has(key)) continue;
    seen.add(key);
    for (const column of custom)
      if (column.created && column.header in customRow.values)
        usedNewFields.add(column.header);
    const log: LogDraft = {
      personId,
      organizerId,
      date,
      notes,
      assessment,
      ...(Object.keys(customRow.values).length
        ? { values: customRow.values }
        : {}),
    };
    apply.push({ kind: "addLog", log });
    creates += 1;
  }

  summary.logsCreated = creates;
  return {
    creates,
    updates: 0,
    errors,
    apply: withNewFields("logs", custom, usedNewFields, apply),
  };
}

/** 1 to 5, or one of the assessment labels such as "Supporter". */
function parseAssessment(cell: string): number {
  const byLabel = Object.entries(ASSESSMENT_LABELS).find(
    ([, label]) => label.toLowerCase() === cell.trim().toLowerCase(),
  );
  return byLabel ? Number(byLabel[0]) : Number(cell);
}

/** The style of a graph relationship named in the cell, or null for an unknown name. */
function relationshipStyle(cell: string, graph: Workspace["graphs"][number]): Edge["style"] | null {
  const key = cell.trim().toLowerCase();
  return (
    relationships(graph).find((relationship) => relationship.name.toLowerCase() === key)
      ?.style ?? null
  );
}

function parseStyle(cell: string, graph: Workspace["graphs"][number]): Edge["style"] | null {
  const key = cell.trim().toLowerCase();
  if (key === "" || key === "solid") return "solid";
  if (key === "dashed") return "dashed";
  if (key === "dotted") return "dotted";
  if (key === graph.solid.trim().toLowerCase()) return "solid";
  if (key === graph.dashed.trim().toLowerCase()) return "dashed";
  if (key === graph.dotted.trim().toLowerCase()) return "dotted";
  return null;
}

function parseDirection(cell: string): Edge["direction"] | null {
  switch (cell.trim().toLowerCase()) {
    case "":
    case "undirected":
    case "-":
    case "none":
      return "undirected";
    case "directed":
    case "->":
    case "one-way":
      return "directed";
    case "bidirected":
    case "<->":
    case "two-way":
      return "bidirected";
    default:
      return null;
  }
}

function edgeKey(
  from: string | { created: string },
  to: string | { created: string },
  style: Edge["style"],
  direction: Edge["direction"],
) {
  const ends = [
    typeof from === "string" ? from : `created:${from.created}`,
    typeof to === "string" ? to : `created:${to.created}`,
  ];
  // A directed edge means A then B; the others are symmetric.
  if (direction !== "directed") ends.sort();
  return `${ends[0]}|${ends[1]}|${style}|${direction}`;
}

function planEdges(
  ws: Workspace,
  table: { headers: string[]; rows: string[][] },
  columns: ColumnTarget[],
  graphId: string,
  summary: ImportSummary,
): Omit<ImportPlan, "kind" | "summary" | "proposed" | "warnings"> & { warnings?: RowError[] } {
  const graph = ws.graphs.find(
    (candidate) => candidate.id === graphId && !candidate.deleted,
  );
  if (!graph) throw new Error(`graph not found: ${graphId}`);
  const apply: ImportStep[] = [];
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const firstStyle = relationships(graph)[0]?.style ?? "solid";
  const relationshipColumn = fieldColumn(columns, "relationship");
  const index = createPersonIndex(ws);
  const fromColumn = fieldColumn(columns, "from");
  const toColumn = fieldColumn(columns, "to");
  const styleColumn = fieldColumn(columns, "style");
  const directionColumn = fieldColumn(columns, "direction");
  const placed = new Map<string, string | { created: string }>();
  const nodes = ws.nodes.filter(
    (node) => node.graphId === graph.id && !node.deleted,
  );
  for (const node of nodes) placed.set(node.subjectId, node.id);
  const baseX =
    nodes.length === 0 ? -220 : Math.max(...nodes.map((node) => node.x));
  let newNodes = 0;
  let creates = 0;
  const seen = new Set(
    ws.edges
      .filter((edge) => edge.graphId === graph.id && !edge.deleted)
      .map((edge) =>
        edgeKey(edge.fromNodeId, edge.toNodeId, edge.style, edge.direction),
      ),
  );
  const cellAt = (row: string[], column: number) =>
    column < 0 ? "" : (row[column] ?? "").trim();

  for (const [position, row] of table.rows.entries()) {
    if (row.every((cell) => cell.trim() === "")) continue;
    const rowNumber = position + 2;
    const fromCell = cellAt(row, fromColumn);
    const toCell = cellAt(row, toColumn);
    if (!fromCell) {
      errors.push({ row: rowNumber, message: "from is required" });
      continue;
    }
    const from = resolveCell(index, fromCell);
    if (from.kind !== "found") {
      errors.push({
        row: rowNumber,
        message:
          from.kind === "ambiguous"
            ? `ambiguous person: ${fromCell}`
            : `person not found: ${fromCell}`,
      });
      continue;
    }
    if (!toCell) {
      errors.push({ row: rowNumber, message: "to is required" });
      continue;
    }
    const to = resolveCell(index, toCell);
    if (to.kind !== "found") {
      errors.push({
        row: rowNumber,
        message:
          to.kind === "ambiguous"
            ? `ambiguous person: ${toCell}`
            : `person not found: ${toCell}`,
      });
      continue;
    }
    if (from.id === to.id) {
      errors.push({
        row: rowNumber,
        message: "from and to must be different",
      });
      continue;
    }
    const relationshipCell = cellAt(row, relationshipColumn);
    const styleCell = cellAt(row, styleColumn);
    let style: Edge["style"] | null = firstStyle;
    if (relationshipCell) {
      style = relationshipStyle(relationshipCell, graph);
      if (style === null) {
        style = firstStyle;
        warnings.push({
          row: rowNumber,
          message: `unknown relationship "${relationshipCell}", imported as ${relationships(graph)[0]?.name ?? "the first relationship"}`,
        });
      }
    } else if (styleCell) style = parseStyle(styleCell, graph);
    if (style === null) {
      errors.push({
        row: rowNumber,
        message: `invalid style: ${styleCell}`,
      });
      continue;
    }
    const directionCell = cellAt(row, directionColumn);
    const direction =
      directionCell === ""
        ? "undirected"
        : parseDirection(directionCell);
    if (direction === null) {
      errors.push({
        row: rowNumber,
        message: `invalid direction: ${directionCell}`,
      });
      continue;
    }
    const refs = [from.id, to.id].map((personId) => {
      const existing = placed.get(personId);
      if (existing) return existing;
      const id = crypto.randomUUID();
      const instance = newNodes;
      newNodes += 1;
      const reference = { created: id };
      placed.set(personId, reference);
      apply.push({
        kind: "addNode",
        key: id,
        graphId: graph.id,
        subjectId: personId,
        x: baseX + 220 * (1 + Math.floor(instance / 6)),
        y: 110 * (instance % 6),
      });
      return reference;
    });
    const [fromRef, toRef] = refs;
    const key = edgeKey(fromRef, toRef, style, direction);
    if (seen.has(key)) continue;
    seen.add(key);
    apply.push({
      kind: "addEdge",
      graphId: graph.id,
      from: fromRef,
      to: toRef,
      style,
      direction,
    });
    creates += 1;
  }

  summary.nodesCreated = newNodes;
  summary.edgesCreated = creates;
  return { creates, updates: 0, errors, warnings, apply };
}

function describeStep(ws: Workspace, step: ImportStep): string {
  switch (step.kind) {
    case "addField":
      return `New field: ${step.header}`;
    case "addPerson":
      return `New person: ${step.values[ws.settings.mapping.name] ?? ""}`;
    case "editPerson":
      return `Update person: ${
        ws.people.find((person) => person.id === step.id)?.name ??
        step.id.slice(0, 8)
      }`;
    case "addLog":
      return `New conversation: ${
        ws.people.find((person) => person.id === step.log.personId)?.name ?? "person"
      } on ${step.log.date}`;
    case "addNode":
      return `Place ${ws.people.find((person) => person.id === step.subjectId)?.name ?? "person"} on the graph`;
    case "addEdge":
      return "New connection";
  }
}

export function planImport(
  ws: Workspace,
  kind: ImportKind,
  table: { headers: string[]; rows: string[][] },
  columns: ColumnTarget[],
  opts: { graphId?: string } = {},
): ImportPlan {
  const custom = validatePlan(
    ws,
    kind,
    table.headers,
    columns,
    opts.graphId,
  );
  if (kind === "people") inferDropdowns(custom, table.rows);
  const summary: ImportSummary = {
    peopleCreated: 0,
    peopleUpdated: 0,
    logsCreated: 0,
    nodesCreated: 0,
    edgesCreated: 0,
    fieldsCreated: 0,
  };
  const planned =
    kind === "people"
      ? planPeople(ws, table, columns, custom, summary)
      : kind === "logs"
        ? planLogs(ws, table, columns, custom, summary)
        : planEdges(ws, table, columns, opts.graphId ?? "", summary);
  summary.fieldsCreated = planned.apply.filter(
    (step) => step.kind === "addField",
  ).length;
  return {
    kind,
    ...planned,
    warnings: planned.warnings ?? [],
    summary,
    proposed: planned.apply.map((step) => describeStep(ws, step)),
  };
}

export function summaryLines(kind: ImportKind, summary: ImportSummary): string[] {
  const lines =
    kind === "people"
      ? [
          `People created: ${summary.peopleCreated}`,
          `People updated: ${summary.peopleUpdated}`,
        ]
      : kind === "logs"
        ? [`Conversations created: ${summary.logsCreated}`]
        : [
            `People placed on the graph: ${summary.nodesCreated}`,
            `Connections created: ${summary.edgesCreated}`,
          ];
  if (summary.fieldsCreated > 0)
    lines.push(`Fields created: ${summary.fieldsCreated}`);
  return lines;
}

export function wouldChange(plan: ImportPlan): boolean {
  return plan.apply.length > 0;
}

export const maxShownProposed = 5;

export function visibleProposed(proposed: string[]): {
  shown: string[];
  hidden: number;
} {
  return {
    shown: proposed.slice(0, maxShownProposed),
    hidden: Math.max(0, proposed.length - maxShownProposed),
  };
}

export const maxShownErrors = 50;

export function visibleErrors(errors: RowError[]): {
  shown: RowError[];
  hidden: number;
} {
  return {
    shown: errors.slice(0, maxShownErrors),
    hidden: Math.max(0, errors.length - maxShownErrors),
  };
}

export function importedMessage(plan: ImportPlan): string {
  const { summary } = plan;
  const parts: string[] = [];
  const add = (count: number, one: string, many: string, verb: string) => {
    if (count > 0) parts.push(`${count} ${count === 1 ? one : many} ${verb}`);
  };
  add(summary.peopleCreated, "person", "people", "created");
  add(summary.peopleUpdated, "person", "people", "updated");
  add(summary.logsCreated, "conversation", "conversations", "created");
  add(summary.edgesCreated, "connection", "connections", "created");
  add(summary.fieldsCreated, "field", "fields", "created");
  return parts.length ? `Imported: ${parts.join(", ")}` : "Nothing to import.";
}

export const NEW_GRAPH_ID = "import:new-graph";
export const NEW_GRAPH_TITLE = "Workplace";

/**
 * The graph connections import into. With no graphs, previews against a "Workplace" graph that
 * is created when the import runs; retargetGraph then points the plan at the real graph.
 */
export function importGraph(
  ws: Workspace,
  graphId: string,
): { workspace: Workspace; graphId: string; creates: boolean } {
  const live = ws.graphs.filter((graph) => !graph.deleted);
  if (live.some((graph) => graph.id === graphId)) return { workspace: ws, graphId, creates: false };
  if (live.length > 0) return { workspace: ws, graphId: live[0].id, creates: false };
  const placeholder = {
    id: NEW_GRAPH_ID,
    row: 0,
    title: NEW_GRAPH_TITLE,
    solid: "",
    dashed: "",
    dotted: "",
    colorBy: null,
    shapeBy: null,
    deleted: false,
  };
  return {
    workspace: { ...ws, graphs: [...ws.graphs, placeholder] },
    graphId: NEW_GRAPH_ID,
    creates: true,
  };
}

/** The plan's steps with every reference to one graph ID moved to another. */
export function retargetGraph(steps: readonly ImportStep[], from: string, to: string): ImportStep[] {
  return steps.map((step) =>
    "graphId" in step && step.graphId === from ? { ...step, graphId: to } : step,
  );
}
