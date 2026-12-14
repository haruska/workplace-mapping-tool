import type { Field, Graph, Workspace } from "../model/types";

export interface GraphAppearanceChanges {
  solid?: string;
  dashed?: string;
  dotted?: string;
  colorBy?: string | null;
  shapeBy?: string | null;
}

export interface GraphPanelProps {
  workspace: Workspace;
  graph: Graph;
  canEdit: boolean;
  onRename: (title: string) => unknown;
  onAppearance: (changes: GraphAppearanceChanges) => unknown;
  onDelete: () => unknown;
}

const TEXT_FIELDS = [
  ["solid", "Solid means"],
  ["dashed", "Dashed means"],
  ["dotted", "Dotted means"],
] as const;

function colorChoices(workspace: Workspace): Field[] {
  return workspace.contactFields.filter(
    (field) => field.type === "select" || field.type === "multiselect",
  );
}

function shapeChoices(workspace: Workspace): Field[] {
  return workspace.contactFields.filter((field) => field.type === "select");
}

export function GraphPanel({
  workspace,
  graph,
  canEdit,
  onRename,
  onAppearance,
  onDelete,
}: GraphPanelProps) {
  return (
    <section className="graph-settings">
      <h2>Graph settings</h2>
      <label className="editor-field">
        Title
        <input
          key={graph.title}
          defaultValue={graph.title}
          disabled={!canEdit}
          onBlur={(event) => {
            const value = event.currentTarget.value.trim();
            if (value && value !== graph.title) void onRename(value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </label>
      {TEXT_FIELDS.map(([field, label]) => (
        <label className="editor-field" key={field}>
          {label}
          <input
            key={graph[field]}
            defaultValue={graph[field]}
            disabled={!canEdit}
            onBlur={(event) => {
              const value = event.currentTarget.value;
              if (value !== graph[field]) void onAppearance({ [field]: value });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
        </label>
      ))}
      <label className="editor-field">
        Color by
        <select
          value={graph.colorBy ?? ""}
          disabled={!canEdit}
          onChange={(event) => {
            const value = event.currentTarget.value;
            void onAppearance({ colorBy: value === "" ? null : value });
          }}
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
          value={graph.shapeBy ?? ""}
          disabled={!canEdit}
          onChange={(event) => {
            const value = event.currentTarget.value;
            void onAppearance({ shapeBy: value === "" ? null : value });
          }}
        >
          <option value="">None</option>
          {shapeChoices(workspace).map((field) => (
            <option key={field.header} value={field.header}>
              {field.header}
            </option>
          ))}
        </select>
      </label>
      {canEdit && (
        <button
          type="button"
          className="delete-graph"
          onClick={() => {
            if (
              window.confirm(
                `Delete "${graph.title}" and remove its nodes and relationships from the workspace?`,
              )
            ) {
              void onDelete();
            }
          }}
        >
          Delete graph
        </button>
      )}
    </section>
  );
}
