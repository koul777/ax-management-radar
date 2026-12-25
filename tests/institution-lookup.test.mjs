import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { agencyRows, localRows, matchesName, nameKey, toCsv } from "../app/institution-lookup.ts";

const data = JSON.parse(await readFile(new URL("../app/data/public-institution-innovation.json", import.meta.url), "utf8"));
const catalog = JSON.parse(await readFile(new URL("../research/innovation-data-pack/data/source-catalog.json", import.meta.url), "utf8"));

test("institution lines keep every published evaluation record exactly once", () => {
  const rows = agencyRows(data.agency.records);
  assert.equal(rows.flatMap((row) => Object.values(row.records)).length, data.agency.records.length);
  assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
  const local = localRows(data.localEnterprise.records);
  assert.equal(local.length, 430);
  assert.ok(local.every((row) => Object.keys(row.records).length === 5));
  assert.equal(local.filter((row) => row.name === "고성군상수도").length, 2, "homonymous institutions stay apart");
});

test("spelling differences find the same institution without guessing abbreviations", () => {
  const rows = agencyRows(data.agency.records), find = (query) => rows.filter((row) => matchesName(row.names, query));
  for (const query of ["한전KDN(주)", "한전 kdn", "한전KDN㈜"]) assert.deepEqual(find(query).map((row) => row.names[0]), ["한전KDN(주)"], query);
  assert.deepEqual(Object.keys(find("(주)강원랜드")[0].records), ["D01", "D02", "D03"]);
  assert.equal(find("경기도고양시").length, 1);
  assert.equal(find("LH").length, 0);
  assert.equal(find("   ").length, rows.length);
  assert.equal(find("()").length, 0, "punctuation alone is not an empty search");
  assert.equal(nameKey("한국등산·트레킹지원센터"), nameKey("한국등산 트레킹지원센터"));
});

test("an institution published with and without its legal form takes one line with all three grades", () => {
  const rows = agencyRows(data.agency.records), find = (query) => rows.filter((row) => matchesName(row.names, query));
  for (const query of ["재단법인건설기술교육원", "재단법인 국악방송", "한국에너지재단", "한국통계정보원", "에스알", "SR"]) {
    assert.deepEqual(find(query).map((row) => Object.keys(row.records).sort()), [["D01", "D02", "D03"]], query);
  }
  assert.ok(find("재단법인").length >= 8, "typing only the legal form still lists the names that contain it");
  assert.notEqual(nameKey("국립울진해양과학관"), nameKey("국립해양과학관"), "a possibly renamed institution is not guessed");
});

test("a shared name says why the two lines cannot be told apart, and the first screen names the lookup", async () => {
  assert.deepEqual(localRows(data.localEnterprise.records).filter((row) => row.note).map((row) => [row.name, /원문에 지역이 없어/.test(row.note)]), [["고성군상수도", true], ["고성군상수도", true]]);
  assert.match(await page(""), /기관별 평가등급 조회/);
  assert.equal(((await page("?view=public-institutions")).match(/<details class="public-detail">/g) ?? []).length, 3, "detail sections start closed");
  // The result has to appear where the name is typed, not below the grade distribution.
  const html = await page("?view=public-institutions"), at = (text) => html.indexOf(text);
  for (const [search, table, choice] of [["기관별 평가 조회 조건", "기관별 평가 등급 조회 결과", "등급 분포를 볼 평가<"], ["지방공기업 평가 조회 조건", "지방공기업 평가 등급 조회 결과", "등급 분포를 볼 평가연도<"]])
    assert.ok(at(search) > 0 && at(search) < at(table) && at(table) < at(choice), search);
});

test("p values and coefficients written in the text are the ones in the analysis", async () => {
  for (const [screen, analysis] of [["central-local-dashboard.tsx", "central-local-analysis.json"], ["public-private-dashboard.tsx", "innovation-analysis.json"]]) {
    const source = await readFile(new URL(`../app/${screen}`, import.meta.url), "utf8"), values = { p: [], β: [] };
    JSON.parse(await readFile(new URL(`../app/data/${analysis}`, import.meta.url), "utf8"), (key, value) => {
      if (typeof value === "number") { if (key === "beta") values.β.push(value); else if (/(?:^|_)p$/.test(key)) values.p.push(value); }
      return value;
    });
    const written = [...source.matchAll(/(p|β)\s*=\s*([−-]?)\.(\d+)/g)];
    assert.ok(written.length > 10);
    for (const [text, symbol, minus, digits] of written) {
      const number = Number(`${minus ? "-" : ""}0.${digits}`);
      assert.ok(values[symbol].some((value) => Math.abs(value - number) <= 0.5 * 10 ** -digits.length + 1e-9), `${screen}: ${text}`);
    }
  }
});

test("two rows of one evaluation are never merged even when only the spelling differs", () => {
  const base = { sourceId: "D01", category: "공기업", subtype: null, evaluationYear: 2025, status: "graded", sourcePage: 1 };
  assert.equal(agencyRows([{ ...base, name: "가나 공사", grade: "우수" }, { ...base, name: "가나공사", grade: "미흡" }]).length, 2);
});

test("downloads open in Korean Excel and cannot start a formula", () => {
  assert.equal(toCsv([["=1+1", 'a"b', "가,나", -1]]), "\uFEFF'=1+1,\"a\"\"b\",\"가,나\",-1\r\n");
});

test("the displayed collection date is the date in the source catalog", () => {
  for (const source of Object.values(data.sources)) assert.equal(source.retrievedOn, catalog.find((row) => row.source_id === source.id).retrieved_on);
});

async function page(query) {
  const { default: worker } = await import("../dist/server/index.js");
  return (await worker.fetch(new Request(`http://localhost/${query}`, { headers: { accept: "text/html" } }), { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } }, { waitUntil() {}, passThroughOnException() {} })).text();
}

test("links between screens are ordinary addresses that also switch inside the page", async () => {
  const html = await page("?view=public-institutions");
  for (const view of ["public-data", "ax", "klips"]) assert.match(html, new RegExp(`<a href="/\\?view=${view}">`), view);
  assert.match(await page("?view=research"), /<a class="research-data-link" href="\/\?view=public-data&amp;year=2019">/);
  // vinext 1.0.0-beta.2: a click on next/link throws "e is not a function" and the link does nothing.
  for (const name of (await readdir(new URL("../app", import.meta.url))).filter((file) => /\.tsx?$/.test(file))) {
    assert.doesNotMatch(await readFile(new URL(`../app/${name}`, import.meta.url), "utf8"), /from ["']next\/link["']/, name);
  }
});

test("a published percentage keeps the decimals the data says to keep", async () => {
  const html = await page("?view=public-institutions");
  assert.match(html, />81\.17%</);
  assert.doesNotMatch(html, />81\.2%</);
});

test("the keyboard can enter the menu on every screen, including the archived one", async () => {
  for (const query of ["", "?view=hccp", "?view=klips"]) {
    const menu = (await page(query)).match(/<div class="comparison-menu ax-main-menu"[\s\S]*?<div class="global-method">/)[0];
    assert.equal((menu.match(/tabindex="0"/gi) ?? []).length, 1, query);
  }
});

test("an address naming an unknown screen is reported, and known ones stay quiet", async () => {
  for (const query of ["?view=zzz", "?view=ax&section=zzz"]) assert.match(await page(query), /요청한 화면을 찾을 수 없어/, query);
  for (const query of ["", "?view=ax&section=catalog", "?view=hccp", "?view=public-institutions"]) assert.doesNotMatch(await page(query), /요청한 화면을 찾을 수 없어/, query);
});

test("grade distributions read from best to worst", () => {
  const order = ["매우우수", "우수", "보통", "미흡", "매우미흡", "가", "나", "다", "라", "마"];
  for (const { graded } of [...data.agency.distributions, ...data.localEnterprise.distributions]) assert.deepEqual(graded.map((row) => row.label), graded.map((row) => row.label).toSorted((a, b) => order.indexOf(a) - order.indexOf(b)));
});
