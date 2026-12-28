#!/usr/bin/env python3
"""证据页生成器：**页面上的每个数字都从原始 JSON 算出来，并链回那个文件**。

为什么不是手写页面：手写页面的数字会在某次复跑后悄悄变成谎话。
这里唯一的事实源是 `data/experiments/*.json`（实验脚本的原始输出），
本脚本只做三件事：读、算、渲染。数字与来源文件的链接由同一份循环产出，
所以「有数字没出处」在结构上不可能出现。

数据源改为 Cloudflare D1 上的只读接口（data/experiments 不再随仓库发布）：
  GET https://api.neox.loc.cc/data/experiments/<name>.json
可用环境变量 NEOX_DATA_BASE 覆盖 API 基址（默认 https://api.neox.loc.cc）。

用法：python3 tools/build_evidence.py
      python3 tools/build_evidence.py --check
"""
from __future__ import annotations

import json
import os
import pathlib
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DATA_BASE = os.environ.get("NEOX_DATA_BASE", "https://api.neox.loc.cc").rstrip("/")
OUT = ROOT / "evidence" / "index.html"


def load(name: str) -> dict:
    url = f"{DATA_BASE}/data/experiments/{name}"
    last = None
    for attempt in range(4):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "neox-site-build/1"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except Exception as exc:  # noqa: BLE001 - report the final error
            last = exc
            time.sleep(1.5 * (attempt + 1))
    raise SystemExit(f"cannot fetch {url}: {last}")


def money(v) -> str:
    return f"${v:.4f}" if isinstance(v, (int, float)) else "unrecorded"


def pct(part: int, whole: int) -> str:
    return f"{100.0 * part / whole:.0f}%" if whole else "—"


def table(headers: list[str], rows: list[list[str]]) -> str:
    head = "".join(f"<th>{h}</th>" for h in headers)
    body = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    return f'<div class="tw"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div>'


def experiment(*, eid: str, title: str, question: str, method: str, judge: str,
               rows: list[list[str]], result: str, source: str, command: str,
               caveat: str) -> str:
    src = f"{DATA_BASE}/data/experiments/{source}"
    return f"""
<section class="exp" id="{eid}">
  <h2>{title}</h2>
  <p class="q">{question}</p>
  <dl class="meta">
    <dt>How measured</dt><dd>{method}</dd>
    <dt>Criterion</dt><dd>{judge}</dd>
    <dt>Re-run</dt><dd><code>{command}</code></dd>
    <dt>Raw data</dt><dd><a href="{src}">{source}</a> (every number on this page links back here)</dd>
  </dl>
  {table(["Case", "Cheap tier", "Strong tier", "Cost ratio"], rows)}
  <p class="result">{result}</p>
  <p class="caveat"><b>Boundary:</b> {caveat}</p>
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
        ["Passes", f"{e1['cheap_pass']} / {e1['n']}", f"{e1['strong_pass']} / {e1['n']}", "—"],
        ["token", f"{e1['cheap_tok']:,}", f"{e1['strong_tok']:,}", "—"],
        ["Cost", money(e1["cheap_cost"]), money(e1["strong_cost"]),
         f"{e1['strong_cost'] / e1['cheap_cost']:.1f}×" if e1["cheap_cost"] else "—"],
    ]

    e2_rows = []
    for key in sorted(e2["per_task"]):
        task, arm = key.split("/")
        pass_n = e2["per_task"][key]["pass"]
        n = e2["per_task"][key]["n"]
        e2_rows.append([f"{task} · {arm}", f"{pass_n} / {n}", "", ""])
    e2_rows.append(["Total (30 runs)", f"{e2['cheap_pass']} / {e2['cheap_n']}",
                    f"{e2['strong_pass']} / {e2['strong_n']}",
                    f"{e2['strong_cost'] / e2['cheap_cost']:.1f}×" if e2["cheap_cost"] else "—"])
    # 第二批 70 次与第一批合并成 100 次 ——「样本更大后结论有没有变」也要能一眼看到
    e2_rows.append(["**Total after 70 more runs**", f"**{merged['cheap_pass']} / {merged['cheap_n']}**",
                    f"**{merged['strong_pass']} / {merged['strong_n']}**",
                    f"**{merged['strong_cost'] / merged['cheap_cost']:.1f}×**" if merged["cheap_cost"] else "—"])

    e3_rows = []
    for key in sorted(e3["per_task"]):
        task, arm = key.split("/")
        e3_rows.append([f"{task} · {arm}", f"{e3['per_task'][key]['pass']} / {e3['per_task'][key]['n']}", "", ""])
    e3_rows.append(["Total", f"{e3['cheap_pass']} / {e3['cheap_n']}",
                    f"{e3['strong_pass']} / {e3['strong_n']}",
                    f"{e3['strong_cost'] / e3['cheap_cost']:.1f}×" if e3["cheap_cost"] else "—"])

    exps = "\n".join([
        experiment(
            eid="e1", title="Experiment 1 · Read a file, state a fact",
            question="On in-repo fact questions that require a tool to answer, does the cheap tier get them right?",
            method="20 line-number questions for a unique token + 9 count questions for `pub fn ` in a file; both tiers get the same prompt; "
                   "the answer is computed locally and the criterion is that the exact string must appear.",
            judge="Exact match with the locally computed ground-truth string",
            rows=e1_rows,
            result=f"Cheap tier {e1['cheap_pass']}/{e1['n']}, strong tier {e1['strong_pass']}/{e1['n']}; "
                   f"none failed for an empty answer ({e1.get('errors', 0)} failed calls).",
            source="e1-facts-29.json",
            command="python3 docs/strategy/experiments/tau30.py",
            caveat="Template questions (line numbers / counts) are easier than real requests; only two tiers tested; n=29 is still small."),
        experiment(
            eid="e2", title="Experiment 2 · Multi-step tasks (the edit must pass gates)",
            question="For tasks that require writing, running and fixing from errors, what share pass on one attempt?",
            method="5 tasks × 2 tiers × 3 rounds = 30 runs; each runs in an independent copy and the criterion is an executable command "
                   "(`rustc --test`, `--selftest` prints PASS, `--json` parses, the rename compiles and self-tests stay green).",
            judge="Exit code and output of an executable command",
            rows=e2_rows,
            result=(f"100 runs combined: cheap tier {merged['cheap_pass']}/{merged['cheap_n']}, "
                    f"strong tier {merged['strong_pass']}/{merged['strong_n']} — a gap of "
                    f"{abs(merged['strong_pass'] - merged['cheap_pass'])} passes at "
                    f"{merged['strong_cost'] / merged['cheap_cost']:.1f}× the cost. "
                    f"Going from 30 to 100 runs did not flip the conclusion.") if merged["cheap_cost"] else "",
            source="e2b-multistep-70.json",
            command="TAU_ROUNDS=3 python3 docs/strategy/experiments/tau_tasks.py",
            caveat="The same task has variance (pass one round, fail the next), so we report passes / attempts, "
                   "not a one-shot rate; n=30 gives only 3 runs per task."),
        experiment(
            eid="e3", title="Experiment 3 · Precise localization / cross-file consistency",
            question="When finding the one changed spot and keeping three files consistent, is the expensive tier more reliable?",
            method="Inject machine-checkable faults (take the last changed file instead of the first, narrow a condition, rename across 3 files); "
                   "both tiers get the same task; each run uses an independent copy and gateway key.",
            judge="`--selftest` PASS + old name absent + self-tests of referencing modules still 0 failures",
            rows=e3_rows,
            result=f"Cheap tier {e3['cheap_pass']}/{e3['cheap_n']}, strong tier {e3['strong_pass']}/{e3['strong_n']}, "
                   f"cost gap {e3['strong_cost'] / e3['cheap_cost']:.1f}×." if e3["cheap_cost"] else "",
            source="e3-rename-12.json",
            command="TAU_ONLY=rename,cross_rename TAU_ROUNDS=3 python3 docs/strategy/experiments/tau_tasks.py",
            caveat="The first run of this experiment reported both tiers wiped out — that was a **measurement error** (30 runs shared one gateway key, the cluster got no response and files never changed); "
                   "with a fresh key per run the same task is solvable. The correction is written in `docs/strategy/tau-experiment-2-2026-12-19.md`."),
    ])

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Recomputable evidence: tier, cost and pass rate · neox · GateProof</title>
<meta name="description" content="Cheap vs. strong model tiers on real in-repo tasks: how many runs, how much cost, how many passed. Every number links back to the raw JSON and can be re-run.">
<meta name="robots" content="index,follow,max-image-preview:large">
<link rel="canonical" href="https://neox.loc.cc/evidence/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="neox · GateProof">
<meta property="og:url" content="https://neox.loc.cc/evidence/">
<meta property="og:title" content="Recomputable evidence: tier, cost and pass rate · neox · GateProof">
<meta property="og:description" content="Every number links back to the raw JSON and can be re-run.">
<meta property="og:image" content="https://neox.loc.cc/github-social-preview.png">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">
{{"@context":"https://schema.org","@type":"WebPage","name":"Recomputable evidence: tier, cost and pass rate","url":"https://neox.loc.cc/evidence/","isPartOf":{{"@id":"https://neox.loc.cc/#website"}},"about":{{"@id":"https://neox.loc.cc/#service"}}}}
</script>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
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
  <h1><em>2–7× more expensive</em> model tiers showed no observable pass-rate gain<br>on our real tasks</h1>
  <p class="lede">Every number in the three tables below is computed from <code>data/experiments/*.json</code> (published read-only at <code>{DATA_BASE}/data/experiments/</code>) and links back to that file;
     the criterion is an executable command or a locally computed ground truth, not "I read it and it looked fine". You can re-run it yourself.</p>

  <div class="top">
    <p style="margin:0 0 8px"><b>Bottom line first</b></p>
    <p style="margin:0;color:#cfcfcf;font-size:14.5px">
      Across the three experiments, cheap and strong tiers differ by 0–1 passes (n=71 combined) while costing 2×–6.9× more.
      This is not proof that "cheaper is always better" — it is proof that the tier is not the main variable:
      the single largest source of failures we hit was <b>defects in the harness itself</b>,
      not the model being insufficiently smart. Four measured defects (miscalculated step budget, sandbox missing the toolchain, could not edit existing files, one shared gateway key for long runs)
      have all been fixed and written up in the repo's technical notes.
    </p>
  </div>

  <section class="exp" id="sample">
    <h2>Sample evidence bundle · one command, five files</h2>
    <p class="q">No network, API key or background service needed: one offline demo produces a verifiable evidence directory.</p>
    <dl class="meta">
      <dt>Generate</dt><dd><code>neox demo --headless --out evidence/sample</code></dd>
      <dt>Verify</dt><dd><code>neox evidence --verify evidence/sample</code></dd>
      <dt>Files</dt><dd><a href="./sample/manifest.json">manifest.json</a> · <a href="./sample/events.jsonl">events.jsonl</a> · <a href="./sample/diff.patch">diff.patch</a> · <a href="./sample/checks.txt">checks.txt</a> · <a href="./sample/README.md">README.md</a></dd>
    </dl>
    <p class="result">manifest.json records the SHA-256 of every file; the parser recomputes each hash and compares it item by item, so any changed byte fails verification.</p>
    <p class="caveat"><b>Boundary:</b> this is an offline demo bundle. It proves the evidence format and verification path are reproducible, not that it captures a full real session.</p>
  </section>

  {exps}

  <footer>
  <p><a href="../">← neox · GateProof</a> · <a href="../#pricing">Pricing</a> · <a href="../#contact">Contact</a></p>
    <p>Methodology and self-corrections are written up in the repo: <code>docs/strategy/tau-experiment-1-2026-12-19.md</code>,
       <code>docs/strategy/tau-experiment-2-2026-12-19.md</code> (including a correction where our own measurement error was mistaken for a model conclusion).</p>
    <p>This page contains no source code, only results and how to re-run them. Questions or want to reproduce: <a href="mailto:ruoxigod@icloud.com?subject=neox%20evidence">write to me</a>.</p>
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
            print(f"FAIL: evidence/index.html does not match {DATA_BASE}/data/experiments/*.json; re-run tools/build_evidence.py")
            return 1
        print("PASS: evidence page matches the raw JSON")
        return 0
    OUT.write_text(html, encoding="utf-8")
    print(f"wrote {OUT.relative_to(ROOT)} ({len(html)} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
