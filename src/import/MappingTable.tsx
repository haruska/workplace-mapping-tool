import type { Workspace } from "../model/types";
import {
  columnSamples,
  importableFields,
  kindFields,
  targetFromKey,
  targetKey,
  type ColumnTarget,
  type ImportKind,
  type NewFieldType,
} from "./importModel";

const newFieldTypes: Array<{ value: NewFieldType; label: string }> = [
  { value: "text", label: "Text" },
  { value: "numeric", label: "Number" },
  { value: "date", label: "Date" },
];

export interface MappingTableProps {
  table: { headers: string[]; rows: string[][] };
  kind: ImportKind;
  workspace: Workspace;
  columns: ColumnTarget[];
  onChange: (column: number, target: ColumnTarget) => void;
}

export function MappingTable({
  table,
  kind,
  workspace,
  columns,
  onChange,
}: MappingTableProps) {
  const fields = importableFields(kind, workspace);
  return (
    <table className="mapping-table">
      <thead>
        <tr>
          <th scope="col">Column</th>
          <th scope="col">Sample values</th>
          <th scope="col">Import as</th>
        </tr>
      </thead>
      <tbody>
        {table.headers.map((header, column) => {
          const target = columns[column] ?? { type: "ignore" };
          const name = header || `(column ${column + 1})`;
          return (
            <tr key={column}>
              <th scope="row">{name}</th>
              <td className="mapping-samples">
                {columnSamples(table, column).join(", ")}
              </td>
              <td>
                <div className="mapping-target">
                  <select
                    aria-label={`Import ${name} as`}
                    value={targetKey(target)}
                    onChange={(event) =>
                      onChange(
                        column,
                        targetFromKey(event.currentTarget.value, header),
                      )
                    }
                  >
                    <option value="ignore">Ignore</option>
                    {kindFields[kind].map((field) => (
                      <option key={field.name} value={`field:${field.name}`}>
                        {field.label}
                      </option>
                    ))}
                    {fields.map((field) => (
                      <option
                        key={field.header}
                        value={`column:${field.header}`}
                      >
                        {field.header}
                      </option>
                    ))}
                    {kind !== "edges" && (
                      <option value="new">New field…</option>
                    )}
                  </select>
                  {target.type === "newColumn" && (
                    <select
                      aria-label={`Kind of new field ${name}`}
                      value={target.fieldType}
                      onChange={(event) =>
                        onChange(column, {
                          ...target,
                          fieldType: event.currentTarget
                            .value as NewFieldType,
                        })
                      }
                    >
                      {newFieldTypes.map(({ value, label }) => (
                        <option key={value} value={value}>
                          {label}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
