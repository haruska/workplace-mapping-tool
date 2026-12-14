import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ASSESSMENT_COLORS, ASSESSMENT_LABELS, ASSESSMENT_LEVELS } from "../graph/appearance";
import { applyOptionToggle } from "../model/fields";
import type { Field, Log, Person } from "../model/types";
import type { LogChanges, LogDraft } from "../sync/store";
import { FieldInput } from "./FieldEditor";
import { localDate } from "./localDate";

export interface LogsListProps {
  logs: Log[];
  logFields: Field[];
  people: Person[];
  personId: string;
  canEdit: boolean;
  meEmail?: string | null;
  /** Resolves to the new log's ID. */
  onAdd: (log: LogDraft) => unknown;
  onEdit: (id: string, changes: LogChanges) => Promise<unknown>;
  onDelete: (id: string) => unknown;
}

const HIGHLIGHT_MS = 2500;

interface LogFormValues {
  date: string;
  notes: string;
  assessment: Log["assessment"];
  organizerId: string | null;
  values: Record<string, string>;
}

interface LogFormProps {
  initial: LogFormValues;
  logFields: Field[];
  people: Person[];
  onSave: (values: LogFormValues) => unknown;
  onCancel: () => void;
  onDelete?: () => void;
}

/** One form for logging a new conversation and editing an existing one. */
function LogForm({ initial, logFields, people, onSave, onCancel, onDelete }: LogFormProps) {
  const [form, setForm] = useState(initial);
  const [confirming, setConfirming] = useState(false);
  const notes = useRef<HTMLTextAreaElement>(null);
  useEffect(() => notes.current?.focus(), []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return;
    void onSave(form);
  }

  const organizer = people.find((person) => person.id === form.organizerId);

  return (
    <form className="log-form" onSubmit={submit}>
      <label className="editor-field">
        Date
        <input
          type="date"
          required
          value={form.date}
          onChange={(event) => setForm({ ...form, date: event.currentTarget.value })}
        />
      </label>
      <label className="editor-field">
        Notes
        <textarea
          ref={notes}
          rows={3}
          value={form.notes}
          onChange={(event) => setForm({ ...form, notes: event.currentTarget.value })}
        />
      </label>
      <fieldset className="assessment-chips">
        <legend>Assessment</legend>
        {[...ASSESSMENT_LEVELS, null].map((level) => (
          <label key={level ?? "none"} className={form.assessment === level ? "chip chip-on" : "chip"}>
            <input
              type="radio"
              name="assessment"
              checked={form.assessment === level}
              onChange={() => setForm({ ...form, assessment: level })}
            />
            {level === null ? "None" : ASSESSMENT_LABELS[level]}
          </label>
        ))}
      </fieldset>
      {logFields.map((field) => (
        <FieldInput
          key={field.header}
          field={field}
          value={form.values[field.header] ?? ""}
          onChange={async (value) => {
            setForm((previous) => {
              const current = previous.values[field.header] ?? "";
              const next = typeof value === "string" ? value : applyOptionToggle(current, value);
              return { ...previous, values: { ...previous.values, [field.header]: next } };
            });
          }}
        />
      ))}
      <details className="log-organizer">
        <summary>Organizer: {organizer?.name ?? "none"}</summary>
        <label className="editor-field">
          Organizer
          <select
            value={form.organizerId ?? ""}
            onChange={(event) => setForm({ ...form, organizerId: event.currentTarget.value || null })}
          >
            <option value="">(none)</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </select>
        </label>
      </details>
      <div className="form-actions">
        <button type="submit" className="primary">
          Save
        </button>
        <button type="button" className="text-link" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {onDelete &&
        (confirming ? (
          <div className="confirm">
            <p>Delete this conversation?</p>
            <button type="button" className="danger" onClick={onDelete}>
              Delete it
            </button>
            <button type="button" className="text-link" onClick={() => setConfirming(false)}>
              Keep it
            </button>
          </div>
        ) : (
          <button type="button" className="icon-link danger" onClick={() => setConfirming(true)}>
            <Trash2 size={16} aria-hidden="true" />
            Delete conversation
          </button>
        ))}
    </form>
  );
}

/** Notes past about four lines are clamped until "More" is clicked. */
function NoteText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280 || text.split("\n").length > 4;
  return (
    <>
      <p className={long && !open ? "log-notes log-notes-clamped" : "log-notes"}>{text}</p>
      {long && (
        <button type="button" className="text-link log-more" onClick={() => setOpen(!open)}>
          {open ? "Less" : "More"}
        </button>
      )}
    </>
  );
}

/** A person's conversations, newest first, logged and edited in place. */
export function LogsList({
  logs,
  logFields,
  people,
  personId,
  canEdit,
  meEmail,
  onAdd,
  onEdit,
  onDelete,
}: LogsListProps) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const entries = logs
    .filter((log) => !log.deleted && log.personId === personId)
    .sort((left, right) => right.date.localeCompare(left.date) || right.row - left.row);

  useEffect(() => {
    if (highlight === null) return;
    const timer = setTimeout(() => setHighlight(null), HIGHLIGHT_MS);
    return () => clearTimeout(timer);
  }, [highlight]);

  const me = people.find(
    (person) =>
      meEmail !== null &&
      meEmail !== undefined &&
      person.email !== undefined &&
      person.email.trim().toLowerCase() === meEmail.trim().toLowerCase(),
  );

  async function add(values: LogFormValues) {
    setAdding(false);
    const id = await onAdd({ personId, ...values });
    if (typeof id === "string") setHighlight(id);
  }

  async function save(log: Log, values: LogFormValues) {
    const changes: LogChanges = {};
    if (values.date !== log.date) changes.date = values.date;
    if (values.notes !== log.notes) changes.notes = values.notes;
    if (values.assessment !== log.assessment) changes.assessment = values.assessment;
    if (values.organizerId !== log.organizerId) changes.organizerId = values.organizerId;
    const fieldChanges = Object.fromEntries(
      Object.entries(values.values).filter(([header, value]) => value !== (log.values[header] ?? "")),
    );
    if (Object.keys(fieldChanges).length) changes.values = fieldChanges;
    setEditing(null);
    if (Object.keys(changes).length) {
      await onEdit(log.id, changes);
      setHighlight(log.id);
    }
  }

  return (
    <section className="person-section log-list">
      <div className="person-section-header">
        <h3>Conversations</h3>
        {canEdit && !adding && (
          <button
            type="button"
            className="icon-link"
            onClick={() => {
              setEditing(null);
              setAdding(true);
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Log conversation
          </button>
        )}
      </div>
      {adding && (
        <LogForm
          initial={{
            date: localDate(new Date()),
            notes: "",
            assessment: null,
            organizerId: me?.id ?? null,
            values: {},
          }}
          logFields={logFields}
          people={people}
          onSave={add}
          onCancel={() => setAdding(false)}
        />
      )}
      {entries.length === 0 && !adding ? (
        <p className="editor-hint">None yet.</p>
      ) : (
        <ul className="log-entries">
          {entries.map((log) =>
            editing === log.id ? (
              <li key={log.id} className="log-entry">
                <LogForm
                  initial={{
                    date: log.date,
                    notes: log.notes,
                    assessment: log.assessment,
                    organizerId: log.organizerId,
                    values: { ...log.values },
                  }}
                  logFields={logFields}
                  people={people}
                  onSave={(values) => save(log, values)}
                  onCancel={() => setEditing(null)}
                  onDelete={() => {
                    setEditing(null);
                    void onDelete(log.id);
                  }}
                />
              </li>
            ) : (
              <li key={log.id} className={highlight === log.id ? "log-entry log-new" : "log-entry"}>
                <div className="log-line">
                  <strong>{log.date}</strong>
                  {log.assessment !== null && (
                    <span
                      className="assessment-badge"
                      style={{ borderColor: ASSESSMENT_COLORS[log.assessment] }}
                    >
                      {ASSESSMENT_LABELS[log.assessment]}
                    </span>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      className="icon-button log-edit"
                      aria-label={`Edit conversation on ${log.date}`}
                      onClick={() => {
                        setAdding(false);
                        setEditing(log.id);
                      }}
                    >
                      <Pencil size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {log.notes !== "" && <NoteText text={log.notes} />}
                {logFields
                  .filter((field) => (log.values[field.header] ?? "") !== "")
                  .map((field) => (
                    <p key={field.header} className="log-value">
                      {field.header}: {log.values[field.header]}
                    </p>
                  ))}
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  );
}
