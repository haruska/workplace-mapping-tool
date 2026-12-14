import { useState } from "react";
import { ASSESSMENT_LABELS, ASSESSMENT_LEVELS } from "../graph/appearance";
import type { Field, FieldType, Log, Person } from "../model/types";
import type { LogChanges, LogDraft } from "../sync/store";
import { AutosaveDate, AutosaveSelect, DraftTextarea } from "./AutosaveInput";
import { AddField, FieldAdmin, FieldInput } from "./FieldEditor";
import { localDate } from "./localDate";

export interface LogsListProps {
  logs: Log[];
  logFields: Field[];
  people: Person[];
  personId: string;
  canEdit: boolean;
  meEmail?: string | null;
  fileId: string;
  onAdd: (log: LogDraft) => unknown;
  onEdit: (id: string, changes: LogChanges) => Promise<unknown>;
  onDelete: (id: string) => unknown;
  onAddField: (header: string, type: FieldType, options: string[]) => unknown;
  onAddOption: (header: string, option: string) => unknown;
  onRenameField: (header: string, to: string) => unknown;
  onRenameOption: (header: string, from: string, to: string) => unknown;
  onRemoveOption: (header: string, option: string) => unknown;
}

export function LogsList({
  logs,
  logFields,
  people,
  personId,
  canEdit,
  meEmail,
  fileId,
  onAdd,
  onEdit,
  onDelete,
  onAddField,
  onAddOption,
  onRenameField,
  onRenameOption,
  onRemoveOption,
}: LogsListProps) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const entries = logs
    .filter((log) => !log.deleted && log.personId === personId)
    .sort((left, right) => right.date.localeCompare(left.date) || right.row - left.row);

  function addLog() {
    const organizer = people.find(
      (person) =>
        meEmail !== null &&
        meEmail !== undefined &&
        person.email !== undefined &&
        person.email.trim().toLowerCase() === meEmail.trim().toLowerCase(),
    );
    onAdd({
      personId,
      organizerId: organizer?.id ?? null,
      date: localDate(new Date()),
      notes: "",
      assessment: null,
    });
  }

  return (
    <section className="log-list">
      <div className="log-list-header">
        <h3>Conversations</h3>
        {canEdit && (
          <button type="button" className="primary" onClick={addLog}>
            Log conversation
          </button>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="editor-hint">No logs yet.</p>
      ) : (
        <ul className="log-entries">
          {entries.map((log) => (
            <li key={log.id} className="log-entry">
              {canEdit ? (
                <>
                  <label className="editor-field">
                    Date
                    <AutosaveDate
                      value={log.date}
                      required
                      calendarOnly
                      onSave={(date) => onEdit(log.id, { date })}
                    />
                  </label>
                  <label className="editor-field">
                    Organizer
                    <AutosaveSelect
                      value={log.organizerId ?? ""}
                      onSave={(organizerId) => onEdit(log.id, { organizerId: organizerId || null })}
                      options={() => (
                        <>
                          <option value="">(none)</option>
                          {people.map((person) => (
                            <option key={person.id} value={person.id}>
                              {person.name}
                            </option>
                          ))}
                        </>
                      )}
                    />
                  </label>
                  <label className="editor-field">
                    Assessment
                    <AutosaveSelect
                      value={log.assessment === null ? "" : String(log.assessment)}
                      onSave={(raw) => {
                        const level = ASSESSMENT_LEVELS.find((candidate) => String(candidate) === raw);
                        return onEdit(log.id, { assessment: level ?? null });
                      }}
                      options={() => (
                        <>
                          <option value="">—</option>
                          {ASSESSMENT_LEVELS.map((level) => (
                            <option key={level} value={level}>
                              {level} – {ASSESSMENT_LABELS[level]}
                            </option>
                          ))}
                        </>
                      )}
                    />
                  </label>
                  <label className="editor-field">
                    Notes
                    <DraftTextarea
                      label="Notes"
                      value={log.notes}
                      onSave={(notes) => onEdit(log.id, { notes })}
                    />
                  </label>
                  {logFields.map((field) => (
                    <FieldInput
                      key={field.header}
                      field={field}
                      value={log.values[field.header] ?? ""}
                      formula={field.formula[log.row - 2] === true}
                      onChange={(value) =>
                        onEdit(log.id, {
                          values: { [field.header]: value },
                        })
                      }
                    />
                  ))}
                  {confirming === log.id ? (
                    <div className="confirm">
                      <p>Delete this log? It moves to Trash and keeps its row in the sheet.</p>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          setConfirming(null);
                          void onDelete(log.id);
                        }}
                      >
                        Delete it
                      </button>
                      <button type="button" onClick={() => setConfirming(null)}>
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button type="button" className="danger" onClick={() => setConfirming(log.id)}>
                      Delete log
                    </button>
                  )}
                </>
              ) : (
                <div className="log-readonly">
                  <p>
                    <strong>{log.date}</strong>
                    {log.assessment === null
                      ? " · Not assessed"
                      : ` · ${ASSESSMENT_LABELS[log.assessment]}`}
                  </p>
                  <p>{people.find((person) => person.id === log.organizerId)?.name ?? "No organizer"}</p>
                  {log.notes !== "" && <p className="log-notes">{log.notes}</p>}
                  {logFields.map((field) => (
                    <p key={field.header}>
                      {field.header}: {log.values[field.header] || "—"}
                    </p>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && logFields.length > 0 && (
        <section className="log-field-admin">
          <h4>Log fields</h4>
          {logFields.map((field) => (
            <FieldAdmin
              key={field.header}
              field={field}
              spreadsheetUrl={`https://docs.google.com/spreadsheets/d/${fileId}/edit`}
              onRenameField={(to) => onRenameField(field.header, to)}
              onAddOption={(option) => onAddOption(field.header, option)}
              onRenameOption={(from, to) =>
                onRenameOption(field.header, from, to)
              }
              onRemoveOption={(option) =>
                onRemoveOption(field.header, option)
              }
            />
          ))}
        </section>
      )}
      {canEdit && (
        <AddField
          heading="Add a log field"
          labelPrefix="Log field"
          placeholder="For example, Outcome"
          onAddField={(header, type, options) => void onAddField(header, type, options)}
        />
      )}
    </section>
  );
}
