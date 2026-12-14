import { describe, expect, it } from "vitest";
import { parseSettings, serializeSettings } from "./settings";
import type { Issue, Settings } from "./types";

const settings: Settings = {
  formatVersion: 1,
  contactSheetId: 1001,
  tabs: { groups: 1002, graphs: 1003, nodes: 1004, edges: 1005, logs: 1006 },
  mapping: { name: "Full Name", email: "E-mail Address", phone: "Cell" },
  groupTypes: [
    { id: "gt-department", name: "Department", shape: "rectangle" },
    { id: "gt-shift", name: "Shift", shape: "ellipse" },
  ],
  multiselectColumns: ["Skills", "Languages"],
};

function isIssue(value: Settings | Issue): value is Issue {
  return "kind" in value;
}

describe("settings", () => {
  it("round-trips every setting through the settings grid", () => {
    expect(parseSettings(serializeSettings(settings))).toEqual(settings);
  });

  it("round-trips persisted multiselect options", () => {
    const withOptions: Settings = {
      ...settings,
      multiselectOptions: { Skills: ["Rust", "Go"] },
    };
    expect(parseSettings(serializeSettings(withOptions))).toEqual(withOptions);
  });

  it("serializes settings as key/value rows", () => {
    expect(serializeSettings(settings)).toEqual([
      ["formatVersion", "1"],
      ["contactSheetId", "1001"],
      ["tab.groups", "1002"],
      ["tab.graphs", "1003"],
      ["tab.nodes", "1004"],
      ["tab.edges", "1005"],
      ["tab.logs", "1006"],
      ["contact.name", "Full Name"],
      ["contact.email", "E-mail Address"],
      ["contact.phone", "Cell"],
      ["multiselectColumn", "Skills"],
      ["multiselectColumn", "Languages"],
      ["groupType", "gt-department", "Department", "rectangle"],
      ["groupType", "gt-shift", "Shift", "ellipse"],
    ]);
  });

  it("reports an issue for an unknown format version", () => {
    const parsed = parseSettings([
      ["formatVersion", "2"],
      ["contactSheetId", "1"],
    ]);

    expect(isIssue(parsed)).toBe(true);
    if (isIssue(parsed)) {
      expect(parsed.kind).toBe("malformed-row");
      expect(parsed.tab).toBe("WMT Settings");
      expect(parsed.message).toContain("formatVersion");
    }
  });
});
