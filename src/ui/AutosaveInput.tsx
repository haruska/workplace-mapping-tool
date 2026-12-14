import { useState, type ReactNode } from "react";

/** Overlay in-flight edits on the latest sheet value. The store reloads the
 * sheet before each save promise settles, on both success and failure. */
export function usePendingEdits<Edit>(
  stored: string,
  save: (edit: Edit) => Promise<unknown>,
  apply: (value: string, edit: Edit) => string,
) {
  const [pending, setPending] = useState<{ edit: Edit }[]>([]);
  return {
    value: pending.reduce((value, entry) => apply(value, entry.edit), stored),
    submit(edit: Edit) {
      const entry = { edit };
      setPending((edits) => [...edits, entry]);
      const settle = () => setPending((edits) => edits.filter((item) => item !== entry));
      void save(edit).then(settle, settle);
    },
  };
}

interface InputProps {
  value: string;
  onSave: (value: string) => Promise<unknown>;
}

export function AutosaveSelect({
  value,
  onSave,
  options,
}: InputProps & { options: (value: string) => ReactNode }) {
  const pending = usePendingEdits(value, onSave, (_, next) => next);
  return (
    <select value={pending.value} onChange={(event) => pending.submit(event.currentTarget.value)}>
      {options(pending.value)}
    </select>
  );
}

/** Keeps in-progress text across refreshes; only blur or Enter commits it. */
function useDraftText(value: string, onSave: (text: string) => Promise<unknown>) {
  const [draft, setDraft] = useState<{ text: string; baseline: string } | null>(
    null,
  );
  // The draft overlays the stored value only while the stored value is the one the
  // editor started from. A same-cell change from Sheets replaces the draft instead of
  // being overwritten; an unrelated refresh leaves the baseline intact.
  const active = draft !== null && draft.baseline === value;
  return {
    value: active ? draft.text : value,
    edit(text: string) {
      setDraft({ text, baseline: value });
    },
    commit() {
      if (!active || draft.text === value) {
        setDraft(null);
        return;
      }
      // Keep the overlay until the save settles, like selects and dates do.
      const entry = draft;
      const settle = () =>
        setDraft((current) => (current === entry ? null : current));
      void onSave(draft.text).then(settle, settle);
    },
  };
}

export function DraftInput({
  value,
  onSave,
  type = "text",
  required = false,
}: {
  value: string;
  onSave: (value: string) => Promise<unknown>;
  type?: "text" | "number";
  required?: boolean;
}) {
  const draft = useDraftText(value, onSave);
  return (
    <input
      type={type}
      step={type === "number" ? "any" : undefined}
      value={draft.value}
      onChange={(event) => draft.edit(event.currentTarget.value)}
      onBlur={(event) => {
        if (event.currentTarget.validity.badInput) return;
        if (required && event.currentTarget.value.trim() === "") {
          draft.edit(value);
          return;
        }
        draft.commit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

export function DraftTextarea({
  value,
  onSave,
  label,
}: {
  value: string;
  onSave: (value: string) => Promise<unknown>;
  label: string;
}) {
  const draft = useDraftText(value, onSave);
  return (
    <textarea
      aria-label={label}
      value={draft.value}
      onChange={(event) => draft.edit(event.currentTarget.value)}
      onBlur={() => draft.commit()}
    />
  );
}

/** A real calendar date in the only unambiguous form WMT can accept: `YYYY-MM-DD`. */
function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

interface DateInputProps extends InputProps {
  required?: boolean;
  /** Accept only a real ISO calendar date; used by the built-in log date. */
  calendarOnly?: boolean;
}

export function AutosaveDate({
  value,
  onSave,
  required = false,
  calendarOnly = false,
}: DateInputProps) {
  const pending = usePendingEdits(value, onSave, (_, next) => next);
  const [draft, setDraft] = useState<{ text: string; type: "date" | "text" } | null>(null);
  const type = draft?.type ?? (pending.value === "" || /^\d{4}-\d{2}-\d{2}$/.test(pending.value)
    ? "date" : "text");
  function commit(input: HTMLInputElement) {
    const { value: next, validity } = input;
    setDraft(null);
    if (draft === null || validity.badInput) return;
    if (required && next === "") return;
    // A localized stored date stays readable as text, but the built-in log date
    // only accepts a real ISO calendar date; WMT never guesses a locale.
    if (calendarOnly && !isCalendarDate(next)) return;
    if (next !== pending.value) pending.submit(next);
  }
  return (
    <input
      type={type}
      value={draft?.text ?? pending.value}
      onChange={(event) => setDraft({ text: event.currentTarget.value, type })}
      onBlur={(event) => commit(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit(event.currentTarget);
        }
      }}
    />
  );
}
