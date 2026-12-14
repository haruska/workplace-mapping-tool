import { Pencil, Trash2, X } from "lucide-react";
import { useState } from "react";
import { AssessmentChart } from "../graph/AssessmentChart";
import type { Person, Workspace } from "../model/types";
import type { FieldChanges, LogChanges, LogDraft } from "../sync/store";
import { LogsList } from "./LogsList";
import { PersonForm } from "./PersonForm";

export interface PersonPanelProps {
  workspace: Workspace;
  person: Person;
  fileId: string;
  canEdit: boolean;
  meEmail?: string | null;
  onClose: () => void;
  onOpenPerson: (id: string) => void;
  onOpenGroups: () => void;
  onEditPerson: (id: string, changes: FieldChanges) => Promise<unknown>;
  onDeletePerson: (id: string) => unknown;
  onAddLog: (log: LogDraft) => unknown;
  onEditLog: (id: string, changes: LogChanges) => Promise<unknown>;
  onDeleteLog: (id: string) => unknown;
}

type Mode = "read" | "edit";

function counted(count: number, label: string): string {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

/** A person's read view, with Edit and Log conversation as separate modes. */
export function PersonPanel({
  workspace,
  person,
  fileId,
  canEdit,
  meEmail,
  onClose,
  onOpenPerson,
  onOpenGroups,
  onEditPerson,
  onDeletePerson,
  onAddLog,
  onEditLog,
  onDeleteLog,
}: PersonPanelProps) {
  const [mode, setMode] = useState<Mode>("read");
  const [confirming, setConfirming] = useState(false);

  const nodeIds = new Set(
    workspace.nodes
      .filter((node) => !node.deleted && node.subjectId === person.id)
      .map((node) => node.id),
  );
  const logs = workspace.logs
    .filter((log) => !log.deleted && log.personId === person.id)
    .sort((left, right) => right.date.localeCompare(left.date) || right.row - left.row);
  const edges = workspace.edges.filter(
    (edge) => !edge.deleted && (nodeIds.has(edge.fromNodeId) || nodeIds.has(edge.toNodeId)),
  );

  // Who and what this person is connected to, on any graph.
  const subjectOfNode = new Map(
    workspace.nodes.filter((node) => !node.deleted).map((node) => [node.id, node.subjectId]),
  );
  const linked = new Set<string>();
  for (const edge of edges) {
    for (const nodeId of [edge.fromNodeId, edge.toNodeId]) {
      const subject = subjectOfNode.get(nodeId);
      if (subject && subject !== person.id) linked.add(subject);
    }
  }
  const connections = workspace.people.filter((other) => linked.has(other.id));
  const groups = workspace.groups.filter((group) => !group.deleted && linked.has(group.id));

  const { mapping } = workspace.settings;
  const filled = workspace.contactFields.filter(
    (field) =>
      field.header !== "WMT ID" &&
      field.header !== mapping.name &&
      (person.values[field.header] ?? "").trim() !== "",
  );
  const rowUrl = `https://docs.google.com/spreadsheets/d/${fileId}/edit#gid=${workspace.settings.contactSheetId}&range=A${person.row}`;

  if (mode === "edit" && canEdit) {
    return (
      <section className="person-panel" aria-label={`Edit ${person.name}`}>
        <header className="person-panel-header">
          <h2>Edit {person.name}</h2>
        </header>
        <PersonForm
          workspace={workspace}
          person={person}
          onCancel={() => setMode("read")}
          onSave={async (changes) => {
            if (Object.keys(changes).length > 0) await onEditPerson(person.id, changes);
            setMode("read");
          }}
        />
        {confirming ? (
          <div className="confirm delete-person-confirm">
            <p>
              Delete {person.name}, {counted(logs.length, "log")} and{" "}
              {counted(edges.length, "connection")}?
            </p>
            <button
              type="button"
              className="danger"
              onClick={() => {
                setConfirming(false);
                void onDeletePerson(person.id);
              }}
            >
              Delete it
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button type="button" className="icon-link danger delete-person" onClick={() => setConfirming(true)}>
            <Trash2 size={16} aria-hidden="true" />
            Delete person
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="person-panel" aria-label={`Person details for ${person.name}`}>
      <header className="person-panel-header">
        <div className="person-title">
          <h2>{person.name}</h2>
          {canEdit && (
            <button type="button" className="icon-link" onClick={() => setMode("edit")}>
              <Pencil size={15} aria-hidden="true" />
              Edit
            </button>
          )}
        </div>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      {filled.length > 0 && (
        <dl className="person-values">
          {filled.map((field) => (
            <div key={field.header}>
              <dt>{field.header}</dt>
              <dd>{person.values[field.header]}</dd>
            </div>
          ))}
        </dl>
      )}

      <AssessmentChart logs={workspace.logs} personId={person.id} />

      <LogsList
        logs={workspace.logs}
        logFields={workspace.logFields}
        people={workspace.people}
        personId={person.id}
        canEdit={canEdit}
        meEmail={meEmail}
        onAdd={onAddLog}
        onEdit={onEditLog}
        onDelete={onDeleteLog}
      />

      {(connections.length > 0 || groups.length > 0) && (
        <section className="person-section">
          <h3>Connections</h3>
          <ul className="person-links">
            {connections.map((other) => (
              <li key={other.id}>
                <button type="button" className="text-link" onClick={() => onOpenPerson(other.id)}>
                  {other.name}
                </button>
              </li>
            ))}
            {groups.map((group) => (
              <li key={group.id}>
                <button type="button" className="text-link" onClick={onOpenGroups}>
                  {group.name}
                </button>{" "}
                (group)
              </li>
            ))}
          </ul>
        </section>
      )}

      <a className="person-sheet-link" href={rowUrl} target="_blank" rel="noreferrer">
        Open row in Sheets
      </a>
    </section>
  );
}
