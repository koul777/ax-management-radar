import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

function plainText(html) { return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, ""); }

async function render(view = null, section = null, filters = {}) {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);

  const url = new URL("http://localhost/");
  if (view) url.searchParams.set("view", view);
  if (section) url.searchParams.set("section", section);
  for (const [key, value] of Object.entries(filters)) url.searchParams.set(key, String(value));
  return worker.fetch(
    new Request(url, { headers: { accept: "text/html" } }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

test("WPS year and employment-size deep links render the selected sample and only measured charts", async () => {
  const data = JSON.parse(await readFile(new URL("../app/data/wps-explorer.json", import.meta.url), "utf8"));
  assert.deepEqual(data.size_groups.map((group) => group.id), ["all", "under300", "300_999", "1000_plus"]);
  assert.equal(data.slices.length, 40);
  const selected = data.slices.find((slice) => slice.year === 2021 && slice.private_size_id === "under300");
  const response = await render("ax", "catalog", { year: 2021, private_size: "under300" });
  assert.equal(response.status, 200);
  const html = await response.text();
  const text = plainText(html);
  assert.match(text, /WPS 2021년 응답표본/);
  assert.ok(text.includes("공공 " + selected.public_n.toLocaleString("ko-KR") + " · 민간 " + selected.private_n.toLocaleString("ko-KR")));
  assert.equal((html.match(/class="ax-key-item /g) ?? []).length, selected.key_items.length);
  assert.equal(selected.key_items.length, 5);
  assert.match(text, /직접 AI 문항 미조사/);
  assert.doesNotMatch(text, /기준연도2023 한 해/);
  assert.match(html, /id="wps-year"/);
  assert.match(html, /id="wps-private-size"/);
  assert.match(text, /법정 중소·중견·대기업 분류가 아니라/);
});

test("WPS small-sample warnings do not hide public AI users with valid N between 5 and 29", async () => {
  const response = await render("ax", "perceptions", { year: 2023, private_size: "all" });
  const html = await response.text();
  const text = plainText(html);
  assert.equal((html.match(/class="ai-stacked-bar"/g) ?? []).length, 10);
  assert.match(text, /유효응답 21곳/);
  assert.match(text, /소표본 주의/);
  assert.match(text, /종속·설명·매개·조절변수로 사용하지 않습니다/);
  const oldYear = plainText(await (await render("ax", "perceptions", { year: 2019 })).text());
  assert.match(oldYear, /미조사/);
  assert.doesNotMatch(oldYear, /AI 영향 귀인형 인식 · 종속/);
});

test("WPS overview compares all approved size bands with item-specific AI denominators", async () => {
  const html = await (await render("ax", "overview", { year: 2023, private_size: "under300" })).text();
  const text = plainText(html);
  assert.match(text, /민간 규모를 나누어 비교하기/);
  assert.match(text, /공공 전체 · 고정 비교 기준/);
  assert.match(text, /SB는 ‘중소기업 \/ 중소기업 아님’ 두 범주/);
  for (const value of ["21.9% (21/96)", "4.5% (83/1837)", "13.1% (47/360)", "26.3% (20/76)"]) assert.ok(text.includes(value), value);
  assert.match(text, /공공과 민간의 업종·규모를 같게 맞춘 비교나 인과효과는 아닙니다/);
  const past = plainText(await (await render("ax", "overview", { year: 2021, private_size: "1000_plus" })).text());
  assert.match(past, /미조사/);
  assert.doesNotMatch(past, /21.9% \(21\/96\)/);
});

test("every rendered WPS question has an accessible five-group employment-size matrix", async () => {
  const [currentResponse, pastResponse, governanceResponse, perceptionResponse, source, raw] = await Promise.all([
    render("ax", "overview", { year: 2023, private_size: "under300" }),
    render("ax", "catalog", { year: 2021, private_size: "1000_plus" }),
    render("ax", "governance", { year: 2023, private_size: "all" }),
    render("ax", "perceptions", { year: 2023, private_size: "all" }),
    readFile(new URL("../app/ai-workplace-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/wps-explorer.json", import.meta.url), "utf8"),
  ]);
  const [currentHtml, pastHtml, governanceHtml, perceptionHtml] = await Promise.all([currentResponse.text(), pastResponse.text(), governanceResponse.text(), perceptionResponse.text()]);
  const currentText = plainText(currentHtml);
  const explorer = JSON.parse(raw);
  const allYearCatalogs = await Promise.all(explorer.years.map(async (year) => {
    const html = await (await render("ax", "catalog", { year, private_size: "all" })).text();
    return { year, html, itemCount: explorer.slices.find((slice) => slice.year === year && slice.private_size_id === "all").key_items.length };
  }));
  const slices = explorer.slices.filter((slice) => slice.year === 2023);
  const aiValues = [
    slices.find((slice) => slice.private_size_id === "all").key_items.find((item) => item.column === "ai001").public,
    ...explorer.size_groups.map((group) => slices.find((slice) => slice.private_size_id === group.id).key_items.find((item) => item.column === "ai001").private),
  ];

  assert.equal((currentHtml.match(/class="wps-item-size-matrix"/g) ?? []).length, 7, "overview has 4 foundation + 3 operations matrices");
  for (const label of ["공공 전체", "민간 전체", "민간 300명 미만", "민간 300~999명", "민간 1,000명 이상"]) assert.match(currentText, new RegExp(label));
  for (const stats of aiValues) assert.match(currentText, new RegExp("유효 n " + stats.valid_n.toLocaleString("ko-KR")));
  for (const stats of aiValues) {
    const yes = stats.responses.find((response) => response.code === 1);
    assert.match(currentText, new RegExp((yes.share * 100).toFixed(1) + "%"));
  }
  assert.match(currentText, /원 응답 범주/);
  assert.match(currentText, /민간 전체는 모든 민간 사업체 기준/);
  assert.match(currentText, /근로자 수 미확인 0곳/);
  assert.match(pastHtml, /class="wps-item-size-matrix"/);
  assert.match(plainText(pastHtml), /2021년 공공 전체와 민간 근로자 수 구간별 전체 응답 범주/);
  assert.match(plainText(pastHtml), /미조사/);
  assert.ok((governanceHtml.match(/class="wps-item-size-matrix"/g) ?? []).length >= 3);
  assert.equal((perceptionHtml.match(/class="wps-item-size-matrix"/g) ?? []).length, 5);
  assert.match(perceptionHtml, /AI 영향 귀인형 문항\(ai045~ai049\).*기술분포로만/);
  assert.match(source, /weighted \? response\?\.weighted_share : response\?\.share/);
  assert.match(source, /가중 분모/);
  assert.match(source, /matrixUnavailableReason/);
  assert.match(source, /wps-item-size-matrix-scroll/);
  assert.equal(explorer.slices.length, 40);
  for (const catalog of allYearCatalogs) {
    assert.equal((catalog.html.match(/class="wps-item-size-matrix"/g) ?? []).length, catalog.itemCount, `${catalog.year}: every catalog item has one matrix`);
    const text = plainText(catalog.html);
    for (const label of ["공공 전체", "민간 전체", "민간 300명 미만", "민간 300~999명", "민간 1,000명 이상"]) assert.match(text, new RegExp(label), `${catalog.year}: ${label}`);
  }
});

test("WPS AI-operation cards server-render verified question wording, scope, period, options, and code", async () => {
  const [raw, response] = await Promise.all([
    readFile(new URL("../app/data/wps-explorer.json", import.meta.url), "utf8"),
    render("ax", "governance", { year: 2023, private_size: "all" }),
  ]);
  const data = JSON.parse(raw);
  const slice = data.slices.find((item) => item.year === 2023 && item.private_size_id === "all");
  const detail = (column) => slice.key_items.find((item) => item.column === column).questionDetail;
  const html = await response.text();
  const text = plainText(html);
  const ai051 = detail("ai051");

  assert.equal(response.status, 200);
  for (let number = 50; number <= 67; number += 1) {
    const current = detail(`ai${String(number).padStart(3, "0")}`);
    assert.ok(current?.exactQuestion && current.respondent && current.referencePeriod && current.responseOptions && current.variableCode && current.sourceLocation, `AI${number} question detail`);
  }
  assert.equal(ai051.exactQuestion, "{귀사/귀 사업장}의 신기술 사용과 관련된 노조(노사협의회)와의 협의에서 다음의 내용들이 논의되었는지 응답해 주십시오.");
  assert.equal(ai051.itemPhrase, "잠재적 일자리 상실");
  assert.equal(ai051.referencePeriod, "조사차수 2023 · 문항 자체의 회상기간 명시 없음");
  assert.equal(ai051.responseOptions, "① 예 · ② 아니요 · 99 모름 (설문 화면에서 3초 후 표시)");
  assert.match(ai051.respondent, /인사담당자.*AI001=1.*노조·노사협의회 보유 여부로 추가 분기하지 않음/);
  assert.match(html, /class="wps-question-detail"/);
  for (const expected of ["설문 원문", ai051.exactQuestion, "세부 문항", ai051.itemPhrase, "응답 대상", ai051.respondent, "회상기간", ai051.referencePeriod, "응답 보기", ai051.responseOptions, "변수코드", "ai051"]) assert.ok(text.includes(expected), expected);
  assert.ok(text.includes("신기술 사용 관련 노조·노사협의회와의 협의에서 논의된 사항."), "summary remains contextual, but is not the only visible question text");

  assert.equal(detail("ai050").exactQuestion, "{귀사는/귀 사업장은} 인공지능 활용과 관련하여 직원 또는 직원의 업무에 대한 데이터를 수집합니까?");
  assert.equal(detail("ai057").itemPhrase, "인공지능 활용에 관한 단체협약 체결");
  assert.equal(detail("ai057").responseOptions, "① 그렇다 · ② 그렇지 않다 · 99 잘 모르겠다 (설문 화면에서 3초 후 표시)");
  assert.match(detail("ai061").respondent, /AI001=1.*AI060=.*1/);
  assert.equal(detail("ai065").exactQuestion, "{귀사/귀 사업장}에는 인공지능 도입과 활용으로 인해 이를 유지하거나 개발하는데 필요한 보다 전문화된 인공지능 기술을 보유하는 것이 더 중요하게 되었습니까?");
  assert.equal(detail("discussion_any").exactQuestion, "파생지표 · 단독 설문문항 없음");
  assert.match(detail("discussion_any").variableCode, /AI051~AI056/);
});

test("WPS regression pages retain fixed periods and do not inherit descriptive filters", async () => {
  const html = await (await render("ax", "adoption", { year: 2005, private_size: "under300" })).text();
  const text = plainText(html);
  assert.doesNotMatch(html, /id="wps-year"|id="wps-private-size"/);
  assert.match(text, /선택 모형 측정기간: 2021 관리 → 2023 AI 활용/);
  assert.match(text, /2,137/);
  assert.match(text, /공공−민간 직접 대비: 세 관리조건 모두 불확실성이 큽니다/);
  assert.match(text, /Holm 보정 뒤 공공−민간 기울기 차이를 뒷받침하지 못했습니다/);
  assert.match(text, /공공 86곳 중 AI 활용 18곳/);
  assert.match(text, /동등성의 증거는 아닙니다/);
  assert.match(text, /이 화면의 ‘공공 전체’는 법정 공공기관·중앙정부·지방정부 전체를 뜻하지 않습니다/);
  assert.match(text, /현황의 연도·민간 규모 선택을 회귀에 적용하지 않습니다/);
  const source = await readFile(new URL("../app/ai-workplace-dashboard.tsx", import.meta.url), "utf8");
  assert.match(source, /readinessModels\.find\(\(item\) => item\.priority === "primary"\)/);
  assert.match(source, /p_holm/);
  assert.match(source, /model\?\.predictor_year === 2023/);
  // Changing the year or the size must not rebuild the view: that put weighted numbers back to unweighted and emptied the search without a word.
  assert.match(source, /<DescriptiveView key=\{view\}[^>]* weighted=\{weighted\}/);
  assert.doesNotMatch(source, /distribution\.suppressed \|\| distribution\.small_sample/);
});

test("personal AI year selection filters datasets, question charts, yearly samples and transitions", async () => {
  const html2022 = await (await render("personal-ai", null, { year: 2022 })).text();
  const text2022 = plainText(html2022);
  assert.equal((html2022.match(/class="ai-panel supplemental-dataset"/g) ?? []).length, 1);
  assert.equal((html2022.match(/class="supplemental-question"/g) ?? []).length, 4);
  assert.equal((html2022.match(/class="supplemental-transition"/g) ?? []).length, 0);
  assert.match(text2022, /원응답 수5,378/);
  assert.doesNotMatch(text2022, /원응답 수14,379/);
  const html2024 = await (await render("personal-ai", null, { year: 2024 })).text();
  const text2024 = plainText(html2024);
  assert.equal((html2024.match(/class="supplemental-question"/g) ?? []).length, 10);
  assert.match(text2024, /분석 대상4,420/);
  assert.match(text2024, /분석 대상8,691/);
  assert.equal((html2024.match(/class="supplemental-transition"/g) ?? []).length, 0);
});

test("KIPA selected year opens its survey without presenting separate surveys as a trend", async () => {
  const html = await (await render("public-data", null, { year: 2019 })).text();
  const text = plainText(html);
  assert.equal((html.match(/class="ai-panel supplemental-dataset"/g) ?? []).length, 1);
  assert.equal((html.match(/class="supplemental-question"/g) ?? []).length, 14);
  assert.match(text, /분석 대상330/);
  assert.match(text, /같은 조직의 변화를 추적한 추세는 아닙니다/);
  assert.match(text, /이용조건 준수 서약서 전문/);
});

test("new KIPA digital-transformation and GenAI surveys retain separate samples and year routes", async () => {
  const data = JSON.parse(await readFile(new URL("../app/data/supplemental-kipa-digital.json", import.meta.url), "utf8"));
  assert.equal(data.datasets.length, 2);
  for (const [year, n] of [[2020, 305], [2023, 1608]]) {
    const dataset = data.datasets.find((item) => item.years.includes(year));
    assert.ok(dataset);
    assert.equal(dataset.publication_status, "approved");
    assert.equal(dataset.sample.analysis_n, n);
    assert.ok(dataset.questions.length >= 15);
    assert.deepEqual(dataset.models, []);
    const response = await render("public-data", null, { year });
    assert.equal(response.status, 200);
    const html = await response.text();
    const text = plainText(html);
    assert.equal((html.match(/class="ai-panel supplemental-dataset"/g) ?? []).length, 1);
    assert.equal((html.match(/class="supplemental-question"/g) ?? []).length, dataset.questions.length);
    assert.ok(text.includes("분석 대상" + n.toLocaleString("ko-KR")));
    assert.match(text, /한국행정연구원 연구자료관리규칙에 의거 사용허가를 받았음/);
    assert.doesNotMatch(text, /자료 이용 조건 확인 후 공개/);
  }
  const ai = data.datasets.find((item) => item.years.includes(2023));
  assert.ok(ai.questions.some((question) => question.groups.some((group) => group.structural_missing_n > 0)), "AI user-only questions must retain their excluded non-user counts");
});

test("public-institution innovation view keeps institutional grades, public statistics and backlog separate", async () => {
  const [response, raw, component] = await Promise.all([
    render("public-institutions"),
    readFile(new URL("../app/data/public-institution-innovation.json", import.meta.url), "utf8"),
    readFile(new URL("../app/public-institution-dashboard.tsx", import.meta.url), "utf8"),
  ]);
  assert.equal(response.status, 200);
  const html = await response.text();
  const text = plainText(html);
  const data = JSON.parse(raw);
  assert.equal(Object.keys(data.sources).length, 15);
  assert.equal(data.agency.records.length, 1554);
  assert.equal(data.localEnterprise.records.length, 2150);
  assert.equal(data.observations.length, 301);
  assert.equal(data.collectionBacklog.length, 23);
  assert.match(text, /공공기관 AX 조직관리/);
  assert.match(text, /먼저 확인할 세 가지/);
  assert.match(text, /250개 기관 · 1,062건/);
  assert.match(text, /겸직 65.5% · 전담 15.9%/);
  assert.match(text, /조직 대응 없음 32.1%/);
  assert.match(text, /AI 사용자 참고조사 · 공공기관 전용 결과 아님/);
  assert.match(text, /공공 AX 조직관리 우선순위/);
  assert.match(text, /실제 확보 데이터/);
  assert.match(text, /Tier A · 단위기록 보유/);
  assert.match(text, /D08/);
  assert.match(text, /D09/);
  assert.match(text, /D32/);
  assert.match(text, /D05/);
  assert.match(text, /Tier C · 보고서\/통계표만/);
  assert.match(text, /기관별 평가 등급과 기관 찾기/);
  assert.match(text, /지방공기업 경영평가 · 2021–2025/);
  assert.match(text, /공공 AI 입력·도입·조달·지원 관측/);
  assert.match(text, /혁신·일터 맥락 벤치마크/);
  assert.match(text, /수집 대기 · 원자료 또는 원표 미확보 23건/);
  assert.match(text, /미조사/);
  assert.match(text, /KIPA 공공조직·인사 데이터 화면/);
  assert.match(text, /KLIPS 근로자 직장경험 화면/);
  assert.equal((component.match(/<details className="public-detail"/g) ?? []).length, 3);
  assert.match(component, /기관순위·통합점수·인과효과를 만들지 않으며/);
  assert.doesNotMatch(component, /종합(?:점수|순위)|인과효과를 입증/);
  assert.ok(Object.values(data.sources).every((source) => source.dataAvailability && source.publicationScope && source.locallyHeldSummary));
  assert.equal(data.sources.D08.dataAvailability, "Tier A · 로컬 허가 단위기록");
  assert.equal(data.sources.D09.dataAvailability, "Tier A · 비공개 통합 사업체-연도 단위기록");
  assert.equal(data.sources.D35.dataAvailability, "Tier B · 재사용 가능한 공식 국가/항목 집계표");
  assert.doesNotMatch(raw, /(?:\\.tmp|raw_archives|C:\\\\Users)/);
});

test("single-wave screens explain incomplete year coverage instead of inventing older statistics", async () => {
  const [klips, citizen, publicPrivate] = await Promise.all([
    render("klips", null, { year: 2017 }), render("citizen", null, { year: 2022 }), render("public-private", null, { year: 2021 }),
  ]);
  const [klipsText, citizenText, comparisonText] = await Promise.all([klips.text(), citizen.text(), publicPrivate.text()]);
  assert.match(plainText(klipsText), /추가|검증과 집계 전/);
  assert.match(plainText(citizenText), /이전 연도는 미조사가 아니라 추가 검증·집계 전/);
  assert.match(plainText(comparisonText), /현재 검증된 2024년 결과를 표시/);
  assert.match(klipsText, /id="supplemental-year"[^>]*disabled/);
});

test("supplemental menus reset filters on route change and display Korean dimensions", async () => {
  const shell = await readFile(new URL("../app/dashboard-shell.tsx", import.meta.url), "utf8");
  const supplemental = await readFile(new URL("../app/supplemental-data-dashboard.tsx", import.meta.url), "utf8");
  assert.equal((shell.match(/<SupplementalDataDashboard key=\{activeMenu\}/g) ?? []).length, 4);
  assert.match(supplemental, /use_intention: "사용 의도"/);
  assert.match(supplemental, /dimensionLabel\(question.dimension\)/);
});

test("renders the dashboard shell with public-private leadership and no moderation copy", async () => {
  const response = await render("public-private");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/html\b/i);

  const html = await response.text();
  assert.match(html, /AX 조직관리 레이더 \/ AX Management Radar/);
  assert.match(html, /공공·민간 비교로 찾는 AX 조직관리 인사이트/);
  assert.match(html, /공공·민간 혁신행동 연관성 비교/);
  assert.match(html, /공공·민간 리더십 4유형 비교/);
  assert.match(html, /조직공정성과 혁신행동의 통제 후 관계/);
  assert.match(html, /32문항 EFA 5요인 · 회귀 리더십은 15문항 통합지수/);
  assert.match(html, /통합 리더십\(15문항\) \+ 통제항 18개/);
  assert.match(html, /공공 2\.67 · 민간 3\.26/);
  assert.match(html, /-0\.074/);
  assert.match(html, /-0\.059/);
  assert.match(html, /리더십 평균 격차는 크지만, 리더 교육 하나만으로 혁신이 늘어난다고 보기는 어렵습니다/);
  assert.match(html, /현재 수준의 차이와 관리요인의 효과 차이는 다릅니다/);
  assert.match(html, /아래 관리요인의 검증된 집단 간 직접 대비는 표시하지 않으며/);
  assert.match(html, /통제 후 관계/);
  assert.match(html, /46<\/strong><span>개 문항<\/span>/);
  assert.doesNotMatch(html, /증폭|조절효과|요인 × 소속 상호작용/);
});

test("dashboard source files reflect the latest factor choices", async () => {
  const [publicPrivateSource, centralLocalSource] = await Promise.all([
    readFile(new URL("../app/public-private-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/central-local-dashboard.tsx", import.meta.url), "utf8"),
  ]);

  assert.match(publicPrivateSource, /factorSourceNote:\s*"32문항 EFA 5요인 · 회귀 리더십은 15문항 통합지수"/);
  assert.match(publicPrivateSource, /leadershipProfile:/);
  assert.match(publicPrivateSource, /공공·민간 리더십 4유형 비교/);
  assert.match(publicPrivateSource, /integrated_leadership/);
  assert.doesNotMatch(publicPrivateSource, /const inclusiveFactor/);

  assert.match(centralLocalSource, /transactional_leadership/);
  assert.match(centralLocalSource, /factorSourceNote:\s*"원고 5개 구성개념 \+ 거래적 리더십 2문항 추가 · 총 6개 회귀요인"/);
  assert.match(centralLocalSource, /overallRegression:/);
  assert.match(centralLocalSource, /data\.overall_model\.coefficients/);
  assert.doesNotMatch(centralLocalSource, /증폭|조절효과/);
});

test("public-private analysis payload uses four leadership bars and one integrated leadership regression", async () => {
  const raw = await readFile(new URL("../app/data/innovation-analysis.json", import.meta.url), "utf8");
  const data = JSON.parse(raw);

  assert.equal(data.meta.controls.length, 9);
  assert.equal(data.meta.control_terms, 18);
  assert.equal(data.factors.length, 5);
  assert.deepEqual(
    data.factors.filter((factor) => factor.public.significant && factor.private.significant).map((factor) => factor.id),
    ["proactivity", "autonomy", "public_service_motivation"],
  );
  assert.equal(data.groups.public.control_coefficients.z_organizational_justice.beta, -0.074);
  assert.equal(data.groups.private.control_coefficients.z_organizational_justice.beta, -0.059);
  assert.equal(data.efa.item_count, 32);
  assert.equal(data.efa.retained_factor_count, 5);
  assert.equal(data.control_efa_joint.retained_factor_count, 2);
  assert.equal(data.leadership_efa.retained_factor_count, 1);
  assert.equal(data.leadership_profiles.profiles.length, 4);
  assert.deepEqual(data.leadership_profiles.profiles.map((profile) => profile.id), ["ethical", "servant", "charismatic", "inclusive"]);
  assert.deepEqual(
    data.leadership_profiles.profiles.map((profile) => [profile.id, profile.public.mean, profile.private.mean]),
    [["ethical", 3.15, 3.24], ["servant", 2.74, 3], ["charismatic", 2.89, 3.18], ["inclusive", 3.11, 3.24]],
  );
  assert.deepEqual(data.leadership_profiles.profiles.filter((profile) => profile.in_main_regression), []);
  const integratedLeadership = data.factors.find((factor) => factor.id === "integrated_leadership");
  assert.equal(integratedLeadership.variables.length, 15);
  assert.equal(integratedLeadership.public.beta, 0.102);
  assert.equal(integratedLeadership.public.p, 0.0505);
  assert.equal(integratedLeadership.private.beta, 0.005);
  assert.equal(integratedLeadership.private.p, 0.9146);
  assert.equal(
    data.factors.filter((factor) => factor.id !== "integrated_leadership").reduce((sum, factor) => sum + factor.item_means.length, 0)
      + data.leadership_profiles.profiles.reduce((sum, profile) => sum + profile.item_means.length, 0)
      + data.outcome_items.length
      + data.control_scales.scales.reduce((sum, scale) => sum + scale.item_means.length, 0),
    46,
  );
});

test("KIPA comparison exposes reproducibility limits without claiming causal or equivalent group effects", async () => {
  const response = await render("public-private");
  const text = plainText(await response.text());
  assert.match(text, /생성 코드·가중치 처리·표준화 상수의 재현 검증은 미완료/);
  assert.match(text, /효과가 없다는 증명은 아닙니다/);
  assert.match(text, /계수의 동일성이나 공통 인과 원리를 입증한 결과는 아닙니다/);
  assert.match(text, /유의성·계수 크기에 따른 표시 순서이며 개입 효과 순위가 아닙니다/);
  assert.match(text, /시범운영 후보 선정/);
  assert.match(text, /기존 집계에 기재된 모형/);
  assert.match(text, /기존 분석 설명 — 재현 미확인/);
  assert.match(text, /전체표본 표준화의 대상·상수, WT의 실제 처리/);
  assert.doesNotMatch(text, /공통 동력은 비슷|가장 큰 영향요인은|완전 통제모형/);
  const source = await readFile(new URL("../app/public-private-dashboard.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /factor\.difference_p|factor\.difference_significant/);
});

test("central-local analysis payload includes transactional leadership and pooled regression", async () => {
  const raw = await readFile(new URL("../app/data/central-local-analysis.json", import.meta.url), "utf8");
  const data = JSON.parse(raw);
  const culture = data.organization_culture;

  assert.equal(data.meta.controls.length, 10);
  assert.equal(data.meta.control_terms, 16);
  assert.equal(data.factors.length, 6);
  assert.deepEqual(data.factors.map((factor) => factor.id), [
    "goal_clarity",
    "transformational_leadership",
    "transactional_leadership",
    "training",
    "participation_communication",
    "public_service_motivation",
  ]);
  assert.equal(Object.keys(data.groups.central.control_coefficients).length, 15);
  assert.equal(Object.keys(data.groups.local.control_coefficients).length, 16);
  assert.equal(data.overall_model.n, 6084);
  assert.equal(data.overall_model.control_terms, 17);
  assert.equal(data.overall_model.r_squared, 0.398);
  assert.deepEqual(
    Object.entries(data.overall_model.coefficients).filter(([, result]) => result.significant).map(([id]) => id),
    ["training", "participation_communication", "public_service_motivation"],
  );
  assert.equal(data.overall_model.coefficients.public_service_motivation.beta, 0.225);
  assert.equal(data.overall_model.coefficients.training.beta, 0.055);
  assert.equal(data.overall_model.coefficients.participation_communication.beta, 0.044);
  assert.equal(data.leadership_efa.retained_factor_count, 1);
  assert.equal(culture.framework, "Quinn 경쟁가치모형(CVF)");
  assert.equal(culture.dimensions.length, 4);
  assert.deepEqual(culture.dimensions.map((item) => item.id).sort(), ["development", "group", "hierarchy", "rational"]);
  assert.equal(
    data.factors.reduce((sum, factor) => sum + factor.item_means.length, 0)
      + data.outcome_items.length
      + data.control_scales.scales.reduce((sum, scale) => sum + scale.item_means.length, 0)
      + culture.cvf_item_count,
    48,
  );
});

test("central-local view limits subgroup coefficient comparisons to non-causal interpretation", async () => {
  const response = await render("central-local");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /현재 수준의 차이와 관리요인의 효과 차이는 다릅니다/);
  assert.match(html, /아래 관리요인의 검증된 집단 간 직접 대비는 표시하지 않으며/);
  assert.match(html, /조직관리와 혁신행동의 통제 후 관계/);
  assert.match(html, /90일 실행안은 효과가 검증된 처방이 아니라/);
  assert.match(html, /직접 계수차 검정이 없어/);
  assert.match(html, /인과/);
  assert.doesNotMatch(html, /기존 분석 설명 — 재현 미확인|생성 코드·가중치 처리·표준화 상수의 재현 검증은 미완료/);
});

test("AX dashboard retains WPS estimates while excluding HCCP from active analysis", async () => {
  const [source, wpsRaw, modelSource] = await Promise.all([
    readFile(new URL("../app/ai-workplace-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/wps-ax-analysis.json", import.meta.url), "utf8"),
    readFile(new URL("../app/ax-model-card.tsx", import.meta.url), "utf8"),
  ]);
  const wps = JSON.parse(wpsRaw);

  assert.match(source, /분석틀·선행연구/);
  assert.doesNotMatch(source, /hccpAnalysis|HCCP/);
  assert.match(source, /2023 관측보다 앞선 2021 관리특성; AI 최초 도입 전임은 미보장/);
  assert.match(source, /가중 민감도에서는 민간의 AI–혁신 연관도/);
  assert.match(source, /법정 공공기관·중앙정부·지방정부 전체를 뜻하지 않습니다/);
  assert.match(modelSource, /공공·민간의 차이를 직접 검정/);
  assert.match(modelSource, /95% 신뢰구간/);
  assert.doesNotMatch(source, /새 종속변수는 아직 확정하지 않았습니다|민간 장기 벤치마크|OR 2\.04|90일 로드맵/);
  assert.doesNotMatch(source, /wps\.models|wps\.panel|hccp\.panel|wps\.governance/);
  assert.equal(wps.models.length, 10);
  assert.equal(wps.readiness_models.filter((model) => model.id !== "readiness_lag21_joint_logit_probability_sensitivity").length, 6);
  const logitSensitivity = wps.readiness_models.find((model) => model.id === "readiness_lag21_joint_logit_probability_sensitivity");
  assert.ok(logitSensitivity);
  assert.equal(logitSensitivity.status, "withheld");
  assert.equal(logitSensitivity.coefficients.length, 0);
  assert.equal(logitSensitivity.contrasts.length, 0);
  assert.ok(logitSensitivity.coefficients.every((term) => term.scale === "log_odds_audit_only"));
  assert.ok(logitSensitivity.contrasts.every((term) => term.scale === "standardized_probability_change"));
  assert.equal(wps.key_items.length, 30);
  assert.equal(wps.governance.length, 19);
  assert.deepEqual(wps.meta.groups.public, { n: 96, adopters: 21, valid_weight_n: 95 });
  for (const model of [...wps.models, ...wps.readiness_models]) {
    assert.ok(model.n > 0);
    assert.doesNotMatch(model.coefficients.map((term) => term.id).join(" "), /ai04[5-9]|perception/i);
    for (const term of [...model.coefficients, ...model.contrasts]) {
      assert.ok(Number.isFinite(term.beta));
      assert.ok(term.ci_low <= term.beta && term.beta <= term.ci_high);
    }
  }
});

test("public-private copy keeps unreproduced associations distinct from effects and contrasts", async () => {
  const html = await (await render("public-private")).text();
  const text = plainText(html);
  assert.match(text, /직접 계수차의 재현 검증은 미완료/);
  assert.match(text, /효과가 검증된 처방이 아니라/);
  assert.match(text, /재현 미완료 상태/);
  assert.doesNotMatch(text, /공통 핵심은 변화주도성입니다/);
});

test("default page leads with four prespecified public-private management profiles and operating questions", async () => {
  const response = await render();
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /AX를 위한 조직관리, 공공과 민간은 무엇이 다른가/);
  const text = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "");
  assert.match(text, /2,369개 사업체/);
  assert.match(text, /공공 96 · 민간 2,273/);
  assert.equal((html.match(/class="ax-foundation-card"/g) ?? []).length, 4);
  assert.match(html, /공공 AX 실무 질문/);
  assert.match(html, /일반 훈련계획 유무/);
  assert.match(html, /평균\(1–5점\)/);
  assert.match(html, /매우 그렇다/);
  assert.match(html, /원표본 비율/);
  assert.match(html, /횡단면 가중 비율/);
  assert.match(html, /문헌기반 점검 제안 · 효과 입증 아님/);
  assert.doesNotMatch(html, /다중회귀 핵심 계수|공정혁신 관계 · 공공−민간/);
  assert.match(text, /질문 대상 10곳/);
  assert.match(html, /기술 요구/);
  assert.match(html, /협의 결과/);
  assert.doesNotMatch(html, /새 종속변수는 아직 확정하지 않았습니다|OR 2\.04|HCCP는 민간 장기 벤치마크/);
});

test("research workspace renders vetted studies, data filters, and no private data paths", async () => {
  const [response, source, dataRaw, modelCard] = await Promise.all([
    render("research"),
    readFile(new URL("../app/research-evidence-panel.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/research-evidence.json", import.meta.url), "utf8"),
    readFile(new URL("../app/ax-model-card.tsx", import.meta.url), "utf8"),
  ]);
  assert.equal(response.status, 200);
  const html = await response.text();
  const renderedText = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ");
  const evidence = JSON.parse(dataRaw);
  assert.match(html, /근거·자료/);
  assert.ok(/핵심\s+연구\s+10편/.test(renderedText), "research workspace should render the 10 active-study count");
  assert.match(html, /관측분포/);
  assert.match(html, /통제 후 연관/);
  assert.match(html, /인과검증 필요/);
  assert.ok(/2023 관측보다 앞선 2021 관리특성/.test(html), "research proposal should retain the observed-time ordering limit");
  assert.ok(/AI 최초 도입 전임은 미보장/.test(html), "research proposal should retain the first-adoption limit");
  assert.doesNotMatch(html, /HCCPⅠ|HCCPⅡ|값 13/);
  assert.match(source, /setDataset/);
  assert.match(source, /setTier/);
  assert.match(source, /dataset === "all"/);
  assert.match(source, /tier === "all"/);
  assert.equal(evidence.studies.length, 10);
  assert.deepEqual([...new Set(evidence.studies.map((study) => study.tier))].sort(), ["abstract_index", "metadata", "primary_text", "text_index"]);
  assert.equal(evidence.studies.find((study) => study.id === "w2").tier, "text_index");
  assert.equal(evidence.studies.find((study) => study.id === "p3").tier, "metadata");
  assert.ok(evidence.datasets.some((dataset) => dataset.name === "NIA 전자정부서비스 2024" && dataset.status === "raw_reviewed"));
  assert.doesNotMatch(`${source}\n${dataRaw}`, /(?:\.tmp[\\/]|C:\\workspace|respondent|microdata)/i);
  assert.match(modelCard, /log_odds_audit_only/);
  assert.match(modelCard, /probabilityContrastsOnly/);
  assert.match(modelCard, /로짓 원계수\(log odds\)는 감사용으로 숨기고/);
  assert.match(modelCard, /일부 범주 결과의 편중·분리 진단으로 로짓 확률 대비를 보류/);
  assert.match(source, /본문 검색 색인/);
  assert.match(source, /공개 근거 링크/);
});

test("HCCP deep link explains its exclusion without silently substituting WPS", async () => {
  const response = await render("hccp");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /인적자본패널은 현재 구성에서 제외했습니다/);
  assert.match(html, /기존 원자료와 감사 기록은 보존/);
  assert.match(html, /다른 자료로 이동/);
  assert.doesNotMatch(html, /인적자본패널: 조직관리와 혁신|시장 출시|HCCPⅠ/);
});

test("authorized KIPA aggregates are visible with attribution and the supplied usage terms", async () => {
  const [response, source, raw] = await Promise.all([
    render("public-data"),
    readFile(new URL("../app/supplemental-data-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/supplemental-public.json", import.meta.url), "utf8"),
  ]);
  const html = await response.text();
  const data = JSON.parse(raw);

  assert.equal(response.status, 200);
  assert.equal(data.datasets.length, 3);
  assert.ok(data.datasets.every((dataset) => dataset.publication_status === "approved"));
  assert.match(html, /공공조직의 인사·데이터 활용 여건/);
  assert.doesNotMatch(html, /자료 이용 조건 확인 후 공개/);
  assert.ok((html.match(/class="supplemental-question"/g) ?? []).length >= 42);
  assert.match(html, /응답 현황/);
  assert.doesNotMatch(html, /기술 분포/);
  assert.match(html, /한국행정연구원 연구자료관리규칙에 의거 사용허가를 받았음/);
  assert.match(html, /완성된 연구 결과물을 한국행정연구원에 제출하여야 한다/);
  assert.match(html, /제공받은 자료는 타인에게 양도 또는 대여하지 않을 것/);
  assert.match(source, /usagePending/);
  assert.match(source, /publication_status === "pending_usage_confirmation"/);
  assert.match(source, /사용허가 확인을 기다리는 자료/);
});

test("supplemental personal-AI route renders question detail from its JSON bundle", async () => {
  const [response, source, raw] = await Promise.all([
    render("personal-ai"),
    readFile(new URL("../app/supplemental-data-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/supplemental-personal.json", import.meta.url), "utf8"),
  ]);
  const html = await response.text();
  const data = JSON.parse(raw);
  const questionCount = data.datasets.reduce((total, dataset) => total + dataset.questions.length, 0);

  assert.equal(response.status, 200);
  assert.match(html, /개인 AI 이용과 디지털 경험/);
  assert.equal((html.match(/class="supplemental-question"/g) ?? []).length, questionCount);
  assert.match(source, /setDataset/);
  assert.match(source, /setYear/);
  assert.match(source, /setDimension/);
  assert.match(source, /dataset\.questions\.filter/);
  assert.match(source, /questions\.map/);
  assert.match(source, /defaultOpen=\{index < 3\}/);
  assert.match(source, /TransitionCard/);
  assert.equal((html.match(/class="supplemental-transition"/g) ?? []).length, data.datasets.reduce((total, dataset) => total + (dataset.transitions?.length ?? 0), 0));
  assert.match(html, /이전 응답/);
  assert.match(html, /이후:/);
  assert.doesNotMatch(`${source}\n${raw}`, /(?:\.tmp[\\/]|C:\\workspace|workforce-ai-analysis|hccp-innovation-analysis)/i);
});

test("KLIPS and citizen routes keep their supplied units, questions, and routes separate", async () => {
  const [klipsResponse, citizenResponse, source, shellSource, pageSource, raw] = await Promise.all([
    render("klips"),
    render("citizen"),
    readFile(new URL("../app/supplemental-data-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/dashboard-shell.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/supplemental-workforce.json", import.meta.url), "utf8"),
  ]);
  const [klipsHtml, citizenHtml] = await Promise.all([klipsResponse.text(), citizenResponse.text()]);
  const data = JSON.parse(raw);
  const klips = data.datasets.find((dataset) => dataset.id === "klips_2018");
  const citizen = data.datasets.find((dataset) => dataset.id === "nia_2024");

  assert.equal(klipsResponse.status, 200);
  assert.equal(citizenResponse.status, 200);
  assert.equal(klips.scope_type, "public_private_workers");
  assert.equal(citizen.scope_type, "citizen_services");
  assert.match(klipsHtml, /근로자 직장 경험 · 공공기관·정부기관·민간/);
  assert.match(citizenHtml, /시민 전자정부서비스 · AI 이용 경험/);
  assert.match(klipsHtml, new RegExp(klips.title));
  assert.match(citizenHtml, new RegExp(citizen.title));
  assert.equal((klipsHtml.match(/class="supplemental-question"/g) ?? []).length, klips.questions.length);
  assert.equal((citizenHtml.match(/class="supplemental-question"/g) ?? []).length, citizen.questions.length);
  assert.match(shellSource, /workforceScope\("public_private_workers"\)/);
  assert.match(shellSource, /workforceScope\("citizen_services"\)/);
  assert.match(pageSource, /view === "klips"/);
  assert.match(pageSource, /view === "citizen"/);
  assert.match(source, /setDatasetId\(nextId\)/);
  assert.match(source, /function chooseYear\(value: string\)/);
  assert.match(source, /setDimension\("all"\)/);
  assert.match(source, /chooseYear\(nextYears\.length/);
  assert.doesNotMatch(`${source}\n${shellSource}\n${raw}`, /(?:\.tmp[\\/]|C:\\workspace|workforce-ai-analysis|hccp-innovation-analysis)/i);
});

test("all 30 core item charts are server rendered with valid categories and explicit denominators", async () => {
  const data = JSON.parse(await readFile(new URL("../app/data/wps-ax-analysis.json", import.meta.url), "utf8"));
  const response = await render("ax", "catalog");
  assert.equal(response.status, 200);
  const html = await response.text();
  const plain = plainText(html);
  assert.equal((html.match(/class="ax-key-item /g) ?? []).length, 30);
  assert.match(plain, /핵심 문항 30개 · 선택 연도 전체 비교/);
  assert.match(plain, /질문 대상 10곳/);
  assert.match(plain, /질문 대상 60곳/);
  assert.match(html, /질문 비대상/);
  assert.match(html, /허용범위 밖/);
  assert.match(html, /AI 영향 귀인형 인식/);
  assert.match(html, /인사부서/);
  for (const item of data.key_items) {
    assert.ok(html.includes(item.column), `${item.column} missing from catalogue`);
    assert.equal(item.public.responses.length, item.categories.length);
    assert.equal(item.private.responses.length, item.categories.length);
  }
});

test("management-to-AI model deep link exposes lag, Holm correction and limits on causal identification", async () => {
  const response = await render("ax", "adoption");
  assert.equal(response.status, 200);
  const html = await response.text();
  const plain = html.replace(/<[^>]+>/g, "");
  assert.match(plain, /2021 조직관리 → 2023 AI 현재 활용/);
  assert.match(plain, /공공 86관측/);
  assert.match(plain, /민간 2,051관측/);
  assert.match(html, /Holm 보정 p/);
  assert.match(html, /\.123/);
  assert.match(html, /신규 AI 도입의 인과효과/);
  assert.match(html, /직접 측정한 2021 AI 기저상태가 없어/);
  assert.match(html, /95% 신뢰구간/);
});

test("causal framework deep link renders study designs, full variable roles and adjustment rationale", async () => {
  const response = await render("ax", "framework");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /인과관계 검토: 통제와 패널만으로 충분한가/);
  assert.match(html, /선행연구에 근거한 통제변수와 실제 확보 여부/);
  assert.match(html, /자동으로 통제하지 않는 변수/);
  assert.match(html, /매개·조절·기제/);
  assert.match(html, /Weiner/);
  assert.match(html, /Jöhnk/);
  assert.match(html, /Hernán/);
  assert.match(html, /가설적 분석틀/);
});

test("causal framework server-renders the local-only 90-day pilot evaluation card", async () => {
  const [response, source] = await Promise.all([
    render("ax", "framework"),
    readFile(new URL("../app/ax-pilot-canvas.tsx", import.meta.url), "utf8"),
  ]);
  assert.equal(response.status, 200);
  const html = await response.text();
  const text = plainText(html);
  assert.match(text, /AI 업무 한 건의 90일 시범운영·평가 카드/);
  assert.match(text, /브라우저 안에서만 작성/);
  assert.match(text, /새로고침하면 초기화/);
  assert.match(text, /개인·민감정보나 식별 가능한 사례는 입력하지 마세요/);
  assert.match(text, /최소 평가 계약/);
  assert.match(text, /0~30일 점검/);
  assert.match(text, /31~60일 점검/);
  assert.match(text, /61~90일 점검/);
  assert.match(text, /단순 전후 비교만으로 인과효과가 입증되는 것은 아닙니다/);
  assert.match(html, /for="ax-pilot-task"/);
  assert.match(html, /id="ax-pilot-task"/);
  assert.match(html, /입력 초기화/);
  assert.match(source, /setFields\(initialFields\)/);
  assert.match(source, /useState<PilotFields>\(initialFields\)/);
  assert.doesNotMatch(source, /localStorage|fetch\(|XMLHttpRequest|navigator\.clipboard/);
});

test("AI-to-innovation estimates are retained in the explicitly supplementary section", async () => {
  const response = await render("ax", "models");
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /혁신은 보조 결과이며 AX 성공의 대체 지표가 아닙니다/);
  assert.match(html, /-25\.7/);
  assert.match(html, /22\.5/);
  assert.match(html, /동등성의 증거가 아닙니다/);
  assert.match(html, /가중 민감도에서는 민간의 AI–혁신 연관도/);
});

test("AI impact perceptions retain every response category and remain descriptive only", async () => {
  const [source, raw] = await Promise.all([
    readFile(new URL("../app/ai-workplace-dashboard.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/data/wps-attribution-perceptions.json", import.meta.url), "utf8"),
  ]);
  const data = JSON.parse(raw);
  const perceptions = data.wps.perceptions;
  const expectedCodes = [1, 2, 3, 99];

  assert.match(source, /item\.category === "attributed_perceptions"/);
  assert.doesNotMatch(source, /workforce-ai-analysis/);
  assert.doesNotMatch(source, /responses\.slice\(0,\s*3\)/);
  assert.match(source, /종속·설명·매개·조절변수로 사용하지 않습니다/);
  assert.match(source, /모름·불명은 문항 정의에 따라 막대와 분모에 포함합니다/);
  assert.match(source, /weighted \? response\.weighted_share : response\.share/);
  assert.deepEqual(perceptions.map((item) => item.column), ["ai045", "ai046", "ai047", "ai048", "ai049"]);
  const explorer = JSON.parse(await readFile(new URL("../app/data/wps-explorer.json", import.meta.url), "utf8"));
  const current = explorer.slices.find((slice) => slice.year === 2023 && slice.private_size_id === "all");
  for (const original of perceptions) {
    const currentItem = current.key_items.find((item) => item.column === original.column);
    assert.equal(currentItem.usage, "descriptive_only_no_regression");
    for (const sector of ["public", "private"]) {
      assert.deepEqual(currentItem[sector].responses.map((response) => Object.fromEntries(Object.keys(original[sector].responses[0]).map((field) => [field, response[field]]))), original[sector].responses);
    }
  }

  for (const item of perceptions) {
    assert.equal(item.usage, "descriptive_only");
    assert.deepEqual(item.categories.map((category) => category.code), expectedCodes);
    for (const group of ["public", "private"]) {
      const stats = item[group];
      assert.deepEqual(stats.responses.map((response) => response.code), expectedCodes);
      assert.equal(stats.responses.reduce((sum, response) => sum + response.n, 0), stats.valid_n);
      assert.ok(stats.responses.every((response) => !("weighted_n" in response)));
      assert.equal(stats.responses.filter((response) => response.code !== 99).reduce((sum, response) => sum + response.n, 0), stats.informative_n);
      assert.ok(stats.valid_n <= stats.raw_n);
      assert.ok(stats.weighted_n <= stats.valid_n);
      for (const response of stats.responses) {
        assert.ok(Number.isInteger(response.n) && response.n >= 0);
        assert.ok(response.share >= 0 && response.share <= 1);
        assert.ok(response.weighted_share >= 0 && response.weighted_share <= 1);
        assert.ok(Math.abs(response.share - response.n / stats.valid_n) < 1e-10);
      }
      assert.ok(Math.abs(stats.responses.reduce((sum, response) => sum + response.share, 0) - 1) < 1e-10);
      assert.ok(Math.abs(stats.responses.reduce((sum, response) => sum + response.weighted_share, 0) - 1) < 1e-10);
    }
  }

  const productivity = perceptions.find((item) => item.column === "ai046");
  assert.deepEqual(productivity.public.responses.map((response) => response.n), [4, 6, 1, 10]);
  assert.equal(productivity.public.raw_n, 21);
  assert.equal(productivity.public.informative_n, 11);
  assert.equal(productivity.private.raw_n, 150);
  assert.equal(productivity.private.informative_n, 82);

});

test("WPS innovation uses an annual outcome window rather than the two-year wave interval", async () => {
  const source = await readFile(new URL("../app/ai-workplace-dashboard.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(source, /지난\s*2년 조직혁신/);
  assert.match(source, /2023년 한 해의 결과/);
  assert.match(source, /직접 AI·AX 관리문항은 2023년에만 관측됩니다/);
  assert.doesNotMatch(source, /workforce-ai-analysis/);
});
