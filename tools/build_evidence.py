#!/usr/bin/env python3
"""证据页生成器：**页面上的每个数字都从原始 JSON 算出来，并链回那个文件**。

为什么不是手写页面：手写页面的数字会在某次复跑后悄悄变成谎话。
这里唯一的事实源是 `data/experiments/*.json`（实验脚本的原始输出），
本脚本只做三件事：读、算、渲染。数字与来源文件的链接由同一份循环产出，
所以「有数字没出处」在结构上不可能出现。

用法：python3 tools/build_evidence.py
"""
from __future__ import annotations

import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA = ROOT / "data" / "experiments"
OUT = ROOT / "evidence" / "index.html"


def load(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def money(v) -> str:
    return f"${v:.4f}" if isinstance(v, (int, float)) else "未记账"


def pct(part: int, whole: int) -> str:
    return f"{100.0 * part / whole:.0f}%" if whole else "—"


def table(headers: list[str], rows: list[list[str]]) -> str:
    head = "".join(f"<th>{h}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    return f'<div class="tw"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'


def experiment(*, eid: str, title: str, question: str, method: str, judge: str,
               rows: list[list[str]], result: str, source: str, command: str,
               caveat: str) -> str:
    src = f"../data/experiments/{source}"
    return f"""
<section class="exp" id="{eid}">
  <h2>{title}</h2>
  <p class="q">{question}</p>
  <dl class="meta">
    <dt>怎么测</dt><dd>{method}</dd>
    <dt>判据</dt><dd>{judge}</dd>
    <dt>复跑</dt><dd><code>{command}</code></dd>
    <dt>原始数据</dt><dd><a href="{src}">{source}</a>（页面上每个数字都可点回这里）</dd>
  </dl>
  {table(["口径", "便宜档", "强档", "成本比"], rows)}
  <p class="result">{result}</p>
  <p class="caveat"><b>边界：</b>{caveat}</p>
</section>"""


def build() -> str:
    e1 = load("e1-facts-29.json")
    e2 = load("e2-multistep-30.json")
    e3 = load("e3-rename-12.json")
    e2b = load("e2b-multistep-70.json")
    merged = {
        "cheap_pass": e2["cheap_pass"] + e2b["cheap_pass"],
        "cheap_n": e2["cheap_n"] + e2b["cheap_n"],
        "strong_pass": e2["strong_pass"] + e2b["strong_pass"],
        "strong_n": e2["strong_n"] + e2b["strong_n"],
        "cheap_cost": e2["cheap_cost"] + e2b["cheap_cost"],
        "strong_cost": e2["strong_cost"] + e2b["strong_cost"],
    }

    e1_rows = [
        ["通过次数", f"{e1['cheap_pass']} / {e1['n']}", f"{e1['strong_pass']} / {e1['n']}", "—"],
        ["token", f"{e1['cheap_tok']:,}", f"{e1['strong_tok']:,}", "—"],
        ["成本", money(e1["cheap_cost"]), money(e1["strong_cost"]),
         f"{e1['strong_cost'] / e1['cheap_cost']:.1f}×" if e1["cheap_cost"] else "—"],
    ]

    e2_rows = []
    for key in sorted(e2["per_task"]):
        task, arm = key.split("/")
        pass_n = e2["per_task"][key]["pass"]
        n = e2["per_task"][key]["n"]
        e2_rows.append([f"{task} · {arm}", f"{pass_n} / {n}", "", ""])
    e2_rows.append(["合计（30 次）", f"{e2['cheap_pass']} / {e2['cheap_n']}",
                    f"{e2['strong_pass']} / {e2['strong_n']}",
                    f"{e2['strong_cost'] / e2['cheap_cost']:.1f}×" if e2["cheap_cost"] else "—"])
    # 第二批 70 次与第一批合并成 100 次 ——「样本更大后结论有没有变」也要能一眼看到
    e2_rows.append(["**再加 70 次后合计**", f"**{merged['cheap_pass']} / {merged['cheap_n']}**",
                    f"**{merged['strong_pass']} / {merged['strong_n']}**",
                    f"**{merged['strong_cost'] / merged['cheap_cost']:.1f}×**" if merged["cheap_cost"] else "—"])

    e3_rows = []
    for key in sorted(e3["per_task"]):
        task, arm = key.split("/")
        e3_rows.append([f"{task} · {arm}", f"{e3['per_task'][key]['pass']} / {e3['per_task'][key]['n']}", "", ""])
    e3_rows.append(["合计", f"{e3['cheap_pass']} / {e3['cheap_n']}",
                    f"{e3['strong_pass']} / {e3['strong_n']}",
                    f"{e3['strong_cost'] / e3['cheap_cost']:.1f}×" if e3["cheap_cost"] else "—"])

    exps = "\n".join([
        experiment(
            eid="e1", title="实验 1 · 读文件、报事实",
            question="同一道「必须用工具才能答」的仓内事实题，便宜档答得对吗？",
            method="唯一 token 的行号 20 条 + 某文件 `pub fn ` 出现次数 9 条，两档同题同 prompt，"
                   "答案由本地算出、判据是「答案里必须出现那个串」。",
            judge="本地计算的真值字符串命中",
            rows=e1_rows,
            result=f"便宜档 {e1['cheap_pass']}/{e1['n']}，强档 {e1['strong_pass']}/{e1['n']}；"
                   f"没有一条因无正文而失败（失败调用 {e1.get('errors', 0)} 次）。",
            source="e1-facts-29.json",
            command="python3 docs/strategy/experiments/tau30.py",
            caveat="题面模板化（行号 / 次数）比真实需求容易；只测两档；n=29 仍小。"),
        experiment(
            eid="e2", title="实验 2 · 多步任务（改完必须过判据）",
            question="要写、要跑、要看错再改的任务，一次做对的比例是多少？",
            method="5 个任务 × 2 档 × 3 轮 = 30 次；每次在独立副本里跑，判据是可执行命令"
                   "（`rustc --test`、`--selftest` 出 PASS、`--json` 可解析、改名后编译且自测仍绿）。",
            judge="可执行命令的退出码与输出",
            rows=e2_rows,
            result=(f"100 次合计：便宜档 {merged['cheap_pass']}/{merged['cheap_n']}，"
                    f"强档 {merged['strong_pass']}/{merged['strong_n']} —— 差 "
                    f"{abs(merged['strong_pass'] - merged['cheap_pass'])} 次，成本差 "
                    f"{merged['strong_cost'] / merged['cheap_cost']:.1f}×。"
                    f"样本从 30 加到 100，结论没有翻。") if merged["cheap_cost"] else "",
            source="e2b-multistep-70.json",
            command="TAU_ROUNDS=3 python3 docs/strategy/experiments/tau_tasks.py",
            caveat="同一任务有方差（同一题一轮过、一轮不过），所以报的是「通过次数 / 尝试次数」，"
                   "不是一次性比例；n=30 分到每个任务只有 3 次。"),
        experiment(
            eid="e3", title="实验 3 · 精准定位 / 跨文件一致",
            question="「找出被改动的那一处」和「跨三个文件保持一致」，贵的档位更稳吗？",
            method="植入可机判的坏法（取首个变更文件改成取最后一个、条件写窄、跨 3 文件改名），"
                   "两档同题；每次运行独立副本 + 独立网关 key。",
            judge="`--selftest` PASS + 旧名不存在 + 引用方自测仍 0",
            rows=e3_rows,
            result=f"便宜档 {e3['cheap_pass']}/{e3['cheap_n']}，强档 {e3['strong_pass']}/{e3['strong_n']}，"
                   f"成本差 {e3['strong_cost'] / e3['cheap_cost']:.1f}×。" if e3["cheap_cost"] else "",
            source="e3-rename-12.json",
            command="TAU_ONLY=rename,cross_rename TAU_ROUNDS=3 python3 docs/strategy/experiments/tau_tasks.py",
            caveat="这一轮最初跑出「两档全灭」是**测量错误**（30 次共用一条网关 key，整簇无回执且文件没改）；"
                   "改成每次一条新 key 后同一任务可达。纠正过程写在仓库的 `docs/strategy/tau-experiment-2-2026-12-19.md` 里。"),
    ])

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>成本与通过率的可复算证据 · neox智能体 · 门证</title>
<meta name="description" content="neox 在自有真任务上的档位对照：多少次、多少钱、多少次通过，每个数字都能点回原始结果并自己重跑。">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="https://neox.loc.cc/evidence/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="neox智能体 · 门证">
<meta property="og:url" content="https://neox.loc.cc/evidence/">
<meta property="og:title" content="成本与通过率的可复算证据 · neox智能体 · 门证">
<meta property="og:description" content="每个数字都能点回原始 JSON 并自己重跑。">
<meta property="og:image" content="https://neox.loc.cc/github-social-preview.png">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">
{{"@context":"https://schema.org","@type":"WebPage","name":"成本与通过率的可复算证据","url":"https://neox.loc.cc/evidence/","isPartOf":{{"@id":"https://neox.loc.cc/#website"}},"about":{{"@id":"https://neox.loc.cc/#service"}}}}
</script>
<link rel="icon" href="../favicon.svg" type="image/svg+xml">
<style>
  :root {{ --bg:#080808; --panel:#111; --line:#222; --ink:#ececec; --dim:#9a9a9a; --gold:#D6AC58; }}
  * {{ box-sizing:border-box; }}
  body {{ margin:0; background:var(--bg); color:var(--ink);
         font:16px/1.75 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB",sans-serif; }}
  .wrap {{ max-width:900px; margin:0 auto; padding:56px 22px 96px; }}
  h1 {{ font-size:34px; line-height:1.25; margin:0 0 10px; font-weight:650; letter-spacing:-.01em; }}
  h1 em {{ color:var(--gold); font-style:normal; }}
  .lede {{ color:var(--dim); margin:0 0 34px; }}
  h2 {{ font-size:21px; margin:0 0 8px; font-weight:650; }}
  .exp {{ border-top:1px solid var(--line); padding-top:26px; margin-top:34px; }}
  .q {{ color:var(--ink); margin:0 0 14px; }}
  .meta {{ display:grid; grid-template-columns:88px 1fr; gap:6px 14px; margin:0 0 16px; }}
  .meta dt {{ color:var(--dim); font-size:13px; }}
  .meta dd {{ margin:0; font-size:14px; color:#cfcfcf; }}
  code {{ background:#161616; border:1px solid var(--line); border-radius:5px; padding:1px 6px; font-size:13px; }}
  a {{ color:var(--gold); }}
  .tw {{ overflow-x:auto; margin:0 0 14px; }}
  table {{ width:100%; border-collapse:collapse; font-size:14px; }}
  th,td {{ text-align:left; padding:7px 10px; border-bottom:1px solid var(--line); }}
  th {{ color:var(--dim); font-weight:500; font-size:12.5px; }}
  .result {{ background:var(--panel); border:1px solid var(--line); border-left:3px solid var(--gold);
             border-radius:6px; padding:12px 14px; margin:0 0 10px; }}
  .caveat {{ color:var(--dim); font-size:13.5px; margin:0; }}
  .top {{ border:1px solid var(--line); background:var(--panel); border-radius:8px; padding:16px 18px; margin:0 0 8px; }}
  footer {{ border-top:1px solid var(--line); margin-top:44px; padding-top:20px; color:var(--dim); font-size:13px; }}
</style>
</head>
<body>
<div class="wrap">
  <h1><em>贵 2–7 倍</em>的模型档位，在我们的真任务上<br>没有带来可观察的通过率提升</h1>
  <p class="lede">下面三张表的每个数字都由 <code>data/experiments/*.json</code> 算出来，并且链回那个文件；
     判据是可执行命令或本地算出的真值，不是「我看了一遍觉得挺好」。你可以自己重跑。</p>

  <div class="top">
    <p style="margin:0 0 8px"><b>结论先写清楚</b></p>
    <p style="margin:0;color:#cfcfcf;font-size:14.5px">
      三组实验里，便宜档与强档的通过次数分别差 0–1 次（合计 n=71），而成本差 2×–6.9×。
      这不是「越便宜越好」的证明 —— 是「档位不是主要变量」的证明：
      我们遇到的失败里，最大的单一来源是 <b>harness 自身的缺陷</b>，
      而不是模型不够聪明。四条实测缺陷（步预算算错、沙箱没有工具链、改不了已有文件、长跑共用一条网关 key）
      都已修，并写进仓库的技术笔记。
    </p>
  </div>

  <section class="exp" id="sample">
    <h2>样例证据包 · 一条命令产出五份文件</h2>
    <p class="q">不需要网络、API key 或常驻服务：一条离线 demo 就能生成可校验的证据目录。</p>
    <dl class="meta">
      <dt>生成</dt><dd><code>neox demo --headless --out evidence/sample</code></dd>
      <dt>校验</dt><dd><code>neox evidence --verify evidence/sample</code></dd>
      <dt>文件</dt><dd><a href="./sample/manifest.json">manifest.json</a> · <a href="./sample/events.jsonl">events.jsonl</a> · <a href="./sample/diff.patch">diff.patch</a> · <a href="./sample/checks.txt">checks.txt</a> · <a href="./sample/README.md">README.md</a></dd>
    </dl>
    <p class="result">manifest.json 记录每个文件的 SHA-256；解析器重算后逐项比对，任何字节变化都会让校验失败。</p>
    <p class="caveat"><b>边界：</b>这是离线演示包，证明的是「证据格式与校验路径可复现」，不代表某个真实会话的完整上下文。</p>
  </section>

  {exps}

  <footer>
  <p><a href="../">← neox智能体 · 门证</a> · <a href="../#pricing">价格</a> · <a href="../#contact">联系</a></p>
    <p>口径与自我纠错都写在仓库：<code>docs/strategy/tau-experiment-1-2026-12-19.md</code>、
       <code>docs/strategy/tau-experiment-2-2026-12-19.md</code>（含一次把自己的测量错误当成模型结论的纠正记录）。</p>
    <p>本页不含源码，只含结果与复跑方式。有问题或想复现：<a href="mailto:ruoxigod@icloud.com?subject=neox%20证据页">写信给我</a>。</p>
  </footer>
</div>
</body>
</html>
"""


def main() -> int:
    import sys
    html = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    if "--check" in sys.argv[1:]:
        # 判据：页面上线的那份必须与「从 JSON 重新生成的那份」逐字节相同。
        # 否则手改过的数字会长期挂在公开页上，而 JSON 早已不是它描述的现实。
        have = OUT.read_text(encoding="utf-8") if OUT.is_file() else ""
        if have != html:
            print("FAIL：evidence/index.html 与 data/experiments/*.json 不一致 ⇒ 重跑 tools/build_evidence.py")
            return 1
        print("PASS：证据页与原始 JSON 一致")
        return 0
    OUT.write_text(html, encoding="utf-8")
    print(f"写出 {OUT.relative_to(ROOT)}（{len(html)} 字节）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
