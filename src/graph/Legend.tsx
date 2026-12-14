import type { Graph, Workspace } from "../model/types";
import { legend } from "./appearance";
import { dashArray } from "./geometry";

const shapeMarkup = {
  rectangle: <rect x="1" y="2" width="10" height="8" />,
  ellipse: <ellipse cx="6" cy="6" rx="5.5" ry="4" />,
  diamond: <polygon points="6,1 11,6 6,11 1,6" />,
} as const;

export function Legend({ workspace, graph }: { workspace: Workspace; graph: Graph }) {
  const { lines, colors, shapes } = legend(workspace, graph);
  if (!lines.length && !colors.length && !shapes.length) return null;

  return (
    <div className="graph-legend">
      {lines.length > 0 && (
        <ul className="legend-lines" aria-label="Relationships">
          {lines.map(({ style, label }) => (
            <li key={style}>
              <svg className="legend-line" viewBox="0 0 24 8" aria-hidden="true">
                <line x1="1" y1="4" x2="23" y2="4" strokeDasharray={dashArray(style)} />
              </svg>
              {label}
            </li>
          ))}
        </ul>
      )}
      {colors.length > 0 && (
        <ul className="legend-colors">
          {colors.map(({ label, color }) => (
            <li key={`color-${label}`}>
              <span className="legend-swatch" style={{ background: color }} />
              {label}
            </li>
          ))}
        </ul>
      )}
      {shapes.length > 0 && (
        <ul className="legend-shapes">
          {shapes.map(({ label, shape }) => (
            <li key={`shape-${label}`}>
              <svg className="legend-mark" viewBox="0 0 12 12" aria-hidden="true">
                {shapeMarkup[shape]}
              </svg>
              {label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
