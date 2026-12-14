import { useRef, useState, type FormEvent } from "react";
import { applyOptionToggle } from "../model/fields";
import type { Field, Person, Workspace } from "../model/types";
import { FieldInput } from "./FieldEditor";

export interface PersonFormProps {
  workspace: Workspace;
  /** The person being edited; omit to add a new one. */
  person?: Person;
  onSave: (values: Record<string, string>) => unknown;
  onCancel: () => void;
}

/** Edits the values of existing People fields; columns are managed on the Fields page. */
export function PersonForm({ workspace, person, onSave, onCancel }: PersonFormProps) {
  const { mapping } = workspace.settings;
  const fields = workspace.contactFields.filter((field) => field.header !== "WMT ID");
  const draft = useRef<Record<string, string>>({});
  const [, rerender] = useState(0);
  const [missingName, setMissingName] = useState(false);

  const valueOf = (field: Field) => draft.current[field.header] ?? person?.values[field.header] ?? "";

  function submit(event: FormEvent) {
    event.preventDefault();
    const identity = new Set([mapping.name, mapping.email, mapping.phone].filter(Boolean));
    const changes = Object.fromEntries(
      Object.entries(draft.current).map(([header, value]) => [header, identity.has(header) ? value.trim() : value]),
    );
    const name = changes[mapping.name] ?? person?.values[mapping.name] ?? "";
    if (name.trim() === "") {
      setMissingName(true);
      return;
    }
    void onSave(changes);
  }

  return (
    <form className="person-form" onSubmit={submit} noValidate>
      {fields.map((field) => (
        <div className="person-field" key={field.header}>
          <FieldInput
            field={field}
            value={valueOf(field)}
            formula={person !== undefined && field.formula[person.row - 2] === true}
            onChange={async (value) => {
              draft.current[field.header] =
                typeof value === "string" ? value : applyOptionToggle(valueOf(field), value);
              if (field.header === mapping.name) setMissingName(false);
              rerender((count) => count + 1);
            }}
          />
        </div>
      ))}
      {missingName && <p className="import-error" role="alert">Enter a name.</p>}
      <div className="form-actions">
        <button type="submit" className="primary">
          Save
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
