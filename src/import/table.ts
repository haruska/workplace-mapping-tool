/**
 * Parse a CSV or TSV table, detecting the delimiter from its first record.
 *
 * A UTF-8 BOM is stripped, header cells are trimmed, short rows are padded
 * with empty cells, and long rows are truncated to the header width. Blank
 * records are retained so import errors can refer to their original row numbers.
 */
export function parseTable(text: string): { headers: string[]; rows: string[][] } {
  const body = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const delimiter = detectDelimiter(body);
  const records = parseRecords(body, delimiter);
  const header = records.shift();
  if (!header) throw new Error("No header row");
  const headers = header.map((cell) => cell.trim());
  const width = headers.length;
  const rows = records.map((record) => {
    const row = record.slice(0, width);
    while (row.length < width) row.push("");
    return row;
  });
  return { headers, rows };
}

/**
 * Decode file bytes as UTF-8, dropping a leading BOM.
 *
 * Non-UTF-8 input (e.g. Windows-1252 from older Excel) is refused rather than
 * replaced lossily, so accented names are never silently corrupted.
 */
export function decodeUtf8(bytes: Uint8Array): string {
  const body =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new Error(
      'File is not UTF-8 — re-save it as "CSV UTF-8" and try again',
    );
  }
}

/**
 * Tab or comma for the input.
 *
 * The quote-aware scan decides first. When it says comma but the input has a
 * tab, the two readings can disagree about where quotes open (after a comma
 * under CSV, only after a tab under TSV), so tab wins if it gives the header
 * and first data row the same width of 2+ fields while comma does not.
 */
function detectDelimiter(text: string): string {
  const scanned = scanDelimiter(text);
  if (
    scanned === "," &&
    text.includes("\t") &&
    consistentWidth(text, "\t") &&
    !consistentWidth(text, ",")
  )
    return "\t";
  return scanned;
}

/** The header has 2+ fields and the first data row has as many. */
function consistentWidth(text: string, delimiter: string): boolean {
  const [header, row] = parseRecords(text, delimiter);
  return header !== undefined && row !== undefined && header.length >= 2 && header.length === row.length;
}

/**
 * Tab if the first record contains one outside quotes, else comma.
 *
 * Mirrors the table parser: a quote opens a quoted field only at the start of
 * a field, `""` inside a quoted field is an escaped quote, and the first record
 * ends at the first line break outside quotes.
 */
function scanDelimiter(text: string): string {
  let quoted = false;
  let fieldStart = true;
  for (let i = 0; i < text.length; i++) {
    const character = text[i];
    if (quoted) {
      if (character === '"') {
        if (text[i + 1] === '"') i++;
        else quoted = false;
      }
      continue;
    }
    if (character === '"' && fieldStart) {
      quoted = true;
    } else if (character === "\t") {
      return "\t";
    } else if (character === ",") {
      fieldStart = true;
      continue;
    } else if (character === "\n" || character === "\r") {
      break;
    }
    fieldStart = false;
  }
  return ",";
}

/** Parse every nonempty record, preserving empty cells and quoted line breaks. */
function parseRecords(text: string, delimiter: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let fieldStart = true;
  let recordHasContent = false;

  for (let i = 0; i < text.length; ) {
    const character = text[i];
    if (quoted) {
      if (character === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          quoted = false;
          fieldStart = false;
          i++;
        }
      } else {
        field += character;
        i++;
      }
      continue;
    }
    if (character === '"' && fieldStart) {
      quoted = true;
      fieldStart = false;
      recordHasContent = true;
      i++;
    } else if (character === delimiter) {
      record.push(field);
      field = "";
      fieldStart = true;
      recordHasContent = true;
      i++;
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[i + 1] === "\n") i++;
      i++;
      record.push(field);
      if (recordHasContent) records.push(record);
      record = [];
      field = "";
      fieldStart = true;
      recordHasContent = false;
    } else {
      field += character;
      fieldStart = false;
      recordHasContent = true;
      i++;
    }
  }

  if (recordHasContent) {
    record.push(field);
    records.push(record);
  }
  return records;
}
