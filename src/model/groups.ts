import { selectedOptions } from "./fields";
import type { Field, Log, Person, Workspace } from "./types";

/** A group derived from one shared value of a People field. */
export interface DerivedGroup {
  field: string;
  name: string;
  members: Person[];
}

export interface GroupingField {
  field: Field;
  groups: DerivedGroup[];
}

const MAX_GROUPS_PER_FIELD = 30;
/** Longer values read as notes, not as a category. */
const MAX_GROUP_VALUE_LENGTH = 60;

function valuesOf(field: Field, person: Person): string[] {
  const raw = person.values[field.header] ?? "";
  return field.type === "multiselect" ? selectedOptions(raw) : [raw.trim()].filter(Boolean);
}

/**
 * People fields that work as groups, whatever their type: a dropdown, or any
 * text column where at least two people share a value, with at most 30
 * distinct short values. Name, email, phone, numbers and dates never qualify.
 */
export function choiceFields(workspace: Workspace): Field[] {
  const { mapping } = workspace.settings;
  const identity = new Set([mapping.name, mapping.email, mapping.phone, "WMT ID"]);
  return workspace.contactFields.filter((field) => {
    if (identity.has(field.header)) return false;
    if (field.type === "numeric" || field.type === "date") return false;
    const counts = new Map<string, number>();
    for (const person of workspace.people)
      for (const value of valuesOf(field, person)) counts.set(value, (counts.get(value) ?? 0) + 1);
    if (field.type === "select" || field.type === "multiselect") return counts.size > 0 || field.options.length > 0;
    return (
      counts.size > 0 &&
      counts.size <= MAX_GROUPS_PER_FIELD &&
      [...counts.values()].some((count) => count >= 2) &&
      [...counts.keys()].every((value) => value.length <= MAX_GROUP_VALUE_LENGTH && !value.includes("\n"))
    );
  });
}

export function isGroupingField(workspace: Workspace, header: string): boolean {
  return !(workspace.settings.groupingOff ?? []).includes(header);
}

/** Every value of every grouping field is a group; its members are the people with that value. */
export function derivedGroups(workspace: Workspace): GroupingField[] {
  return choiceFields(workspace)
    .filter((field) => isGroupingField(workspace, field.header))
    .map((field) => {
      const members = new Map<string, Person[]>(field.options.map((option) => [option, []]));
      for (const person of workspace.people) {
        for (const value of valuesOf(field, person)) {
          if (!members.has(value)) members.set(value, []);
          members.get(value)!.push(person);
        }
      }
      return {
        field,
        groups: [...members].map(([name, people]) => ({ field: field.header, name, members: people })),
      };
    });
}

export interface PersonSummary {
  lastContact: string | null;
  assessment: Log["assessment"];
}

/** Latest conversation date and latest assessment per person. */
export function personSummaries(workspace: Workspace): Map<string, PersonSummary> {
  const latest = new Map<string, PersonSummary & { assessmentDate: string }>();
  for (const log of workspace.logs) {
    if (log.deleted) continue;
    const entry = latest.get(log.personId) ?? { lastContact: null, assessment: null, assessmentDate: "" };
    if (log.date > (entry.lastContact ?? "")) entry.lastContact = log.date;
    if (log.assessment !== null && log.date >= entry.assessmentDate) {
      entry.assessment = log.assessment;
      entry.assessmentDate = log.date;
    }
    latest.set(log.personId, entry);
  }
  return latest;
}
