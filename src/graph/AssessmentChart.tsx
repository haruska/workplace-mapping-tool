import type { Log } from "../model/types";
import {
  ASSESSMENT_COLORS,
  ASSESSMENT_LABELS,
  ASSESSMENT_LEVELS,
  isAssessment,
  type AssessmentLevel,
} from "./appearance";

const WIDTH = 280;
const HEIGHT = 120;
const LABEL_RIGHT = 88;
const PLOT_LEFT = 94;
const PLOT_RIGHT = 274;
const ROW_TOP = 12;
const ROW_BOTTOM = 108;
const ROW_HEIGHT = (ROW_BOTTOM - ROW_TOP) / (ASSESSMENT_LEVELS.length - 1);

interface Entry {
  date: string;
  assessment: AssessmentLevel;
}

/**
 * Assessment over time: one row per level (1 at the top), one point per assessed
 * log from oldest to newest.
 */
export function AssessmentChart({ logs, personId }: { logs: Log[]; personId: string }) {
  const entries: Entry[] = logs
    .filter((log) => !log.deleted && log.personId === personId && isAssessment(log.assessment))
    .sort((left, right) => left.date.localeCompare(right.date) || left.row - right.row)
    .map((log) => ({ date: log.date, assessment: log.assessment as AssessmentLevel }));

  if (entries.length === 0) return null;

  const points = entries.map((entry, index) => ({
    ...entry,
    x:
      entries.length === 1
        ? (PLOT_LEFT + PLOT_RIGHT) / 2
        : PLOT_LEFT + (index * (PLOT_RIGHT - PLOT_LEFT)) / (entries.length - 1),
    y: ROW_TOP + (entry.assessment - 1) * ROW_HEIGHT,
  }));
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");

  return (
    <section className="assessment-chart">
      <h3>Assessment history</h3>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} width="100%" role="img" aria-label="Assessment history">
        {ASSESSMENT_LEVELS.map((level) => {
          const y = ROW_TOP + (level - 1) * ROW_HEIGHT;
          return (
            <g key={level}>
              <line className="assessment-row" x1={PLOT_LEFT} x2={PLOT_RIGHT} y1={y} y2={y} />
              <text
                className="assessment-label"
                x={LABEL_RIGHT}
                y={y}
                textAnchor="end"
                dominantBaseline="middle"
              >
                {ASSESSMENT_LABELS[level]}
              </text>
            </g>
          );
        })}
        <path className="assessment-line" d={path} />
        {points.map((point) => (
          <circle
            key={`${point.date}-${point.assessment}-${point.x}`}
            className="assessment-point"
            cx={point.x}
            cy={point.y}
            r={4}
            fill={ASSESSMENT_COLORS[point.assessment]}
          >
            <title>{`${point.date}: ${ASSESSMENT_LABELS[point.assessment]}`}</title>
          </circle>
        ))}
      </svg>
    </section>
  );
}
