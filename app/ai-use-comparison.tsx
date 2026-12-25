import wpsExplorer from "./data/wps-explorer.json";
import kipaDigital from "./data/supplemental-kipa-digital.json";
import personal from "./data/supplemental-personal.json";
import workforce from "./data/supplemental-workforce.json";
import institutions from "./data/public-institution-innovation.json";

type Survey = { questions: Array<{ id: string; groups: Array<{ valid_n?: number | null; responses?: Array<{ code: string | number; n: number | null }> }> }> };
const surveys = [...kipaDigital.datasets, ...personal.datasets, ...workforce.datasets] as unknown as Survey[];

/** Counts come from the same files as the charts. The first group of a question is every respondent. */
function yes(id: string) {
  const group = surveys.flatMap((survey) => survey.questions).find((question) => question.id === id)?.groups[0];
  return { n: group?.responses?.find((answer) => String(answer.code) === "1")?.n ?? null, of: group?.valid_n ?? null };
}
function workplaces(sector: "public" | "private") {
  const stats = wpsExplorer.slices.find((slice) => slice.year === 2023 && slice.private_size_id === "all")?.key_items.find((item) => item.column === "ai001")?.[sector];
  return { n: stats?.responses.find((answer) => answer.code === 1)?.n ?? null, of: stats?.valid_n ?? null };
}
const adoption = institutions.observations.find((item) => item.sourceId === "D06" && item.metric === "AI 도입·활용");

const sameItem = "같은 문항. 규모와 업종은 맞추지 않음";
const sameName = "같은 조사의 같은 이름 문항. 응답자 구성이 달라 모집단 증가율은 아님";
const changed = "2023년은 챗봇만, 2024년은 생성형 AI 전체를 물음";
const rows: Array<{ name: string; who: string; asked: string; count: { n: number | null; of: number | null }; pair: string; why: string }> = [
  { name: "WPS 공공 2023", who: "사업체", asked: "2023년 말 AI를 활용하는가", count: workplaces("public"), pair: "WPS 민간 2023", why: sameItem },
  { name: "WPS 민간 2023", who: "사업체", asked: "2023년 말 AI를 활용하는가", count: workplaces("private"), pair: "WPS 공공 2023", why: sameItem },
  { name: "KIPA 2023", who: "공무원 개인", asked: "생성형 AI 챗봇을 업무에 써 본 적이 있는가", count: yes("kipa_government_genai_chatbot_2023_q3"), pair: "", why: "공무원에게 업무 활용 경험을 물은 조사는 이 화면에 하나뿐" },
  { name: "KISDI 2023", who: "일반 개인", asked: "생성형 AI를 이용한 경험이 있는가", count: yes("kisdi_2023_q23"), pair: "KISDI 2024", why: sameName },
  { name: "KISDI 2024", who: "일반 개인", asked: "생성형 AI를 이용한 경험이 있는가", count: yes("kisdi_2024_q24"), pair: "KISDI 2023", why: sameName },
  { name: "KMP 2023", who: "만 7세 이상 개인", asked: "최근 3개월에 챗GPT 등 AI 챗봇을 썼는가", count: yes("kmp_2023_p23k06002"), pair: "", why: changed },
  { name: "KMP 2024", who: "만 7세 이상 개인", asked: "최근 3개월에 생성형 AI 서비스를 썼는가", count: yes("kmp_2024_p24d31002"), pair: "", why: changed },
  { name: "NIA 2024", who: "AI 전자정부서비스를 들어 본 시민", asked: "최근 1년에 AI 전자정부서비스를 이용했는가", count: yes("2024_q24"), pair: "", why: "분모가 서비스를 아는 사람뿐이고 전자정부서비스만 물음" },
];

export default function AiUseComparison() {
  return <section className="ai-panel ai-use-comparison" id="ai-use-comparison" aria-labelledby="ai-use-comparison-title"><div className="ai-panel-heading"><div><span>BEFORE COMPARING</span><div><h2 id="ai-use-comparison-title">AI 이용 비율, 조사끼리 비교해도 되나</h2><p>답한 쪽, 물은 말, 분모가 같을 때만 비교합니다. 비율은 모두 가중치를 쓰지 않은 응답 비율이며 모집단 추정치가 아닙니다.</p></div></div></div>
    <table><caption>AI를 쓴다고 답한 비율과 비교할 수 있는 조사</caption><thead><tr><th scope="col">조사</th><th scope="col">답한 쪽과 물은 말</th><th scope="col">비율</th><th scope="col">비교할 수 있는 조사</th></tr></thead><tbody>{rows.map(({ name, who, asked, count, pair, why }) => <tr key={name}><th scope="row">{name}</th><td><b>{who}</b><small>{asked}</small></td><td>{count.n === null || !count.of ? "산출 불가" : <><strong>{(count.n / count.of * 100).toFixed(1)}%</strong><small>{count.of.toLocaleString("ko-KR")} 중 {count.n.toLocaleString("ko-KR")}</small></>}</td><td><b>{pair || "다른 조사와 비교하지 않음"}</b><small>{why}</small></td></tr>)}</tbody></table>
    {adoption ? <p className="ai-perception-note">공공 AX 화면의 2022년 AI 도입·활용 {adoption.value}%(D06)는 응답한 기관 {adoption.denominator.replace(" 기관", "")}를 센 값이라 위 조사와 비교하지 않습니다. ALIO 공시(D05)의 활용사례 보유기관 수는 전체 대상기관 수가 없어 비율로 바꾸지 않습니다.</p> : null}
  </section>;
}
