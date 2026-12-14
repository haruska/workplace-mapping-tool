import type { Edge, Graph } from "../model/types";
import { relationshipName, relationships } from "./appearance";
import { dashArray } from "./geometry";

export const DIRECTIONS: Record<Edge["direction"], string> = {
  directed: "One-way",
  bidirected: "Two-way",
  undirected: "No direction",
};

export function LineSwatch({ style }: { style: Edge["style"] }) {
  return (
    <svg className="legend-line" viewBox="0 0 24 8" aria-hidden="true">
      <line x1="1" y1="4" x2="23" y2="4" strokeDasharray={dashArray(style)} />
    </svg>
  );
}

/** The graph's relationships, plus the edge's current style if that one is unnamed. */
function choices(graph: Graph, current: Edge["style"]) {
  const named = relationships(graph);
  return named.some((relationship) => relationship.style === current)
    ? named
    : [...named, { style: current, name: relationshipName(graph, current) }];
}

export interface RelationshipFieldsProps {
  graph: Graph;
  name: string;
  style: Edge["style"];
  direction: Edge["direction"];
  disabled?: boolean;
  onStyle: (style: Edge["style"]) => unknown;
  onDirection: (direction: Edge["direction"]) => unknown;
}

/** Relationship and direction choices, shared by the edge panel and the connect picker. */
export function RelationshipFields({
  graph,
  name,
  style,
  direction,
  disabled,
  onStyle,
  onDirection,
}: RelationshipFieldsProps) {
  return (
    <>
      <fieldset className="editor-options relationship-options">
        <legend>Relationship</legend>
        {choices(graph, style).map((relationship) => (
          <label key={relationship.style}>
            <input
              type="radio"
              name={`${name}-style`}
              value={relationship.style}
              checked={style === relationship.style}
              disabled={disabled}
              onChange={() => void onStyle(relationship.style)}
            />
            <LineSwatch style={relationship.style} />
            {relationship.name}
          </label>
        ))}
      </fieldset>
      <fieldset className="editor-options">
        <legend>Direction</legend>
        {Object.entries(DIRECTIONS).map(([value, label]) => (
          <label key={value}>
            <input
              type="radio"
              name={`${name}-direction`}
              value={value}
              checked={direction === value}
              disabled={disabled}
              onChange={() => void onDirection(value as Edge["direction"])}
            />
            {label}
          </label>
        ))}
      </fieldset>
    </>
  );
}

export interface EdgePanelProps {
  graph: Graph;
  edge: Edge;
  canEdit: boolean;
  onStyle: (style: Edge["style"]) => unknown;
  onDirection: (direction: Edge["direction"]) => unknown;
}

export function EdgePanel({ graph, edge, canEdit, onStyle, onDirection }: EdgePanelProps) {
  return (
    <section className="edge-settings">
      <h2>{relationshipName(graph, edge.style)}</h2>
      <RelationshipFields
        graph={graph}
        name={`edge-${edge.id}`}
        style={edge.style}
        direction={edge.direction}
        disabled={!canEdit}
        onStyle={onStyle}
        onDirection={onDirection}
      />
      {canEdit && (
        <p className="editor-hint">
          Drag the midpoint to bend the line. Double-click it to straighten the line.
        </p>
      )}
    </section>
  );
}
