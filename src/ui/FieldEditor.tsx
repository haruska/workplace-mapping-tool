import { useEffect, useState } from "react";
import { applyOptionToggle, selectedOptions, type OptionToggle } from "../model/fields";
import type { Field, FieldType } from "../model/types";
import {
  AutosaveDate,
  AutosaveSelect,
  DraftInput,
  usePendingEdits,
} from "./AutosaveInput";

const FIELD_TYPES: Array<[FieldType, string]> = [
  ["text", "Text"],
  ["select", "Select"],
  ["multiselect", "Multiselect"],
  ["numeric", "Numeric"],
  ["date", "Date"],
];

interface FieldInputProps {
  field: Field;
  value: string;
  onChange: (value: string | OptionToggle) => Promise<unknown>;
  /** Formula cells are read-only in WMT. */
  formula?: boolean;
  /** Viewers get plain text instead of controls. */
  disabled?: boolean;
  /** A blank value is never saved; the stored value comes back on blur. */
  required?: boolean;
}

/** One editable field value, chosen by the field's Sheets-derived type. */
export function FieldInput({
  field,
  value,
  onChange,
  formula = false,
  disabled = false,
  required = false,
}: FieldInputProps) {
  if (disabled) {
    return (
      <div className="editor-field">
        <span className="field-label">{field.header}</span>
        <span className="field-value">{value || "—"}</span>
      </div>
    );
  }

  if (formula) {
    return (
      <div className="editor-field">
        <span className="field-label">{field.header}</span>
        <span className="field-value">{value || "—"}</span>
        <small className="field-hint">Formula in Sheets</small>
      </div>
    );
  }

  switch (field.type) {
    case "select":
      return (
        <label className="editor-field">
          {field.header}
          <AutosaveSelect
            value={value}
            onSave={onChange}
            options={(current) => (
              <>
                <option value="">(none)</option>
                {current !== "" && !field.options.includes(current) && (
                  <option value={current}>{current}</option>
                )}
                {field.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </>
            )}
          />
        </label>
      );
    case "multiselect":
      return <Multiselect field={field} value={value} onChange={onChange} />;
    case "date":
      return (
        <label className="editor-field">
          {field.header}
          <AutosaveDate value={value} onSave={onChange} required={required} />
        </label>
      );
    case "numeric":
      return (
        <label className="editor-field">
          {field.header}
          <DraftInput value={value} type="number" onSave={onChange} />
        </label>
      );
    default:
      return (
        <label className="editor-field">
          {field.header}
          <DraftInput value={value} required={required} onSave={onChange} />
        </label>
      );
  }
}

function Multiselect({ field, value, onChange }: Pick<FieldInputProps, "field" | "value" | "onChange">) {
  const pending = usePendingEdits(value, onChange, applyOptionToggle);
  const selected = new Set(selectedOptions(pending.value));
  const all = [...field.options, ...[...selected].filter((option) => !field.options.includes(option))];
  if (all.length === 0)
    return (
      <label className="editor-field">
        {field.header} (comma-separated)
        <DraftInput value={value} onSave={onChange} />
      </label>
    );
  return (
    <fieldset className="editor-options">
      <legend>{field.header}</legend>
      {all.map((option) => (
        <label key={option}>
          <input
            type="checkbox"
            checked={selected.has(option)}
            onChange={(event) => pending.submit({ option, checked: event.currentTarget.checked })}
          />
          {option}
        </label>
      ))}
    </fieldset>
  );
}

interface OptionAdderProps {
  field: Field;
  spreadsheetUrl: string;
  onAddOption: (option: string) => void;
}

/** Adds a dropdown option in WMT, or links to Sheets when the options come from a range. */
export function OptionAdder({ field, spreadsheetUrl, onAddOption }: OptionAdderProps) {
  const [option, setOption] = useState("");

  if (field.optionsFromRange) {
    return (
      <p className="editor-hint">
        Options come from a range in Sheets.{" "}
        <a href={spreadsheetUrl} target="_blank" rel="noreferrer">
          Edit options in Sheets
        </a>
      </p>
    );
  }

  return (
    <form
      className="option-add"
      onSubmit={(event) => {
        event.preventDefault();
        const value = option.trim();
        if (!value) return;
        onAddOption(value);
        setOption("");
      }}
    >
      <input
        aria-label={`New option for ${field.header}`}
        placeholder="New option"
        value={option}
        onChange={(event) => setOption(event.currentTarget.value)}
      />
      <button type="submit" aria-label={`Add option to ${field.header}`} disabled={!option.trim()}>
        Add
      </button>
    </form>
  );
}

interface FieldAdminProps {
  field: Field;
  spreadsheetUrl: string;
  onRenameField: (to: string) => unknown;
  onAddOption: (option: string) => unknown;
  onRenameOption: (from: string, to: string) => unknown;
  onRemoveOption: (option: string) => unknown;
}

/** Renames a contact or log field and manages its dropdown options. */
export function FieldAdmin({
  field,
  spreadsheetUrl,
  onRenameField,
  onAddOption,
  onRenameOption,
  onRemoveOption,
}: FieldAdminProps) {
  const [name, setName] = useState(field.header);
  useEffect(() => setName(field.header), [field.header]);
  const trimmed = name.trim();
  const choices = field.type === "select" || field.type === "multiselect";
  return (
    <div className="field-admin">
      <form
        className="field-rename"
        onSubmit={(event) => {
          event.preventDefault();
          if (!trimmed || trimmed === field.header) return;
          void onRenameField(trimmed);
        }}
      >
        <input
          aria-label={`Field name: ${field.header}`}
          value={name}
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <button
          type="submit"
          disabled={!trimmed || trimmed === field.header}
        >
          Rename field
        </button>
      </form>
      {choices && (
        <>
          <OptionAdder
            field={field}
            spreadsheetUrl={spreadsheetUrl}
            onAddOption={onAddOption}
          />
          {!field.optionsFromRange && field.options.length > 0 && (
            <ul className="option-admin">
              {field.options.map((option) => (
                <OptionRow
                  key={option}
                  field={field}
                  option={option}
                  onRenameOption={onRenameOption}
                  onRemoveOption={onRemoveOption}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

function OptionRow({
  field,
  option,
  onRenameOption,
  onRemoveOption,
}: {
  field: Field;
  option: string;
  onRenameOption: (from: string, to: string) => unknown;
  onRemoveOption: (option: string) => unknown;
}) {
  const [value, setValue] = useState(option);
  useEffect(() => setValue(option), [option]);
  const trimmed = value.trim();
  return (
    <li>
      <input
        aria-label={`Option ${option} of ${field.header}`}
        value={value}
        onChange={(event) => setValue(event.currentTarget.value)}
      />
      <button
        type="button"
        disabled={!trimmed || trimmed === option}
        onClick={() => void onRenameOption(option, trimmed)}
      >
        Rename option
      </button>
      <button type="button" onClick={() => void onRemoveOption(option)}>
        Remove option
      </button>
    </li>
  );
}

interface AddFieldProps {
  onAddField: (header: string, type: FieldType, options: string[]) => void;
  heading?: string;
  /** Keeps a person form and a log form's labels distinct. */
  labelPrefix?: string;
  placeholder?: string;
}

/** Adds a real column to the contact tab or the logs tab through WMT. */
export function AddField({
  onAddField,
  heading = "Add a field",
  labelPrefix = "Field",
  placeholder = "For example, Department",
}: AddFieldProps) {
  const [header, setHeader] = useState("");
  const [type, setType] = useState<FieldType>("text");
  const [options, setOptions] = useState("");
  const needsOptions = type === "select" || type === "multiselect";

  return (
    <form
      className="add-field"
      onSubmit={(event) => {
        event.preventDefault();
        const name = header.trim();
        if (!name) return;
        onAddField(
          name,
          type,
          needsOptions
            ? options
                .split(",")
                .map((option) => option.trim())
                .filter(Boolean)
            : [],
        );
        setHeader("");
        setOptions("");
        setType("text");
      }}
    >
      <h3>{heading}</h3>
      <label className="editor-field">
        {labelPrefix} name
        <input
          value={header}
          placeholder={placeholder}
          onChange={(event) => setHeader(event.currentTarget.value)}
        />
      </label>
      <label className="editor-field">
        {labelPrefix} type
        <select value={type} onChange={(event) => setType(event.currentTarget.value as FieldType)}>
          {FIELD_TYPES.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {needsOptions && (
        <label className="editor-field">
          {labelPrefix} options
          <input
            value={options}
            placeholder="Comma-separated options"
            onChange={(event) => setOptions(event.currentTarget.value)}
          />
        </label>
      )}
      <button type="submit" disabled={!header.trim()}>
        Add {labelPrefix.toLowerCase()}
      </button>
    </form>
  );
}
