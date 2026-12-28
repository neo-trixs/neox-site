// 数字判据的**单一实现**：本地有头门（check_responsive）与 CI 无头门（verify_numbers）
// 共用同一份正则与比对逻辑。
//
// 为什么单独成模块：两处各写一套正则 = 两个判据，其中一个迟早变成装饰；
// 而「CI 里说数字对」与「本地门说数字对」必须是同一句话。
// 事实源改为 Cloudflare D1 上的只读接口（仓库不再保存 evidence.json）：
//   GET https://api.neox.loc.cc/data/evidence.json
// 可用环境变量 NEOX_DATA_BASE 覆盖 API 基址。
const DATA_BASE = (process.env.NEOX_DATA_BASE || 'https://api.neox.loc.cc').replace(/\/+$/, '');
let CACHED_EVIDENCE = null;

export async function latestEvidence() {
  const url = `${DATA_BASE}/data/evidence.json`;
  let last = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'neox-site-verify/1' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const e = await res.json();
      CACHED_EVIDENCE = e.latest || (e.runs || [])[e.runs.length - 1] || {};
      return CACHED_EVIDENCE;
    } catch (err) {
      last = err;
      await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
    }
  }
  throw new Error(`cannot fetch ${url}: ${last && last.message ? last.message : last}`);
}

// 单位 → 事实源字段。正则必须带单位，否则会把「8 大星系 / 7 步 / L3」算成数据。
const METRICS = [
  { key: 'modules', from: 'capability', field: 'modules', unit: '个能力模块/个模块/节点/nodes', re: /(\d[\d,]*)\s*(?:个能力模块|个模块|节点|modules?\b|nodes\b)/g },
  { key: 'edges', from: 'capability', field: 'edges', unit: '条依赖边/条真实依赖/边/links/edges', re: /(\d[\d,]*)\s*(?:条依赖边|条真实依赖|条星链|条边|边\b|links?\b|edges?\b)/g },
  { key: 'caps_entries', from: 'capability', field: 'caps_entries', unit: '项能力标注/标签/capability tags', re: /(\d[\d,]*)\s*(?:项能力标注|项标注|标签|capability tags?\b)/g },
  // 「个…标签」是去重口径；只有部分页面写，缺席不阻断
  { key: 'caps_unique', from: 'capability', field: 'caps_unique', optional: true, unit: '个去重标签/unique tags', re: /(\d[\d,]*)\s*(?:个(?:去重|唯一)?标签|unique tags?\b)/g },
  { key: 'gates', from: 'arch_audit', field: 'gates', unit: '道架构门/道门/gates', re: /(\d[\d,]*)\s*(?:道架构门|道机器判据|道门|architecture gates?\b)/g },
  // 仓库体量：由 collect_evidence.py 的 inventory() 在**该次实跑的 commit** 上复算
  { key: 'crates', from: 'inventory', field: 'crates', unit: '个 crate/crates', re: /(\d[\d,]*)\s*(?:个\s*)?crates?\b/g },
  // 只有 index 报文件数；starmap 页面不写这个数（缺席不阻断，但出现了就必须对）
  { key: 'rust_files', from: 'inventory', field: 'rust_files', optional: true, unit: '个 Rust 文件', re: /(\d[\d,]*)\s*个?\s*(?:Rust\s*)?文件/g },
  { key: 'tests', from: 'inventory', field: 'tests', unit: '#[test] 计数', re: /(\d[\d,]*)\s*(?:个\s*)?#\[test\]/g },
  { key: 'loc', from: 'inventory', field: 'loc', unit: '百万行 Rust（保留两位）', scale: 1e-6, digits: 2, re: /(\d[\d.]*)\s*M\s*(?:行\s*Rust|LOC|lines?)/g },
];

// 页面上出现、但 evidence.json 里没有账的数字：只报告，不阻断（要升级成硬门得先入账）
const ADVISORY = [
  { key: 'test_prose', re: /(\d[\d,]*)\s*(?:个测试函数|个测试|test functions?\b)/g },
];

const numbers = (s) => [...s.matchAll(/[\d,]+/g)].map((m) => Number(m[0].replace(/,/g, '')));

/** 纯比对：页面文本里的数字 vs evidence.latest。**不碰浏览器** ——
 *  所以同一份判据既能在本地有头跑（布局+数字），也能在 CI 里无头跑（只数字）。
 *  两份正则各写一套就等于两个判据，其中一个迟早是装饰。 */
export function compareNumbers(page, text, where, strict = true) {
  if (!CACHED_EVIDENCE) throw new Error('latestEvidence() must be awaited before compareNumbers()');
  const ev = CACHED_EVIDENCE;
  const src = {
    capability: ev.gates?.capability || {},
    arch_audit: ev.gates?.arch_audit || {},
    inventory: ev.inventory || {},
  };
  const found = {};
  const problems = [];
  for (const m of METRICS) {
    let want = src[m.from]?.[m.field];
    if (m.scale && typeof want === 'number') want = Number((want * m.scale).toFixed(m.digits));
    const hits = [...text.matchAll(new RegExp(m.re.source, m.re.flags))].map((x) => Number(x[1].replace(/,/g, '')));
    if (want === undefined || want === null) {
      // 没跑：页面上不许出现具体数字来冒充（L5）
      if (hits.length) {
        problems.push(`${page}${where}: evidence 缺席 ${m.key}，页面却写了数字 ` + JSON.stringify([...new Set(hits)]));
      }
      continue;
    }
    if (m.optional && hits.length === 0) continue;
    if (!strict && hits.length === 0) continue;   // meta 面只做「出现即须一致」
    if (hits.length === 0) {
      problems.push(`${page}${where}: 页面上找不到 ${m.key}（${m.unit}）—— 数字锚点丢了，页面与证据脱钩`);
      continue;
    }
    const wrong = [...new Set(hits.filter((h) => h !== Number(want)))];
    if (wrong.length) {
      problems.push(`${page}${where}: ${m.key} 与 evidence.json 不一致（应为 ${want}，页面出现 ` + JSON.stringify(wrong) + '）');
      continue;
    }
    found[m.key] = { want, hits: [...new Set(hits)].length };
  }
  for (const m of ADVISORY) {
    const hits = [...new Set([...text.matchAll(new RegExp(m.re.source, m.re.flags))].map((x) => Number(x[1].replace(/,/g, ''))))];
    if (hits.length) found[m.key] = { want: null, values: hits };
  }
  const advisory = Object.entries(found).filter(([, v]) => v.want === null).map(([k, v]) => k + '=' + JSON.stringify(v.values));
  return { found, problems, advisory, where, page };
}

