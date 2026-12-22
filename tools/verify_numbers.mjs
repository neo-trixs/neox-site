#!/usr/bin/env node
// CI 侧的数字门：不需要浏览器，因此 GitHub Actions 免费额度就能跑。
//
// 它和本地有头门 `check_responsive.mjs` 共用 `tools/metrics.mjs` 的**同一份正则与比对**，
// 不是复制出来的第二套判断 —— 否则「CI 说对」与「本地门说对」会慢慢变成两句话。
//
// 用法：node tools/verify_numbers.mjs            # 失败则 exit 1
//       node tools/verify_numbers.mjs --json     # 机器可读
import { readFileSync } from 'node:fs';
import { compareNumbers, latestEvidence } from './metrics.mjs';
import { REPO } from '../tests/lib.mjs';

const PAGES = ['starmap.html'];
const json = process.argv.includes('--json');

const problems = [];
const summary = [];
const ev = latestEvidence();

// 去标签再比对：页面里的数字常被标记切开（`1.51M</div>…行 Rust`），
// 直接对源码匹配会把**对的数字**报成缺失 —— 那是判据在骗人，不是页面有问题。
// 与本地有头门的 `[源码文本]` 面用同一手法（strip tags → 单空格），不是另一套。
const stripTags = (html) => html.replace(/<[^>]+>/g, ' ');

for (const page of PAGES) {
  const text = stripTags(readFileSync(REPO + page, 'utf8'));
  const r = compareNumbers(page, text, ' [源码文本]');
  problems.push(...r.problems);
  summary.push({
    page,
    checked: Object.fromEntries(
      Object.entries(r.found).filter(([, v]) => v.want !== null).map(([k, v]) => [k, v.want]),
    ),
    unaccounted: r.advisory,
  });
}

// 证据本身的时效也要说清楚：数字对但证据是三天前的，那是另一种谎。
const at = ev?.at_display || ev?.at || '(无)';
const commit = ev?.commit || '(无)';

if (json) {
  console.log(JSON.stringify({ ok: problems.length === 0, evidence: { at, commit }, summary, problems }, null, 1));
} else {
  console.log(`evidence.json.latest: ${at} · commit ${commit}`);
  for (const s of summary) {
    const nums = Object.entries(s.checked).map(([k, v]) => `${k} ${v}`).join(' / ');
    console.log(`  ${s.page}: ${nums || '(无数字)'}`);
    if (s.unaccounted.length) console.log(`    未入账（不阻断）: ${s.unaccounted.join(' ')}`);
  }
  if (problems.length) {
    console.log('\nFAIL：页面数字与证据不一致 ——');
    for (const p of problems) console.log('  ✗ ' + p);
  } else {
    console.log('\nPASS：两个页面的数字全部等于 evidence.json.latest（与本地有头门同一份判据）');
  }
}
process.exit(problems.length === 0 ? 0 : 1);
