import { useMemo, useState } from "react";
import {
  ASSESSMENT_COLORS,
  ASSESSMENT_LABELS,
  isAssessment,
} from "../graph/appearance";
import type { Log, Person, Workspace } from "../model/types";

export interface PeopleViewProps {
  workspace: Workspace;
  canEdit: boolean;
  onOpenPerson: (id: string) => void;
  /** Opens the add-person form. */
  onAddPerson: () => void;
  /** Opens the People fields settings page. */
  onOpenFields?: () => void;
  /** Opens the Import view. */
  onImport?: () => void;
}

interface RosterRow {
  person: Person;
  lastContact: string | null;
  assessment: Log["assessment"];
}

/** Latest conversation and latest assessment per person, from the logs. */
function roster(workspace: Workspace): RosterRow[] {
  const latest = new Map<
    string,
    { lastContact: string | null; assessment: Log["assessment"]; assessmentDate: string }
  >();
  for (const log of workspace.logs) {
    if (log.deleted) continue;
    const entry = latest.get(log.personId) ?? {
      lastContact: null,
      assessment: null,
      assessmentDate: "",
    };
    if (log.date > (entry.lastContact ?? "")) entry.lastContact = log.date;
    // A later unassessed conversation must not shadow an earlier assessment.
    if (isAssessment(log.assessment) && log.date >= entry.assessmentDate) {
      entry.assessment = log.assessment;
      entry.assessmentDate = log.date;
    }
    latest.set(log.personId, entry);
  }
  return workspace.people.map((person) => ({
    person,
    lastContact: latest.get(person.id)?.lastContact ?? null,
    assessment: latest.get(person.id)?.assessment ?? null,
  }));
}

export function PeopleView({ workspace, canEdit, onOpenPerson, onAddPerson, onOpenFields, onImport }: PeopleViewProps) {
  const [search, setSearch] = useState("");

  const { mapping } = workspace.settings;
  const identity = [mapping.name, mapping.email, mapping.phone].filter(
    (header): header is string => Boolean(header),
  );
  const extraFields = workspace.contactFields.filter((field) => !identity.includes(field.header));
  const rows = useMemo(
    () => roster(workspace).sort((left, right) => left.person.name.localeCompare(right.person.name)),
    [workspace],
  );
  const query = search.trim().toLowerCase();
  const shown = rows.filter(({ person }) =>
    [person.name, person.email, person.phone, ...Object.values(person.values)].some((value) =>
      value?.toLowerCase().includes(query),
    ),
  );

  return (
    <section className="people-view">
      <header className="workbench-hero">
        <div>
          <h2>People</h2>
          <p>Find people, record conversations, and map how they connect.</p>
        </div>
        {canEdit && (
          <div className="hero-actions">
            {onOpenFields && (
              <button type="button" className="text-link" onClick={onOpenFields}>
                Fields
              </button>
            )}
            <button type="button" className="primary" onClick={onAddPerson}>
              Add person
            </button>
          </div>
        )}
      </header>

      {rows.length === 0 ? (
        <p className="empty-state">
          No people yet.{" "}
          {canEdit ? (
            <>
              <button type="button" className="text-link" onClick={onAddPerson}>Add a person</button>
              {onImport && (
                <>
                  {" or "}
                  <button type="button" className="text-link" onClick={onImport}>import a CSV</button>
                </>
              )}
              .
            </>
          ) : (
            "Someone with edit access can add people."
          )}
        </p>
      ) : (
        <>
          <div className="roster-stats" aria-label="Roster summary">
            <div>
              <strong>{rows.length}</strong> People
            </div>
            <div>
              <strong>{rows.filter((row) => row.lastContact === null).length}</strong> No conversation
            </div>
            <div>
              <strong>{rows.filter((row) => row.assessment === null).length}</strong> Not assessed
            </div>
          </div>
          <div className="roster-tools">
            <input
              type="search"
              aria-label="Search people"
              placeholder="Search people…"
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
            />
          </div>
          <p className="roster-results">
            {shown.length} of {rows.length} people
          </p>
          {shown.length === 0 ? (
            <p className="empty-state">No people match this search.</p>
          ) : (
            <div className="roster-table">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    {extraFields.map((field) => (
                      <th key={field.header} scope="col">
                        {field.header}
                      </th>
                    ))}
                    <th scope="col">Assessment</th>
                    <th scope="col">Last conversation</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map(({ person, lastContact, assessment }) => (
                    <tr key={person.id}>
                      <td>
                        <button
                          type="button"
                          className="roster-person"
                          onClick={() => onOpenPerson(person.id)}
                        >
                          {person.name}
                        </button>
                        {(person.email || person.phone) && (
                          <small>{[person.email, person.phone].filter(Boolean).join(" · ")}</small>
                        )}
                      </td>
                      {extraFields.map((field) => (
                        <td key={field.header}>{person.values[field.header] || "—"}</td>
                      ))}
                      <td>
                        <span
                          className={`assessment-pill level-${assessment ?? "none"}`}
                          style={
                            assessment === null ? undefined : { borderColor: ASSESSMENT_COLORS[assessment] }
                          }
                        >
                          {assessment === null
                            ? "Not assessed"
                            : ASSESSMENT_LABELS[assessment]}
                        </span>
                      </td>
                      <td>
                        {lastContact ? (
                          <time dateTime={lastContact}>{lastContact}</time>
                        ) : (
                          "No conversation"
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
