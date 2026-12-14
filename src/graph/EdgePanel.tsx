import type { Edge, Graph } from "../model/types";

const STYLES: Array<Edge["style"]> = ["solid", "dashed", "dotted"];
const DIRECTIONS: Record<Edge["direction"], string> = {
  directed: "One-way",
  bidirected: "Two-way",
  undirected: "No direction",
};

export interface EdgePanelProps {
  graph: Graph;
  edge: Edge;
  canEdit: boolean;
  onStyle: (style: Edge["style"]) => unknown;
  onDirection: (direction: Edge["direction"]) => unknown;
}

export function EdgePanel({
  graph,
  edge,
  canEdit,
  onStyle,
  onDirection,
}: EdgePanelProps) {
  return (
    <section className="edge-settings">
      <h2>Relationship</h2>
      <fieldset className="editor-options">
        <legend>Style</legend>
        {STYLES.map((style) => (
          <label key={style}>
            <input
              type="radio"
              name={`edge-style-${edge.id}`}
              value={style}
              checked={edge.style === style}
              disabled={!canEdit}
              onChange={() => void onStyle(style)}
            />
            {graph[style].trim() || style[0].toUpperCase() + style.slice(1)}
          </label>
        ))}
      </fieldset>
      <fieldset className="editor-options">
        <legend>Direction</legend>
        {Object.entries(DIRECTIONS).map(([direction, label]) => (
          <label key={direction}>
            <input
              type="radio"
              name={`edge-direction-${edge.id}`}
              value={direction}
              checked={edge.direction === direction}
              disabled={!canEdit}
              onChange={() => void onDirection(direction as Edge["direction"])}
            />
            {label}
          </label>
        ))}
      </fieldset>
      {canEdit && (
        <p className="editor-hint">
          Drag the midpoint to bend the line. Double-click it to straighten the line.
        </p>
      )}
    </section>
  );
}
