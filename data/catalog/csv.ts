/** Minimal RFC-4180 CSV parser for the song catalog. Rows end with LF or CRLF. */
export function parseCsv(text: string): string[][] {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let line = 1;
  // "start": nothing read for this field yet; "closed": just after a closing quote.
  let state: "start" | "unquoted" | "quoted" | "closed" = "start";
  let quoteLine = 0;

  const endField = () => {
    row.push(field);
    field = "";
    state = "start";
  };
  const endRow = () => {
    endField();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === "\n") line++;
    if (state === "quoted") {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else state = "closed";
    } else if (c === ",") {
      endField();
    } else if (c === "\n") {
      endRow();
    } else if (c === "\r" && input[i + 1] === "\n") {
      continue;
    } else if (state === "closed") {
      throw new Error(`CSV: unexpected character after closing quote on line ${line}`);
    } else if (c === '"') {
      if (state !== "start") throw new Error(`CSV: stray quote on line ${line}`);
      state = "quoted";
      quoteLine = line;
    } else {
      field += c;
      state = "unquoted";
    }
  }

  // TypeScript does not track assignments made inside the closures above.
  const last = state as "start" | "unquoted" | "quoted" | "closed";
  if (last === "quoted") {
    throw new Error(`CSV: unterminated quote opened on line ${quoteLine}`);
  }
  // Flush a final row that has no trailing newline.
  if (row.length > 0 || last !== "start") endRow();
  return rows;
}

/** Parses CSV whose first row is the header into one object per data row. */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const [header, ...rows] = parseCsv(text);
  if (!header) return [];
  return rows.map((row, i) => {
    if (row.length !== header.length) {
      // Row numbers are 1-based and count the header.
      throw new Error(`CSV: row ${i + 2} has ${row.length} fields, expected ${header.length}`);
    }
    return Object.fromEntries(header.map((name, j) => [name, row[j] ?? ""]));
  });
}
