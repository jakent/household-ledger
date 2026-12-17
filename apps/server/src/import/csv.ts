/** RFC 4180 CSV text to rows of cells: quoted fields may hold commas, quotes ("") and newlines; a BOM and CRLF are tolerated. No I/O. */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let i = 0;
  const endRow = () => { row.push(cell); cell = ""; rows.push(row); row = []; };
  while (i < src.length) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\r") { if (src[i + 1] === "\n") i++; endRow(); }
    else if (c === "\n") endRow();
    else cell += c;
    i++;
  }
  if (quoted) throw new Error("The CSV ends inside a quoted field (unterminated quote).");
  if (cell !== "" || row.length) endRow();
  return rows;
}
