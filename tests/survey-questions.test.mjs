import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { answerHeader, answerRows, matchesQuestion, questionMatcher, questionText } from "../app/survey-questions.ts";

const load = async (name) => JSON.parse(await readFile(new URL(`../app/data/${name}.json`, import.meta.url), "utf8"));
const at = (name) => answerHeader.indexOf(name);

test("every line of a downloaded table gives the percentage on the screen when it is calculated again", async () => {
  const groups = [...(await load("wps-explorer")).slices.flatMap((slice) => slice.key_items.flatMap((item) => [item.public, item.private]))];
  for (const name of ["supplemental-public", "supplemental-kipa-digital", "supplemental-personal", "supplemental-workforce"]) groups.push(...(await load(name)).datasets.flatMap((dataset) => dataset.questions.flatMap((question) => question.groups)));
  let lines = 0;
  for (const group of groups) for (const row of answerRows(["조사", 2023, "q", "문항", "집단"], group)) {
    assert.equal(row.length, answerHeader.length);
    assert.ok(row[at("유효응답 수")] >= 5);
    assert.ok(Math.abs(row[at("응답 수")] / row[at("유효응답 수")] * 100 - row[at("비율(%)")]) < 0.0001);
    lines++;
  }
  assert.equal(lines, groups.filter((group) => group.valid_n > 0).reduce((sum, group) => sum + group.responses.length, 0), "no answer is left out");
});

test("a group under five answers leaves neither counts nor its size in the file", () => {
  const responses = [{ code: 1, label: "예", n: 3, share: 0.75 }, { code: 2, label: "아니요", n: 1, share: 0.25 }];
  for (const stats of [{ valid_n: 4, eligible_n: 4, missing_n: 0, responses }, { valid_n: 4, eligible_n: 9, missing_n: 5, suppressed: true, responses }]) {
    const rows = answerRows(["조사", 2023, "q", "문항", "집단"], stats);
    assert.equal(rows.length, 1);
    assert.ok(rows[0].slice(at("응답 수"), at("주의")).every((cell) => cell === null));
  }
  assert.deepEqual(answerRows(["조사", 2023, "q", "문항", "집단"], { valid_n: 0, responses }), []);
  assert.match(String(answerRows(["조사", 2023, "q", "문항", "집단"], { valid_n: 29, responses })[0][at("주의")]), /소표본/);
});

test("questions are found by their words whatever the spacing, and only when every word is there", () => {
  const texts = ["비법정 교육훈련 사전 계획", "eq1004", "교육훈련 계획화", undefined];
  for (const query of ["훈련계획", "훈련 계획", "교육 훈련", "EQ1004", "", "  "]) assert.ok(matchesQuestion(query, texts), query);
  for (const query of ["훈련 채용", "계획 dq1029"]) assert.ok(!matchesQuestion(query, texts), query);
});

test("indexed questions preserve field boundaries, Unicode and all-term matching", () => {
  const key = questionText(["교 육·훈련", undefined, "ＥＱ１００４", "조직 (운영)"]);
  for (const [query, expected] of [["", true], [" · ", true], ["조직운영 훈련", true], ["eq1004 교육", true],
    ["훈련EQ", false], ["eq1004조직", false], ["운영 공공", false]]) {
    assert.equal(questionMatcher(query)(key), expected, query);
  }
});

test("the comparison guide shows each AI-use rate with its own denominator and pairs only the same question", async () => {
  const { default: worker } = await import("../dist/server/index.js");
  const html = await (await worker.fetch(new Request("http://localhost/?view=research"), { ASSETS: { fetch: async () => new Response("", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} })).text();
  const rows = Object.fromEntries([...html.matchAll(/<tr><th scope="row">([^<]+)<\/th>(.*?)<\/tr>/g)].map(([, name, cells]) => [name, cells.replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ")]));
  const questions = (await Promise.all(["supplemental-kipa-digital", "supplemental-personal", "supplemental-workforce"].map(load))).flatMap((bundle) => bundle.datasets.flatMap((dataset) => dataset.questions));
  for (const [name, id, pair] of [["KIPA 2023", "kipa_government_genai_chatbot_2023_q3"], ["KISDI 2023", "kisdi_2023_q23", "KISDI 2024"], ["KISDI 2024", "kisdi_2024_q24", "KISDI 2023"], ["KMP 2023", "kmp_2023_p23k06002"], ["KMP 2024", "kmp_2024_p24d31002"], ["NIA 2024", "2024_q24"]]) {
    const all = questions.find((question) => question.id === id).groups[0], yes = all.responses.find((answer) => String(answer.code) === "1").n;
    assert.ok(rows[name].includes(`${(yes / all.valid_n * 100).toFixed(1)}%`) && rows[name].includes(`${all.valid_n.toLocaleString("ko-KR")} 중 ${yes.toLocaleString("ko-KR")}`), name);
    assert.ok(rows[name].includes(pair ?? "다른 조사와 비교하지 않음"), name);
  }
  assert.match(rows["WPS 공공 2023"], /21\.9%\s+96 중 21/);
  assert.match(rows["WPS 민간 2023"], /6\.6%\s+2,273 중 150/);
});

test("a public-private difference never shows its uncorrected p alone", async () => {
  const { default: worker } = await import("../dist/server/index.js");
  const html = await (await worker.fetch(new Request("http://localhost/?view=ax&section=adoption"), { ASSETS: { fetch: async () => new Response("", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} })).text();
  const rows = [...html.replace(/<!--.*?-->/g, "").matchAll(/<tr><th scope="row">([^<]*근로자 제안제도 운영[^<]*차이)(.*?)<\/tr>/g)].map(([, , cells]) => cells.replace(/<[^>]+>/g, " "));
  assert.equal(rows.length, 2);
  for (const row of rows) assert.match(row, /\.041\s+\.123/);
});
