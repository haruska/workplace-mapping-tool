import { useState } from "react";
import { ASSESSMENT_COLORS, ASSESSMENT_LABELS, ASSESSMENT_LEVELS } from "../graph/appearance";
import { derivedGroups, personSummaries, type DerivedGroup, type PersonSummary } from "../model/groups";
import type { Workspace } from "../model/types";

export interface GroupsViewProps {
  workspace: Workspace;
  onOpenPerson: (id: string) => void;
  /** Opens the Fields page, where grouping fields are chosen. */
  onOpenFields?: () => void;
  /** A group page to show first, for example one opened from a graph. */
  initialOpen?: { field: string; name: string };
}

function breakdown(group: DerivedGroup, summaries: Map<string, PersonSummary>) {
  const counts = new Map<number | "none", number>();
  for (const person of group.members) {
    const level = summaries.get(person.id)?.assessment ?? "none";
    counts.set(level, (counts.get(level) ?? 0) + 1);
  }
  return [
    ...ASSESSMENT_LEVELS.map((level) => ({
      key: String(level),
      label: ASSESSMENT_LABELS[level],
      color: ASSESSMENT_COLORS[level],
      count: counts.get(level) ?? 0,
    })),
    { key: "none", label: "Not assessed", color: ASSESSMENT_COLORS.none, count: counts.get("none") ?? 0 },
  ].filter((entry) => entry.count > 0);
}

/** Read-only groups derived from select and multiselect People fields. */
export function GroupsView({ workspace, onOpenPerson, onOpenFields, initialOpen }: GroupsViewProps) {
  const [open, setOpen] = useState<{ field: string; name: string } | null>(initialOpen ?? null);
  const [tab, setTab] = useState<string | null>(null);
  const sections = derivedGroups(workspace);
  const shown = sections.find((section) => section.field.header === tab) ?? sections[0];
  const summaries = personSummaries(workspace);
  const saved = workspace.groups.filter((group) => !group.deleted);
  const group = open
    ? sections.find((section) => section.field.header === open.field)?.groups.find((item) => item.name === open.name)
    : undefined;

  if (group) {
    return (
      <section className="groups-view">
        <button type="button" className="text-link back-link" onClick={() => setOpen(null)}>
          ← Back to Groups
        </button>
        <header className="workbench-hero">
          <div>
            <h2>{group.name}</h2>
            <p>
              {group.field} · {group.members.length} {group.members.length === 1 ? "person" : "people"}
            </p>
          </div>
        </header>
        {group.members.length === 0 ? (
          <p className="empty-state">No one has this value yet.</p>
        ) : (
          <table className="group-members">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Assessment</th>
                <th scope="col">Last conversation</th>
              </tr>
            </thead>
            <tbody>
              {group.members.map((person) => {
                const summary = summaries.get(person.id);
                return (
                  <tr key={person.id}>
                    <td>
                      <button type="button" className="text-link" onClick={() => onOpenPerson(person.id)}>
                        {person.name}
                      </button>
                    </td>
                    <td>{summary?.assessment ? ASSESSMENT_LABELS[summary.assessment] : "Not assessed"}</td>
                    <td>{summary?.lastContact ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>
    );
  }

  return (
    <section className="groups-view">
      <header className="workbench-hero">
        <div>
          <h2>Groups</h2>
        </div>
        {onOpenFields && (
          <div className="hero-actions">
            <button type="button" className="text-link" onClick={onOpenFields}>
              Fields
            </button>
          </div>
        )}
      </header>

      {sections.length === 0 && (
        <p className="empty-state">
          No groups yet. Groups come from People fields like Department or Shift.
        </p>
      )}

      {sections.length > 0 && (
        <nav className="group-tabs" aria-label="Group by">
          {sections.map((section) => (
            <button
              key={section.field.header}
              type="button"
              aria-current={section === shown ? "page" : undefined}
              onClick={() => setTab(section.field.header)}
            >
              {section.field.header}
            </button>
          ))}
        </nav>
      )}

      {shown && [shown].map((section) => (
        <section className="group-section" key={section.field.header}>
          <ul className="group-cards">
            {section.groups.map((item) => (
              <li key={item.name}>
                <button
                  type="button"
                  className="group-card"
                  onClick={() => setOpen({ field: section.field.header, name: item.name })}
                >
                  <strong>{item.name}</strong>
                  <span>
                    {item.members.length} {item.members.length === 1 ? "person" : "people"}
                  </span>
                  <span className="group-breakdown">
                    {breakdown(item, summaries).map((entry) => (
                      <span key={entry.key} title={entry.label}>
                        <i style={{ background: entry.color }} aria-hidden="true" />
                        {entry.count} {entry.label}
                      </span>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}

      {saved.length > 0 && (
        <section className="group-section">
          <h3>Saved groups</h3>
          <ul className="group-saved">
            {saved.map((item) => (
              <li key={item.id}>{item.name}</li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
