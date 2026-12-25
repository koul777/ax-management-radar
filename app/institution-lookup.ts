export type AgencyRecord = { sourceId: string; name: string; category: string; subtype: string | null; evaluationYear: number; grade: string; status: string; sourcePage: number };
export type LocalRecord = { sourceRowNumber: number; name: string; evaluationYear: number; performanceYear: number; grade: string; status: "graded" | "not_applicable" | "other"; nameCollision: boolean; notes: string };
export type AgencyRow = { key: string; names: string[]; types: string[]; records: Record<string, AgencyRecord> };
export type LocalRow = { row: number; name: string; note: string; records: Record<number, LocalRecord> };

const plain = (name: string) => name.normalize("NFKC").trim();
/** Company-form words and marks, spaces, middle dots, punctuation and letter case do not tell institutions apart. */
const spelling = (name: string) => plain(name).replace(/^(?:재단|사단|학교)법인/, "").replace(/\((?:주|재|사)\)|주식회사|[\s·ㆍ•.,()-]/g, "").toLowerCase();

/** One institution, one key: also drops a short name in brackets, as in "에스알(SR)". It never maps a former name or an abbreviation written alone. */
export function nameKey(name: string) {
  return spelling(plain(name).replace(/\([A-Za-z&]+\)$/, ""));
}

/** One line per institution. Grades stay in their own evaluation column and are never combined. */
export function agencyRows(records: AgencyRecord[]): AgencyRow[] {
  const rows = new Map<string, AgencyRow>();
  for (const record of records) {
    const key = nameKey(record.name), row = rows.get(key) ?? { key, names: [], types: [], records: {} };
    // Two rows of one evaluation are two institutions, whatever their spelling.
    const target = row.records[record.sourceId] ? { key: `${key}/${record.sourceId}/${record.name}`, names: [], types: [], records: {} } : row;
    const type = [record.category, record.subtype].filter((value, index, list) => value && list.indexOf(value) === index).join(" · ");
    if (!target.names.includes(record.name)) target.names.push(record.name);
    if (!target.types.includes(type)) target.types.push(type);
    target.records[record.sourceId] = record;
    rows.set(target.key, target);
  }
  return [...rows.values()];
}

/** One line per source row number, so institutions that share a name stay apart. */
export function localRows(records: LocalRecord[]): LocalRow[] {
  const rows = new Map<string, LocalRow>();
  for (const record of records) {
    const key = `${record.sourceRowNumber}/${record.name}`, row = rows.get(key) ?? { row: record.sourceRowNumber, name: record.name, note: "", records: {} };
    if (record.nameCollision || record.notes) row.note = record.nameCollision ? "이름이 같은 기관이 더 있고 원문에 지역이 없어 이 표로는 어느 곳인지 구분할 수 없음" : record.notes;
    row.records[record.evaluationYear] = record;
    rows.set(key, row);
  }
  return [...rows.values()];
}

export function matchesName(names: string[], query: string) {
  const key = spelling(query), typed = plain(query);
  return key ? names.some((name) => spelling(name).includes(key)) : !typed || names.some((name) => plain(name).includes(typed));
}

/** Excel reads the BOM as UTF-8. A leading formula character is neutralised. */
export function toCsv(rows: Array<Array<string | number>>) {
  return `\uFEFF${rows.map((row) => row.map((value) => {
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  }).join(",")).join("\r\n")}\r\n`;
}
