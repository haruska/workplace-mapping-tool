import { choiceFields, isGroupingField } from "../model/groups";
import type { Field, FieldType, Workspace } from "../model/types";
import { AddField, FieldAdmin } from "./FieldEditor";

type FieldTab = "contact" | "logs";

export interface FieldsPageProps {
  workspace: Workspace;
  fileId: string;
  onBack: () => void;
  onAddField: (where: FieldTab, header: string, type: FieldType, options: string[]) => unknown;
  onRenameField: (where: FieldTab, header: string, to: string) => unknown;
  onAddOption: (where: FieldTab, header: string, option: string) => unknown;
  onRenameOption: (where: FieldTab, header: string, from: string, to: string) => unknown;
  onRemoveOption: (where: FieldTab, header: string, option: string) => unknown;
  /** Turns a dropdown People field on or off as a source of groups. */
  onSetGrouping: (header: string, on: boolean) => unknown;
}

/** Configuration of the People (Contacts tab) and conversation (Logs tab) columns. */
export function FieldsPage({
  workspace,
  fileId,
  onBack,
  onAddField,
  onRenameField,
  onAddOption,
  onRenameOption,
  onRemoveOption,
  onSetGrouping,
}: FieldsPageProps) {
  const choices = choiceFields(workspace);
  const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${fileId}/edit`;

  function admin(where: FieldTab, field: Field) {
    return (
      <FieldAdmin
        key={field.header}
        field={field}
        spreadsheetUrl={spreadsheetUrl}
        onRenameField={(to) => onRenameField(where, field.header, to)}
        onAddOption={(option) => onAddOption(where, field.header, option)}
        onRenameOption={(from, to) => onRenameOption(where, field.header, from, to)}
        onRemoveOption={(option) => onRemoveOption(where, field.header, option)}
      />
    );
  }

  return (
    <section className="fields-page">
      <button type="button" className="text-link back-link" onClick={onBack}>
        ← Back to People
      </button>
      <h2>Fields</h2>
      <section>
        <h3>People fields</h3>
        {workspace.contactFields.filter((field) => field.header !== "WMT ID").map((field) => admin("contact", field))}
        <AddField onAddField={(header, type, options) => void onAddField("contact", header, type, options)} />
      </section>
      {choices.length > 0 && (
        <section>
          <h3>Groups</h3>
          {choices.map((field) => (
            <label key={field.header} className="grouping-field">
              <input
                type="checkbox"
                checked={isGroupingField(workspace, field.header)}
                onChange={(event) => void onSetGrouping(field.header, event.currentTarget.checked)}
              />
              Show {field.header} in Groups
            </label>
          ))}
        </section>
      )}
      <section>
        <h3>Conversation fields</h3>
        {workspace.logFields.map((field) => admin("logs", field))}
        <AddField
          heading="Add a conversation field"
          labelPrefix="Log field"
          placeholder="For example, Outcome"
          onAddField={(header, type, options) => void onAddField("logs", header, type, options)}
        />
      </section>
    </section>
  );
}
