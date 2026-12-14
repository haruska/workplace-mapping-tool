import { describe, expect, it } from "vitest";
import { guessMapping, normalizeHeader } from "./mapping";

describe("normalizeHeader", () => {
  it("keeps alphanumerics and lowercases", () => {
    expect(normalizeHeader("Full Name")).toBe("fullname");
    expect(normalizeHeader("E-mail Address")).toBe("emailaddress");
    expect(normalizeHeader("  Cell #  ")).toBe("cell");
  });
});

describe("guessMapping", () => {
  it("guesses name, email, and phone from the desktop prototype's synonyms", () => {
    expect(guessMapping(["Full Name", "E-mail Address", "Cell", "Dept"])).toEqual({
      name: "Full Name",
      email: "E-mail Address",
      phone: "Cell",
    });
  });

  it("returns null when no header looks like a name", () => {
    expect(guessMapping(["E-mail Address", "Cell", "Dept"])).toBeNull();
  });

  it("uses each header for at most one mapped field, first match wins", () => {
    expect(guessMapping(["Email", "Email Address", "Phone", "Name"])).toEqual({
      name: "Name",
      email: "Email",
      phone: "Phone",
    });
  });
});
