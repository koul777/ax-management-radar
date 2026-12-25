const letters = (text: string) => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** Every typed word must be in one of the texts. Spaces, middle dots and brackets do not matter, so 훈련계획 finds "훈련 계획". */
export function matchesQuestion(query: string, texts: Array<string | undefined>) {
  const fields = texts.map((text) => letters(text ?? ""));
  return query.split(/\s+/).map(letters).filter(Boolean).every((word) => fields.some((field) => field.includes(word)));
}

export type Cell = string | number | null | undefined;
type Answer = { code: string | number; label: string; n: number | null; share: number | null; weighted_share?: number | null };
type Answers = { valid_n?: number | null; eligible_n?: number | null; missing_n?: number | null; suppressed?: boolean; responses?: Answer[] };

export const answerHeader = ["조사", "연도", "변수", "문항", "집단", "응답 코드", "응답 보기", "응답 수", "유효응답 수", "비율(%)", "가중 비율(%)", "질문 대상 수", "결측 수", "주의"];
const percentCell = (share: number | null | undefined) => share == null ? null : Number((share * 100).toFixed(4));

/** One line per answer, so that 응답 수 ÷ 유효응답 수 gives the percentage on the screen. A hidden group keeps no numbers. */
export function answerRows([survey, year, variable, question, group]: [string, string | number, string, string, string], stats: Answers, caution = ""): Cell[][] {
  const lead = [survey, year, variable, question, group];
  if (!stats.valid_n) return [];
  if (stats.suppressed || stats.valid_n < 5) return [[...lead, null, "가림", null, null, null, null, null, null, "유효응답 5 미만이라 응답 수와 비율을 싣지 않음"]];
  const note = [stats.valid_n < 30 ? "소표본(유효응답 30 미만)" : "", caution].filter(Boolean).join(" · ");
  return (stats.responses ?? []).map((answer) => [...lead, answer.code, answer.label.trim(), answer.n, stats.valid_n, percentCell(answer.share), percentCell(answer.weighted_share), stats.eligible_n, stats.missing_n, note]);
}
