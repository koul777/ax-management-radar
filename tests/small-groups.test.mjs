import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

// The files in app/data are public. A group of one to four people or places must not be in them, neither
// as a row of its own nor as what is left after subtracting the other rows from the total.
const directory = new URL("../app/data/", import.meta.url);
const files = await Promise.all((await readdir(directory)).filter((name) => name.endsWith(".json")).sort()
  .map(async (name) => ({ name, data: JSON.parse(await readFile(new URL(name, directory), "utf8")) })));
const small = (value) => Number.isInteger(value) && value >= 1 && value <= 4;

// Every place where a number from 1 to 4 may stand. Anything else fails, so a new table has to be looked at.
const NOT_A_COUNT = [
  /(^|\.)(code|raw_code|schemaVersion|sourcePage|sourceRowNumber|bartlett_df|family_size)$/,
  /(^|\.)(mean|share|weighted_share|item_means\.\[\]\.\w+)$/,
  /(_factor_count|\.item_count|^factors\.\[\]\.items)$/, // questions in a scale
  /^(models\.\[\]\.groups\.\w+\.by_ai\.\[\]\.ai|observations\.\[\]\.value|organization_culture\.regression_controls\.moderation\.reference\.affiliation\.local)$/,
];
const ANSWERS_IN_A_LARGER_GROUP = [
  /\.responses\.\[\]\.n$/, // how many chose this answer
  /^(agency|localEnterprise)\.distributions\.\[\]\.(graded|excluded|other)\.\[\]\.count$/, // institutions with this grade
  /\.(unknown_n|missing_n|structural_missing_n|outside_universe_n|outside_universe_response_n|weighted_excluded_n)$/, // no usable answer
  /^datasets\.\[\]\.samples_by_year\.\d+\.excluded_n$/,
  /\.key_items\.\[\]\.(public|private)\.informative_n$/, // answers left after "don't know"
  /^models\.\[\]\.groups\.\w+\.by_ai\.\[\]\.events$/, // innovated, among the places in the row
  /^readiness_audit\.groups\.public\.first_adoption_no_later_than2021_n$/, // adopted by 2021, among 18 adopters
];

function* numbers(node, path = "") {
  if (typeof node === "number") yield [path, node];
  else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) yield* numbers(value, `${path ? `${path}.` : ""}${Array.isArray(node) ? "[]" : key}`);
  }
}
function* distributions(node, path = "") {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node.responses) && node.responses.length) yield [path, node];
  for (const [key, value] of Object.entries(node)) yield* distributions(value, `${path}.${key}`);
}
const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);

test("no number in app/data describes a group of one to four", () => {
  assert.ok(files.length >= 12);
  const found = new Set();
  for (const { name, data } of files) {
    for (const [path, value] of numbers(data)) {
      if (small(value) && ![...NOT_A_COUNT, ...ANSWERS_IN_A_LARGER_GROUP].some((allowed) => allowed.test(path))) found.add(`${name}: ${path} = ${value}`);
    }
  }
  assert.deepEqual([...found], []);
  const { observations } = files.find((file) => file.name === "public-institution-innovation.json").data;
  assert.deepEqual(observations.filter((row) => small(row.value) && row.unit !== "percent").map((row) => row.id), []);
});

test("no answers are shown for a group of one to four, and unweighted places cannot be subtracted out", () => {
  let checked = 0;
  for (const { name, data } of files) {
    for (const [path, group] of distributions(data)) {
      checked += 1;
      const shown = group.responses.some((response) => response.n !== null);
      if (shown) assert.ok(!small(group.valid_n ?? sum(group.responses, "n")), `${name}${path}: answers of a small group`);
      if (group.responses.some((response) => "weighted_n" in response)) {
        assert.ok(!small(sum(group.responses, "n") - sum(group.responses, "weighted_n")), `${name}${path}: n minus weighted_n leaves one to four places`);
      }
    }
  }
  assert.ok(checked >= 1400, `${checked} distributions checked`);
});

test("a published total minus its rows never leaves one to four", () => {
  const left = [];
  let families = 0;
  for (const { name, data } of files.filter((file) => file.name.startsWith("supplemental-"))) {
    for (const question of data.datasets.flatMap((dataset) => dataset.questions)) {
      const total = question.groups.find((group) => ["all", "all_respondents", "overall"].includes(group.id) || group.label.includes("전체"));
      if (!total) continue;
      const rows = Map.groupBy(question.groups.filter((group) => group !== total),
        (group) => /personal|workforce/.test(name) ? group.id.split(/[_:]/)[0] : "all");
      for (const [family, groups] of rows) {
        families += 1;
        const rest = total.valid_n - sum(groups, "valid_n");
        if (small(rest)) left.push(`${name}: ${question.id} ${family} leaves ${rest}`);
      }
    }
  }
  const { data: wps } = files.find((file) => file.name === "wps-ax-analysis.json");
  for (const sector of ["public", "private"]) {
    const rest = wps.readiness_audit.groups[sector].stable_linked_n - sum(wps.readiness_audit.industry_support, `${sector}_n`);
    if (rest !== 0) left.push(`industry_support: ${sector} leaves ${rest}`);
  }
  assert.ok(families > 100, `${families} group families checked`);
  assert.deepEqual(left, []);
});
