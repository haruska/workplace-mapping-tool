import type { ContactMapping } from "./types";

export function normalizeHeader(header: string): string {
  return Array.from(header)
    .filter((character) => /[\p{L}\p{N}]/u.test(character))
    .join("")
    .toLowerCase();
}

const PEOPLE_SYNONYMS: Record<string, "name" | "email" | "phone"> = {
  name: "name",
  fullname: "name",
  email: "email",
  emailaddress: "email",
  phone: "phone",
  phonenumber: "phone",
  cell: "phone",
  mobile: "phone",
};

export function guessMapping(headers: string[]): ContactMapping | null {
  const mapped: { name?: string; email?: string; phone?: string } = {};
  const assigned = new Set<"name" | "email" | "phone">();

  for (const header of headers) {
    const normalized = normalizeHeader(header);
    const field = Object.hasOwn(PEOPLE_SYNONYMS, normalized)
      ? PEOPLE_SYNONYMS[normalized]
      : undefined;
    if (!field || assigned.has(field)) continue;
    assigned.add(field);
    mapped[field] = header;
  }

  if (!mapped.name) return null;
  return {
    name: mapped.name,
    ...(mapped.email ? { email: mapped.email } : {}),
    ...(mapped.phone ? { phone: mapped.phone } : {}),
  };
}
