import { useState } from "react";
import { AssessmentChart } from "../graph/AssessmentChart";
import type { FieldType, Person, Workspace } from "../model/types";
import type { FieldChanges, LogChanges, LogDraft } from "../sync/store";
import { AddField, FieldAdmin, FieldInput } from "./FieldEditor";
import { LogsList } from "./LogsList";

export interface PersonPanelProps {
  workspace: Workspace;
  person: Person;
  fileId: string;
  canEdit: boolean;
  meEmail?: string | null;
  onClose: () => void;
  onEditPerson: (id: string, changes: FieldChanges) => Promise<unknown>;
  onDeletePerson: (id: string) => unknown;
  onAddField: (header: string, type: FieldType, options: string[]) => unknown;
  onAddLogField: (header: string, type: FieldType, options: string[]) => unknown;
  onAddLogOption: (header: string, option: string) => unknown;
  onAddOption: (header: string, option: string) => unknown;
  onRenameField: (header: string, to: string) => unknown;
  onRenameOption: (header: string, from: string, to: string) => unknown;
  onRemoveOption: (header: string, option: string) => unknown;
  onRenameLogField: (header: string, to: string) => unknown;
  onRenameLogOption: (header: string, from: string, to: string) => unknown;
  onRemoveLogOption: (header: string, option: string) => unknown;
  onAddLog: (log: LogDraft) => unknown;
  onEditLog: (id: string, changes: LogChanges) => Promise<unknown>;
  onDeleteLog: (id: string) => unknown;
}

function counted(count: number, label: string): string {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

export function PersonPanel({
  workspace,
  person,
  fileId,
  canEdit,
  meEmail,
  onClose,
  onEditPerson,
  onDeletePerson,
  onAddField,
  onAddLogField,
  onAddLogOption,
  onAddOption,
  onRenameField,
  onRenameOption,
  onRemoveOption,
  onRenameLogField,
  onRenameLogOption,
  onRemoveLogOption,
  onAddLog,
  onEditLog,
  onDeleteLog,
}: PersonPanelProps) {
  const [confirming, setConfirming] = useState(false);

  const nodeIds = new Set(
    workspace.nodes
      .filter((node) => !node.deleted && node.subjectId === person.id)
      .map((node) => node.id),
  );
  const logs = workspace.logs.filter((log) => !log.deleted && log.personId === person.id).length;
  const edges = workspace.edges.filter(
    (edge) => !edge.deleted && (nodeIds.has(edge.fromNodeId) || nodeIds.has(edge.toNodeId)),
  ).length;

  const { mapping } = workspace.settings;
  const identityHeaders = new Set(
    [mapping.name, mapping.email, mapping.phone].filter((header): header is string =>
      Boolean(header),
    ),
  );
  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${fileId}/edit`;
  const rowUrl = `${spreadsheetUrl}#gid=${workspace.settings.contactSheetId}&range=A${person.row}`;

  return (
    <section className="person-panel" aria-label={`Person details for ${person.name}`}>
      <header className="person-panel-header">
        <h2>{person.name}</h2>
        <button type="button" className="close-details" onClick={onClose}>
          Close details
        </button>
      </header>
      <a className="person-sheet-link" href={rowUrl} target="_blank" rel="noreferrer">
        Open row in Sheets
      </a>

      <div className="person-fields">
        {workspace.contactFields
          .filter((field) => field.header !== "WMT ID")
          .map((field) => (
            <div className="person-field" key={field.header}>
              <FieldInput
                field={field}
                value={person.values[field.header] ?? ""}
                disabled={!canEdit}
                formula={field.formula[person.row - 2] === true}
                required={field.header === mapping.name}
                onChange={async (value) => {
                  const next = typeof value === "string" && identityHeaders.has(field.header)
                    ? value.trim() : value;
                  if (field.header === mapping.name && next === "") return;
                  await onEditPerson(person.id, { [field.header]: next });
                }}
              />
              {canEdit && (
                <FieldAdmin
                  field={field}
                  spreadsheetUrl={spreadsheetUrl}
                  onRenameField={(to) => onRenameField(field.header, to)}
                  onAddOption={(option) => onAddOption(field.header, option)}
                  onRenameOption={(from, to) =>
                    onRenameOption(field.header, from, to)
                  }
                  onRemoveOption={(option) =>
                    onRemoveOption(field.header, option)
                  }
                />
              )}
            </div>
          ))}
      </div>

      {canEdit && (
        <AddField
          onAddField={(header, type, options) => void onAddField(header, type, options)}
        />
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
        onAddField={onAddLogField}
        onAddOption={onAddLogOption}
        fileId={fileId}
        onRenameField={onRenameLogField}
        onRenameOption={onRenameLogOption}
        onRemoveOption={onRemoveLogOption}
      />

      {canEdit &&
        (confirming ? (
          <div className="confirm delete-person-confirm">
            <p>
              Deleting {person.name} marks {counted(logs, "log")}, {counted(nodeIds.size, "node")},
              and {counted(edges, "edge")} deleted, then erases their contact cells. WMT never
              removes rows: the contact row stays as a blank row in the sheet, and Empty Trash
              erases the rest.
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
          <button type="button" className="danger delete-person" onClick={() => setConfirming(true)}>
            Delete person
          </button>
        ))}
    </section>
  );
}
