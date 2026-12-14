import { relationships } from "./appearance";
import { LineSwatch } from "./EdgePanel";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Field, Graph, Workspace } from "../model/types";

export interface GraphAppearanceChanges {
  solid?: string;
  dashed?: string;
  dotted?: string;
  colorBy?: string | null;
  shapeBy?: string | null;
}

export interface GraphEditPageProps {
  workspace: Workspace;
  graph: Graph;
  onRename: (title: string) => unknown;
  onAppearance: (changes: GraphAppearanceChanges) => unknown;
  onDelete: () => unknown;
  /** Back to the graph, after Save, Cancel, or Delete. */
  onDone: () => void;
}

const TEXT_FIELDS = [
  ["solid", "Solid line"],
  ["dashed", "Dashed line"],
  ["dotted", "Dotted line"],
] as const;

type Draft = {
  title: string;
  solid: string;
  dashed: string;
  dotted: string;
  colorBy: string;
  shapeBy: string;
};

function colorChoices(workspace: Workspace): Field[] {
  return workspace.contactFields.filter(
    (field) => field.type === "select" || field.type === "multiselect",
  );
}

function shapeChoices(workspace: Workspace): Field[] {
  return workspace.contactFields.filter((field) => field.type === "select");
}

function draftOf(graph: Graph): Draft {
  const name = (style: "solid" | "dashed" | "dotted") =>
    relationships(graph).find((relationship) => relationship.style === style)?.name ?? "";
  return {
    title: graph.title,
    solid: name("solid"),
    dashed: name("dashed"),
    dotted: name("dotted"),
    colorBy: graph.colorBy ?? "",
    shapeBy: graph.shapeBy ?? "",
  };
}

/** Only the settings that differ from the saved graph. */
export function appearanceChanges(graph: Graph, draft: Draft): GraphAppearanceChanges {
  const changes: GraphAppearanceChanges = {};
  for (const [field] of TEXT_FIELDS) if (draft[field] !== graph[field]) changes[field] = draft[field];
  const colorBy = draft.colorBy === "" ? null : draft.colorBy;
  const shapeBy = draft.shapeBy === "" ? null : draft.shapeBy;
  if (colorBy !== (graph.colorBy ?? null)) changes.colorBy = colorBy;
  if (shapeBy !== (graph.shapeBy ?? null)) changes.shapeBy = shapeBy;
  return changes;
}

export function GraphEditPage({
  workspace,
  graph,
  onRename,
  onAppearance,
  onDelete,
  onDone,
}: GraphEditPageProps) {
  const [draft, setDraft] = useState(() => draftOf(graph));
  const [saving, setSaving] = useState(false);
  const set = (field: keyof Draft) => (value: string) =>
    setDraft((current) => ({ ...current, [field]: value }));

  async function save(event: FormEvent) {
    event.preventDefault();
    const title = draft.title.trim();
    if (!title) return;
    setSaving(true);
    try {
      if (title !== graph.title) await onRename(title);
      const changes = appearanceChanges(graph, draft);
      if (Object.keys(changes).length) await onAppearance(changes);
      onDone();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="graph-page" onSubmit={save}>
      <BackLink onClick={onDone} />
      <h2>Edit graph</h2>
      <label className="editor-field">
        Title
        <input
          value={draft.title}
          required
          onChange={(event) => set("title")(event.currentTarget.value)}
        />
      </label>
      <fieldset className="editor-options relationship-fields">
        <legend>Relationships</legend>
        <p className="editor-hint">Up to three. Leave one blank to stop offering it.</p>
        {TEXT_FIELDS.map(([field, label]) => (
          <label className="editor-field" key={field}>
            <span>
              <LineSwatch style={field} />
              {label}
            </span>
            <input
              value={draft[field]}
              onChange={(event) => set(field)(event.currentTarget.value)}
            />
          </label>
        ))}
      </fieldset>
      <label className="editor-field">
        Color by
        <select
          value={draft.colorBy}
          onChange={(event) => set("colorBy")(event.currentTarget.value)}
        >
          <option value="">None</option>
          <option value="assessment">Assessment</option>
          {colorChoices(workspace).map((field) => (
            <option key={field.header} value={field.header}>
              {field.header}
            </option>
          ))}
        </select>
      </label>
      <label className="editor-field">
        Shape by
        <select
          value={draft.shapeBy}
          onChange={(event) => set("shapeBy")(event.currentTarget.value)}
        >
          <option value="">None</option>
          {shapeChoices(workspace).map((field) => (
            <option key={field.header} value={field.header}>
              {field.header}
            </option>
          ))}
        </select>
      </label>
      <div className="graph-page-actions">
        <button type="submit" className="primary" disabled={saving || !draft.title.trim()}>
          Save
        </button>
        <button type="button" className="icon-link" onClick={onDone}>
          Cancel
        </button>
        <button
          type="button"
          className="icon-link danger delete-graph"
          onClick={() => {
            if (
              window.confirm(
                `Delete "${graph.title}" and remove its nodes and relationships from the workspace?`,
              )
            ) {
              void Promise.resolve(onDelete()).then(onDone);
            }
          }}
        >
          <Trash2 size={16} aria-hidden="true" />
          Delete graph
        </button>
      </div>
    </form>
  );
}

function BackLink({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="icon-link graph-back" onClick={onClick}>
      <ArrowLeft size={16} aria-hidden="true" />
      Back to graph
    </button>
  );
}

export interface NewGraphPageProps {
  onCreate: (title: string) => Promise<unknown> | unknown;
  /** Called with the new graph's ID, or nothing on Cancel. */
  onDone: (id?: string) => void;
}

export function NewGraphPage({ onCreate, onDone }: NewGraphPageProps) {
  const [title, setTitle] = useState("");
  const [saving, setSaving] = useState(false);

  async function create(event: FormEvent) {
    event.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const id = await onCreate(trimmed);
      if (typeof id === "string") onDone(id);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="graph-page" onSubmit={create}>
      <BackLink onClick={() => onDone()} />
      <h2>New graph</h2>
      <label className="editor-field">
        Title
        <input
          value={title}
          required
          autoFocus
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
      </label>
      <div className="graph-page-actions">
        <button type="submit" className="primary" disabled={saving || !title.trim()}>
          <Plus size={16} aria-hidden="true" />
          Create graph
        </button>
        <button type="button" className="icon-link" onClick={() => onDone()}>
          Cancel
        </button>
      </div>
    </form>
  );
}
