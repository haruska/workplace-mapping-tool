import type { Issue } from "../model/types";
import type { Tab } from "../sync/tabs";

export interface NeedsAttentionProps {
  issues: Issue[];
  canEdit: boolean;
  onResolveDuplicate: (tab: Tab, keepRow: number, id: string) => unknown;
}

/** Everything WMT cannot safely repair alone, including duplicate WMT IDs. */
export function NeedsAttention({ issues, canEdit, onResolveDuplicate }: NeedsAttentionProps) {
  const duplicates = new Map<string, Issue[]>();
  const messages: Issue[] = [];
  for (const issue of issues) {
    if (issue.kind === "duplicate-id" && issue.id !== undefined) {
      const key = `${issue.tab}\u0000${issue.id}`;
      duplicates.set(key, [...(duplicates.get(key) ?? []), issue]);
    } else {
      messages.push(issue);
    }
  }
  if (issues.length === 0) return null;

  return (
    <section className="needs-attention" aria-labelledby="needs-attention-heading">
      <h2 id="needs-attention-heading">Needs attention</h2>
      {messages.length > 0 && (
        <ul>
          {messages.map((issue, index) => (
            <li key={`${issue.tab}-${issue.row}-${index}`}>{issue.message}</li>
          ))}
        </ul>
      )}
      {[...duplicates.entries()].map(([key, group]) => {
        const first = group[0];
        const id = first.id ?? "";
        return (
          <div className="duplicate" key={key}>
            <p>{first.message}</p>
            <p>
              Choose the row that keeps this WMT ID. The other rows get new IDs and stay in the
              sheet.
            </p>
            {canEdit &&
              group.map((issue) => (
                <button
                  key={issue.row}
                  type="button"
                  onClick={() =>
                    void onResolveDuplicate(issue.tab as Tab, issue.row, id)
                  }
                >
                  Keep row {issue.row}
                </button>
              ))}
          </div>
        );
      })}
    </section>
  );
}
