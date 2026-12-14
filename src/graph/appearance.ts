import { parseFieldGroupId } from "../model/fieldGroup";
import { selectedOptions } from "../model/fields";
import type {
  Field,
  Graph,
  Log,
  Person,
  Shape,
  Workspace,
} from "../model/types";

/** Assessment levels stored on logs, in ascending order. */
export const ASSESSMENT_LABELS: Record<1 | 2 | 3 | 4 | 5, string> = {
  1: "Leader / OC",
  2: "Supporter",
  3: "Undecided",
  4: "Leaning against",
  5: "Opposed",
};

export const ASSESSMENT_COLORS: Record<1 | 2 | 3 | 4 | 5 | "none", string> = {
  1: "#1a9850",
  2: "#91cf60",
  3: "#fee08b",
  4: "#fc8d59",
  5: "#d73027",
  none: "#bdbdbd",
};

export const ASSESSMENT_LEVELS = [1, 2, 3, 4, 5] as const;
export type AssessmentLevel = (typeof ASSESSMENT_LEVELS)[number];

export function isAssessment(value: number | null): value is AssessmentLevel {
  return value !== null && ASSESSMENT_LEVELS.includes(value as AssessmentLevel);
}

export const PALETTE: string[] = [
  "#4e79a7",
  "#f28e2b",
  "#e15759",
  "#76b7b2",
  "#59a14f",
  "#edc948",
  "#b07aa1",
  "#ff9da7",
  "#9c755f",
  "#bab0ac",
];

const UNCOLORED = "#ffffff";
const UNSHAPED: Shape = "rectangle";
export const GROUP_COLOR = "#e2e8f0";

export const SHAPES: Shape[] = ["rectangle", "ellipse", "diamond"];

/** Default color for a field option, by its rank within its field. */
export function defaultOptionColor(index: number): string {
  return PALETTE[index % PALETTE.length];
}

/** Default shape for a field option, by its rank within its field. */
export function defaultOptionShape(index: number): Shape {
  return SHAPES[index % SHAPES.length];
}

function colorField(workspace: Workspace, header: string | null): Field | undefined {
  if (header === null) return undefined;
  const field = workspace.contactFields.find((candidate) => candidate.header === header);
  return field && (field.type === "select" || field.type === "multiselect")
    ? field
    : undefined;
}

function shapeField(workspace: Workspace, header: string | null): Field | undefined {
  if (header === null) return undefined;
  const field = workspace.contactFields.find((candidate) => candidate.header === header);
  return field?.type === "select" ? field : undefined;
}

/** Options get palette colors and shapes alphabetically, per the design. */
function optionLabels(field: Field): string[] {
  return [...field.options].sort((left, right) => left.localeCompare(right));
}

function optionIndex(field: Field, value: string): number {
  return optionLabels(field).indexOf(value);
}

function personColor(workspace: Workspace, graph: Graph, person: Person): string {
  if (graph.colorBy === null) return UNCOLORED;
  if (graph.colorBy === "assessment") {
    const assessment = currentAssessment(workspace, person.id);
    return isAssessment(assessment) ? ASSESSMENT_COLORS[assessment] : ASSESSMENT_COLORS.none;
  }
  const field = colorField(workspace, graph.colorBy);
  if (!field) return UNCOLORED;
  const raw = person.values[field.header] ?? "";
  const value = field.type === "multiselect" ? selectedOptions(raw)[0] : raw.trim();
  if (!value) return UNCOLORED;
  const index = optionIndex(field, value);
  return index === -1 ? UNCOLORED : defaultOptionColor(index);
}

function personShape(workspace: Workspace, graph: Graph, person: Person): Shape {
  if (graph.shapeBy === null) return UNSHAPED;
  const field = shapeField(workspace, graph.shapeBy);
  if (!field) return UNSHAPED;
  const value = (person.values[field.header] ?? "").trim();
  const index = value ? optionIndex(field, value) : -1;
  return index === -1 ? UNSHAPED : defaultOptionShape(index);
}

/** The assessment of the person's latest dated log that has one. */
export function currentAssessment(workspace: Workspace, personId: string): number | null {
  let latest: Log | undefined;
  for (const log of workspace.logs) {
    if (log.deleted || log.personId !== personId || log.assessment === null) continue;
    if (
      !latest ||
      log.date > latest.date ||
      (log.date === latest.date && log.row > latest.row)
    ) {
      latest = log;
    }
  }
  return latest?.assessment ?? null;
}

export function nodeAppearance(
  workspace: Workspace,
  graph: Graph,
  subjectId: string,
): { color: string; shape: Shape } {
  const group = workspace.groups.find(
    (candidate) => candidate.id === subjectId && !candidate.deleted,
  );
  if (group) {
    const type = workspace.settings.groupTypes.find(
      (candidate) => candidate.id === group.typeId,
    );
    return { color: GROUP_COLOR, shape: type?.shape ?? UNSHAPED };
  }
  if (parseFieldGroupId(subjectId)) return { color: GROUP_COLOR, shape: "ellipse" };
  const person = workspace.people.find((candidate) => candidate.id === subjectId);
  if (!person) return { color: UNCOLORED, shape: UNSHAPED };
  return {
    color: personColor(workspace, graph, person),
    shape: personShape(workspace, graph, person),
  };
}

export type LineStyle = "solid" | "dashed" | "dotted";
export const LINE_STYLES: readonly LineStyle[] = ["solid", "dashed", "dotted"];

/** A new graph's relationships, one per line style. */
export const DEFAULT_RELATIONSHIPS: Record<LineStyle, string> = {
  solid: "Works with",
  dashed: "Friends",
  dotted: "Influences",
};

/**
 * A graph's named relationships, stored in its Solid/Dashed/Dotted means columns. A graph
 * that never named any uses the defaults; a blank name otherwise means that style is unused.
 */
export function relationships(graph: Graph): Array<{ style: LineStyle; name: string }> {
  const named = LINE_STYLES.some((style) => graph[style].trim() !== "");
  return LINE_STYLES.flatMap((style) => {
    const name = named ? graph[style].trim() : DEFAULT_RELATIONSHIPS[style];
    return name ? [{ style, name }] : [];
  });
}

/** The relationship an edge of this style shows; an unnamed style keeps a plain label. */
export function relationshipName(graph: Graph, style: LineStyle): string {
  return (
    relationships(graph).find((relationship) => relationship.style === style)?.name ??
    `${style[0].toUpperCase()}${style.slice(1)} line`
  );
}

export interface LegendData {
  /** Relationships used by at least one edge on this graph. */
  lines: Array<{ style: LineStyle; label: string }>;
  colors: Array<{ label: string; color: string }>;
  shapes: Array<{ label: string; shape: Shape }>;
}

export function legend(workspace: Workspace, graph: Graph): LegendData {
  const used = new Set(
    workspace.edges
      .filter((edge) => !edge.deleted && edge.graphId === graph.id)
      .map((edge) => edge.style),
  );
  const lines = LINE_STYLES.filter((style) => used.has(style)).map((style) => ({
    style,
    label: relationshipName(graph, style),
  }));

  const colors: LegendData["colors"] = [];
  const shapes: LegendData["shapes"] = [];

  if (graph.colorBy === "assessment") {
    for (const level of ASSESSMENT_LEVELS) {
      colors.push({ label: ASSESSMENT_LABELS[level], color: ASSESSMENT_COLORS[level] });
    }
    colors.push({ label: "No assessment", color: ASSESSMENT_COLORS.none });
  } else {
    const field = colorField(workspace, graph.colorBy);
    if (field) {
      optionLabels(field).forEach((option, index) => {
        colors.push({ label: option, color: defaultOptionColor(index) });
      });
    }
  }

  const shaped = shapeField(workspace, graph.shapeBy);
  if (shaped) {
    optionLabels(shaped).forEach((option, index) => {
      shapes.push({ label: option, shape: defaultOptionShape(index) });
    });
  }

  return { lines, colors, shapes };
}

function linearChannel(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

/** Dark text on light fills, white text once the fill's relative luminance drops below 0.4. */
export function textColor(color: string): string {
  const match = /^#([0-9a-f]{6})$/i.exec(color);
  if (!match) return "#000000";
  const rgb = parseInt(match[1], 16);
  const luminance =
    0.2126 * linearChannel((rgb >> 16) & 0xff) +
    0.7152 * linearChannel((rgb >> 8) & 0xff) +
    0.0722 * linearChannel(rgb & 0xff);
  return luminance < 0.4 ? "#ffffff" : "#000000";
}
