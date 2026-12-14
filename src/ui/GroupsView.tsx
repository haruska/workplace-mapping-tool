import { useEffect, useState, type FormEvent } from "react";
import type { Group, GroupType, Shape, Workspace } from "../model/types";
import type { WmtStore } from "../sync/store";

export type GroupsActions = Pick<
  WmtStore["actions"],
  | "addGroup"
  | "renameGroup"
  | "setGroupType"
  | "deleteGroup"
  | "addGroupType"
  | "editGroupType"
  | "removeGroupType"
>;

export interface GroupsViewProps {
  workspace: Workspace;
  canEdit: boolean;
  actions: GroupsActions;
}

const SHAPES: Array<{ value: Shape; label: string }> = [
  { value: "rectangle", label: "Rectangle" },
  { value: "ellipse", label: "Ellipse" },
  { value: "diamond", label: "Diamond" },
];

export function GroupsView({ workspace, canEdit, actions }: GroupsViewProps) {
  const groups = workspace.groups.filter((group) => !group.deleted);
  const types = workspace.settings.groupTypes;
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState(
    () => workspace.settings.groupTypes[0]?.id ?? "",
  );
  const [typeName, setTypeName] = useState("");
  const [typeShape, setTypeShape] = useState<Shape>("rectangle");
  const selectedType = types.some((type) => type.id === typeId)
    ? typeId
    : (types[0]?.id ?? "");

  function addGroup(event: FormEvent) {
    event.preventDefault();
    if (name.trim() === "" || selectedType === "") return;
    void actions.addGroup(name, selectedType);
    setName("");
  }

  function addType(event: FormEvent) {
    event.preventDefault();
    if (typeName.trim() === "") return;
    void actions.addGroupType(typeName, typeShape);
    setTypeName("");
    setTypeShape("rectangle");
  }

  return (
    <section className="groups-view">
      <header className="workbench-hero">
        <div>
          <p className="eyebrow">GROUPS</p>
          <h2>Groups</h2>
          <p>
            Represent departments, shifts, and committees as nodes on your graphs.
          </p>
        </div>
      </header>

      <div className="groups-columns">
        <section>
          <h3>Groups</h3>
          {groups.length === 0 ? (
            <p className="empty-state">
              No groups yet.{canEdit ? " Add one below." : " An editor can add groups."}
            </p>
          ) : (
            <ul className="group-list">
              {groups.map((group) => (
                <GroupRow
                  key={group.id}
                  group={group}
                  types={types}
                  canEdit={canEdit}
                  onRename={(value) => actions.renameGroup(group.id, value)}
                  onType={(value) => actions.setGroupType(group.id, value)}
                  onDelete={() => actions.deleteGroup(group.id)}
                />
              ))}
            </ul>
          )}
          {canEdit && (
            <form className="group-add" onSubmit={addGroup}>
              <label className="editor-field">
                New group name
                <input
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                />
              </label>
              <label className="editor-field">
                New group type
                <select
                  value={selectedType}
                  onChange={(event) => setTypeId(event.currentTarget.value)}
                >
                  {types.map((type) => (
                    <option key={type.id} value={type.id}>
                      {type.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="primary"
                disabled={name.trim() === "" || selectedType === ""}
              >
                Add group
              </button>
            </form>
          )}
        </section>

        <section>
          <h3>Group types</h3>
          {types.length === 0 ? (
            <p className="empty-state">No group types yet.</p>
          ) : (
            <ul className="group-type-list">
              {types.map((type) => (
                <GroupTypeRow
                  key={type.id}
                  type={type}
                  canEdit={canEdit}
                  onSave={(changes) => actions.editGroupType(type.id, changes)}
                  onDelete={() => actions.removeGroupType(type.id)}
                />
              ))}
            </ul>
          )}
          {canEdit && (
            <form className="group-add" onSubmit={addType}>
              <label className="editor-field">
                New type name
                <input
                  value={typeName}
                  onChange={(event) => setTypeName(event.currentTarget.value)}
                />
              </label>
              <label className="editor-field">
                New type shape
                <select
                  value={typeShape}
                  onChange={(event) =>
                    setTypeShape(event.currentTarget.value as Shape)
                  }
                >
                  {SHAPES.map((shape) => (
                    <option key={shape.value} value={shape.value}>
                      {shape.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="submit"
                className="primary"
                disabled={typeName.trim() === ""}
              >
                Add group type
              </button>
            </form>
          )}
        </section>
      </div>
    </section>
  );
}

function GroupRow({
  group,
  types,
  canEdit,
  onRename,
  onType,
  onDelete,
}: {
  group: Group;
  types: GroupType[];
  canEdit: boolean;
  onRename: (name: string) => unknown;
  onType: (typeId: string) => unknown;
  onDelete: () => unknown;
}) {
  return (
    <li>
      <label className="editor-field">
        Group name
        <input
          aria-label={`Group name: ${group.name}`}
          key={group.name}
          defaultValue={group.name}
          disabled={!canEdit}
          onBlur={(event) => {
            const value = event.currentTarget.value.trim();
            if (value && value !== group.name) void onRename(value);
          }}
        />
      </label>
      <label className="editor-field">
        Group type
        <select
          aria-label={`Group type: ${group.name}`}
          value={group.typeId}
          disabled={!canEdit}
          onChange={(event) => void onType(event.currentTarget.value)}
        >
          {types.map((type) => (
            <option key={type.id} value={type.id}>
              {type.name}
            </option>
          ))}
        </select>
      </label>
      {canEdit && (
        <button
          type="button"
          className="danger"
          aria-label={`Delete group: ${group.name}`}
          onClick={() => {
            if (window.confirm(`Delete the group "${group.name}"?`)) void onDelete();
          }}
        >
          Delete
        </button>
      )}
    </li>
  );
}

function GroupTypeRow({
  type,
  canEdit,
  onSave,
  onDelete,
}: {
  type: GroupType;
  canEdit: boolean;
  onSave: (changes: { name?: string; shape?: Shape }) => Promise<unknown>;
  onDelete: () => unknown;
}) {
  const [name, setName] = useState(type.name);
  const [shape, setShape] = useState(type.shape);
  const [dirty, setDirty] = useState<{ name?: boolean; shape?: boolean }>({});

  // A teammate's change to a field this form has not touched replaces its draft.
  useEffect(() => {
    if (!dirty.name) setName(type.name);
  }, [type.name, dirty.name]);
  useEffect(() => {
    if (!dirty.shape) setShape(type.shape);
  }, [type.shape, dirty.shape]);

  function save() {
    const changes: { name?: string; shape?: Shape } = {};
    if (name.trim() !== type.name) changes.name = name;
    if (shape !== type.shape) changes.shape = shape;
    if (Object.keys(changes).length === 0) return;
    void onSave(changes).then(() => setDirty({}), () => undefined);
  }

  return (
    <li>
      <label className="editor-field">
        Type name
        <input
          aria-label={`Type name: ${type.name}`}
          value={name}
          disabled={!canEdit}
          onChange={(event) => {
            setDirty((current) => ({ ...current, name: true }));
            setName(event.currentTarget.value);
          }}
        />
      </label>
      <label className="editor-field">
        Shape
        <select
          aria-label={`Shape: ${type.name}`}
          value={shape}
          disabled={!canEdit}
          onChange={(event) => {
            setDirty((current) => ({ ...current, shape: true }));
            setShape(event.currentTarget.value as Shape);
          }}
        >
          {SHAPES.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {canEdit && (
        <>
          <button
            type="button"
            disabled={name.trim() === ""}
            onClick={save}
          >
            Save type
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => {
              if (window.confirm(`Remove the group type "${type.name}"?`)) {
                void onDelete();
              }
            }}
          >
            Remove type
          </button>
        </>
      )}
    </li>
  );
}
