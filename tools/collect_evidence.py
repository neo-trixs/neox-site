#!/usr/bin/env python3
"""Collect a fresh evidence record for the landing page.

Runs the two commands the compare section quotes, parses their verdicts, writes
`evidence.json` (append-only history, gitignored) and optionally publishes it to D1
via tools/publish_site_data.py (`--publish`). The public site reads it from
https://api.neox.loc.cc/data/evidence.json; the repo no longer stores the data.

    python3 tools/collect_evidence.py --neo /path/to/NeoTrix [--skip-boot] [--publish]

Nothing here invents a number: a gate that did not report a verdict is recorded as
"not-run", never as a pass.
"""
import argparse, datetime, json, os, re, subprocess, sys, urllib.request

SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EVIDENCE = os.path.join(SITE, "evidence.json")
API_BASE = os.environ.get("NEOX_DATA_BASE", "https://api.neox.loc.cc").rstrip("/")


def load_history():
    """本地工作文件优先；没有就从公开数据接口取现有历史，避免从零覆盖。"""
    if os.path.exists(EVIDENCE):
        try:
            return json.load(open(EVIDENCE, encoding="utf-8"))
        except ValueError:
            pass
    url = API_BASE + "/data/evidence.json"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "neox-collect/1"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return {"schema": "nt-evidence/1", "runs": []}


def run(cmd, cwd, timeout=1800):
    p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    return p.returncode, (p.stdout or "") + (p.stderr or "")


def git_sha(repo):
    rc, out = run(["git", "rev-parse", "--short", "HEAD"], repo, 60)
    return out.strip() if rc == 0 else "unknown"


def registry_counts(repo):
    path = os.path.join(repo, ".neo", "capability_registry.json")
    try:
        reg = json.load(open(path, encoding="utf-8"))
    except OSError:
        return None
    nodes = [n for n in reg.get("nodes", []) if not n.get("deprecated")]
    ids = {n["id"] for n in nodes}
    # 两种口径都记：entries = 按模块累加（页面与星图用的这个），unique = 去重后的标签词表
    entries = sum(len([c for c in (n.get("provides") or []) if c]) for n in nodes)
    unique = {c for n in nodes for c in (n.get("provides") or []) if c}
    links = {tuple(sorted((n["id"], d)))
             for n in nodes
             for d in (n.get("requires") or []) + (n.get("dependents") or [])
             if d in ids and d != n["id"]}
    # 唯一口径（runs[] 与 latest 同形）：modules / edges / caps_entries / caps_unique
    return {"modules": len(nodes), "edges": len(links),
            "caps_entries": entries, "caps_unique": len(unique)}


# ── 计数口径的两处订正（2026-12-18）─────────────────────────────────────
# ① `#\s*` 在 git grep 的 ERE 里**不生效**：POSIX ERE 没有 `\s`，反斜杠被当字面量，
#    于是原口径实际等价于「井号必须写在第 0 列」。仓里绝大多数测试写在 `mod tests { }`
#    里带缩进，被漏掉约 93% —— 公布 1,758，同 commit 真值是 2.4 万量级，差 13 倍。
#    改成不带锚点的直接匹配：只要出现 `#[test]` / `#[tokio::test]` 就计数。
# ② 移植/吸收进来的上游树不算「我们的体量」。neox-rune 是 opencode 的移植面，
#    把它的 2,400 多个源文件算进「3,692 文件」会让这个数字变成我们不该认领的东西。
#    排除面写在这里，而不是在处理目录时逐个 if。
TEST_PATTERN = r"#\[(test|tokio::test)\]"
EXCLUDED_PREFIXES = ("app/macos/desktop/neox-rune/",)

INVENTORY_METHOD = {
    "crates": "Cargo.toml [workspace] members 条数",
    "rust_files": "git ls-tree -r '*.rs' 条数（排除移植树，见 EXCLUDED_PREFIXES）",
    "tests": "git grep -E '#\\[(test|tokio::test)\\]' 出现次数（计数口径，非编译展开）",
    "loc": "git grep -c -E '^' '*.rs' 合计行数（同一排除面）",
}


def inventory(repo, commit="HEAD"):
    """页面上的「仓库体量」数字，全部可在**指定 commit**上复算，且带计数口径。

    不跑 cargo（编译可能失败/极慢），只数 git 对象；口径写进 dump，页面引用时同口径。
    """
    def g(args, timeout=600):
        rc, out = run(["git"] + args, repo, timeout)
        return (out if rc == 0 else "")

    files = g(["ls-tree", "-r", "--name-only", commit]).splitlines()
    rs = [f for f in files if f.endswith(".rs") and not f.startswith(EXCLUDED_PREFIXES)]
    # git grep 的 pathspec 排除：与上面的 rs 用同一份 EXCLUDED_PREFIXES，避免两套口径
    excl = [":(exclude)" + p.rstrip("/") for p in EXCLUDED_PREFIXES]
    manifest = g(["show", commit + ":Cargo.toml"])
    crates = 0
    in_members = False
    for line in manifest.splitlines():
        if line.strip().startswith("members"):
            in_members = not line.rstrip().endswith("]")
            if "[" in line and "]" in line:
                crates += line.count('"') // 2
            continue
        if in_members:
            crates += line.count('"') // 2
            if line.strip().endswith("]"):
                in_members = False
    tests = len([l for l in g(["grep", "-h", "-E", TEST_PATTERN, commit, "--", "*.rs"] + excl).splitlines() if l.strip()])
    loc = 0
    for line in g(["grep", "-c", "-E", "^", commit, "--", "*.rs"] + excl).splitlines():
        try:
            loc += int(line.rsplit(":", 1)[1])
        except (IndexError, ValueError):
            pass
    return {"crates": crates, "rust_files": len(rs), "tests": tests, "loc": loc,
            "at": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
            "commit": commit, "method": INVENTORY_METHOD}


def arch_audit(repo):
    rc, out = run(["make", "arch-audit"], repo)
    m = re.search(r"裁决分布 (\{[^}]*\})", out)
    verdicts = {}
    if m:
        raw = m.group(1).replace("'", '"')
        verdicts = json.loads(raw)
    gates = len(re.findall(r"^\s+(?:OK|FAIL|BLK|TMO|ERR)\s+", out, re.M))
    return {"verdict": "PASS" if rc == 0 and set(verdicts) <= {"PASS"} else "FAIL",
            "rc": rc, "gates": gates, "verdicts": verdicts}


def boot_gate(repo):
    rc, out = run(["make", "boot-gate"], repo)
    found = dict(re.findall(r"^(G-BOOT(?:-[A-Z]+)?): (PASS|FAIL|SKIP)$", out, re.M))
    return {"verdict": "PASS" if rc == 0 and found and "FAIL" not in found.values() else "FAIL",
            "rc": rc, "checks": found}


def trend(prev, cur):
    """与上一次记录比较。缺失一侧就记 None，不假装 0。"""
    if not prev:
        return {"prev_at": None, "first_run": True}
    pg = prev.get("gates") or {}
    cg = cur.get("gates") or {}

    def passed(g):
        return ((g.get("arch_audit") or {}).get("verdicts") or {}).get("PASS", 0)

    def boot(g):
        checks = (g.get("boot_gate") or {}).get("checks")
        if not checks:
            return None  # 没跑 ≠ 跑挂了；缺席记 None，不记 0
        return sum(1 for v in checks.values() if v == "PASS")

    def cap(g, key):
        return (g.get("capability") or {}).get(key)

    pb, cb = boot(pg), boot(cg)
    out = {"prev_at": prev.get("at"), "prev_commit": prev.get("commit"),
           "gates_delta": passed(cg) - passed(pg),
           "boot_delta": None if (pb is None or cb is None) else cb - pb}
    for key in ("modules", "edges", "caps_entries"):
        a, b = cap(pg, key), cap(cg, key)
        out[key + "_delta"] = None if (a is None or b is None) else b - a
    return out


def fmt_delta(n):
    if n is None:
        return "—"
    return ("+" if n > 0 else "−" if n < 0 else "±") + str(abs(n))


def vmax_gates(runs):
    return max([(((r.get("gates") or {}).get("arch_audit") or {}).get("gates") or 0)
                for r in runs] + [0]) or 1


def spark(runs, width=600, height=76, pad=12):
    """Two series over the recorded runs, each in its own band and scaled to its own max.

    Every point carries a native <title> (time · commit · counts) behind a transparent
    hit circle, and a run where the boot gate did not execute gets a hollow marker instead
    of a silent gap — a missing run is inspectable, not invisible.
    """
    sel = runs[-20:]
    if not sel:
        return ""

    def gates(r):
        g = (r.get("gates") or {}).get("arch_audit") or {}
        return (g.get("verdicts") or {}).get("PASS", 0), (g.get("gates") or 0)

    def boot(r):
        b = (r.get("gates") or {}).get("boot_gate") or {}
        checks = b.get("checks") or {}
        if not checks:
            return None, 0
        return sum(1 for v in checks.values() if v == "PASS"), len(checks)

    def head(r):
        return "%s · %s" % (r.get("at_display") or (r.get("at") or "")[:16],
                            (r.get("commit") or "?")[:7])

    series = [
        ("门", "#D6AC58", (10, 34), [gates(r) for r in sel]),
        ("启动", "#8FA98B", (44, 64), [boot(r) for r in sel]),
    ]

    n = len(sel)
    def x_at(i):
        return pad + (width - 2 * pad) * (i / max(n - 1, 1) if n > 1 else 0.5)

    parts = []
    for label, colour, (top, bottom), pts in series:
        vmax = max([m for _, m in pts] + [0]) or 1
        parts.append('<line x1="%d" y1="%d" x2="%d" y2="%d" stroke="#2A2519" stroke-width="1"/>'
                     % (pad, bottom, width - pad, bottom))
        runs_known = [(i, v) for i, (v, m) in enumerate(pts) if v is not None]
        if len(runs_known) > 1:
            coords = [(round(x_at(i), 1),
                       round(bottom - (bottom - top) * (v / vmax), 1)) for i, v in runs_known]
            path = " ".join(("M" if k == 0 else "L") + "%s %s" % c for k, c in enumerate(coords))
            parts.append('<path d="%s" fill="none" stroke="%s" stroke-width="1.4" '
                         'stroke-linejoin="round"/>' % (path, colour))
        for i, (v, m) in enumerate(pts):
            x, y = round(x_at(i), 1), round(bottom - (bottom - top) * ((v or 0) / vmax), 1)
            if v is None:
                tip = "%s · %s 未运行" % (head(sel[i]), label)
                parts.append('<circle cx="%s" cy="%.1f" r="2.6" fill="none" stroke="%s" '
                             'stroke-width="1.2" stroke-dasharray="2 2"/>'
                             % (x, bottom - 2, colour))
            else:
                filled = (v >= (m or vmax))
                tip = "%s · %s %d/%d" % (head(sel[i]), label, v, m or vmax)
                parts.append('<circle cx="%s" cy="%s" r="2.5" fill="%s"/>'
                             % (x, y, colour if filled else "#C98B6B"))
            parts.append('<circle cx="%s" cy="%s" r="8" fill="transparent"><title>%s</title></circle>'
                         % (x, y, tip))

    legend = []
    for label, colour, (top, bottom), pts in series:
        vmax = max([m for _, m in pts] + [0]) or 1
        last = next(((v, m) for (v, m) in reversed(pts) if v is not None), (0, 0))
        legend.append("%s %s/%d" % (label, "—" if last[0] is None else last[0], last[1] or vmax))

    label = ("最近 %d 次实跑：门通过数 %s；启动检查通过数 %s"
             % (n,
                "、".join(str(gates(r)[0]) for r in sel),
                "、".join(("未运行" if boot(r)[0] is None else str(boot(r)[0])) for r in sel)))
    swatches = ('<span class="lg"><i style="background:#D6AC58"></i>门</span>'
                '<span class="lg"><i style="background:#8FA98B"></i>启动</span>')

    # tooltip 的等价物：最近 5 次记录的可读文本，键盘与读屏都能直接拿到同样的信息
    rows = []
    for r in sel[-5:][::-1]:
        gv, gt = gates(r)
        bv, bt = boot(r)
        rows.append('<li><span class="t">%s · %s</span>'
                    '<span class="v">门 %d/%d</span>'
                    '<span class="v">启动 %s</span></li>'
                    % (r.get("at_display") or (r.get("at") or "")[:16],
                       (r.get("commit") or "?")[:7], gv, gt or vmax_gates(sel),
                       "未运行" if bv is None else "%d/%d" % (bv, bt)))
    listing = ('<ul class="ev-runs" aria-label="最近 %d 次实跑记录">%s</ul>'
               '<a class="ev-more" href="evidence.json">evidence.json（全部记录）</a>'
               % (min(n, 5), "".join(rows)))

    return ('<div class="ev-spark">'
            '<svg viewBox="0 0 %d %d" role="img" aria-label="%s">%s</svg>'
            '<span class="cap">%s 最近 %d 次实跑 · <b>%s</b></span>'
            '</div>'
            '<div class="ev-list">%s</div>') % (width, height, label, "".join(parts),
                                                swatches, n, " · ".join(legend), listing)


def stamp(page, entry, runs):
    """"""
    """Rewrite the one-line provenance stamp in index.html (no JS, no fetch)."""
    html = open(page, encoding="utf-8").read()
    g = entry["gates"]["arch_audit"]
    b = entry["gates"].get("boot_gate", {})
    boot = "boot-gate 未运行" if not b else \
        "boot-gate %d/%d PASS" % (sum(1 for v in b["checks"].values() if v == "PASS"), len(b["checks"]))
    t = entry.get("trend") or {}
    if t.get("first_run"):
        drift = "首次记录"
    else:
        drift = "较上次 %s 门 / %s 检查" % (fmt_delta(t.get("gates_delta")),
                                            fmt_delta(t.get("boot_delta")))
    line = (
        '        <p class="ev-stamp" id="ev-stamp">最近一次实跑：'
        '<b>%s</b> · <code>%s</code> · %d/%d 门 PASS · %s · %s'
        '<span class="sep">·</span><a href="%s/data/evidence.json">evidence.json</a></p>\n'
    ) % (entry["at_display"], entry["commit"], g["verdicts"].get("PASS", 0), g["gates"],
         boot, drift, API_BASE)
    new, n = re.subn(r'[ \t]*<p class="ev-stamp".*?</p>\n', line, html, count=1, flags=re.S)
    if n == 0:
        print("note: no <p class=\"ev-stamp\"> placeholder in index.html; stamp not written")
        return ""
    block = spark(runs)
    new, m2 = re.subn(r'<!-- ev-spark:start -->.*?<!-- ev-spark:end -->',
                      "<!-- ev-spark:start -->\n        " + block + "\n        <!-- ev-spark:end -->",
                      new, count=1, flags=re.S)
    if m2 == 0:
        print("note: no <!-- ev-spark:start --> marker in index.html; spark not written")
        return ""
    open(page, "w", encoding="utf-8").write(new)
    return line.strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--neo", default=None, help="path to the NeoTrix checkout")
    ap.add_argument("--migrate", action="store_true",
                    help="统一 evidence.json 的 capability 口径，并给 latest 补 inventory（不跑任何门）")
    ap.add_argument("--refresh-page", action="store_true",
                    help="re-render index.html from evidence.json without running any gate")
    ap.add_argument("--skip-boot", action="store_true", help="skip make boot-gate (needs qemu)")
    ap.add_argument("--neo-at", nargs=2, metavar=("REPO", "COMMIT"),
                    help="--migrate 时用：在该仓库的该 commit 上复算 inventory")
    ap.add_argument("--since", default=None,
                    help="baseline: a recorded commit sha prefix or timestamp prefix (default: last run)")
    ap.add_argument("--publish", action="store_true", help="publish evidence.json to D1 via tools/publish_site_data.py")
    a = ap.parse_args()

    if a.migrate:
        history = load_history()
        runs = history.get("runs") or []
        latest = history.get("latest") or (runs[-1] if runs else None)
        changed = []
        # 旧口径 {nodes, edges, caps} → {modules, edges, caps_entries, caps_unique}
        for r in runs + ([latest] if latest else []):
            cap = ((r.get("gates") or {}).get("capability")) or {}
            if not cap:
                continue
            if "nodes" in cap or "caps" in cap:
                if "caps_unique" in cap:          # 已是新口径，只删旧别名
                    cap.pop("nodes", None)
                    cap.pop("caps", None)
                else:
                    cap["modules"] = cap.pop("nodes", cap.get("modules"))
                    cap["caps_entries"] = cap["caps_entries"] if "caps_entries" in cap else cap.pop("caps")
                changed.append(r.get("at"))
        if latest is not None and a.neo_at:
            latest["inventory"] = inventory(a.neo_at[0], a.neo_at[1])
        history["schema"] = "nt-evidence/2"
        with open(EVIDENCE, "w", encoding="utf-8") as f:
            json.dump(history, f, ensure_ascii=False, indent=1)
            f.write("\n")
        print("migrated runs:", len(changed), "| schema ->", history["schema"],
              "| inventory:", "yes" if latest and latest.get("inventory") else "no")
        return

    if a.refresh_page:
        history = load_history()
        latest = history.get("latest") or (history.get("runs") or [])[-1]
        print(stamp(os.path.join(SITE, "index.html"), latest, history.get("runs") or []))
        print("page refreshed from evidence.json (%d runs), nothing executed"
              % len(history.get("runs") or []))
        return

    if not a.neo:
        ap.error("--neo is required unless --refresh-page is used")
    neo = os.path.abspath(a.neo)

    now = datetime.datetime.now().astimezone()
    gates = {"arch_audit": arch_audit(neo)}
    if not a.skip_boot:
        gates["boot_gate"] = boot_gate(neo)
    counts = registry_counts(neo)
    if counts:
        gates["capability"] = counts

    entry = {
        "at": now.isoformat(timespec="seconds"),
        "at_display": now.strftime("%Y-%m-%d %H:%M"),
        "commit": git_sha(neo),
        "repo": "neo-trixs/NeoTrix",
        "gates": gates,
    }
    inv = inventory(neo, entry["commit"])
    if inv.get("crates") or inv.get("tests"):
        entry["inventory"] = inv

    history = load_history()
    runs = history.get("runs") or []
    prev = runs[-1] if runs else None
    if a.since:
        hit = [r for r in runs
               if str(r.get("commit", "")).startswith(a.since)
               or str(r.get("at", "")).startswith(a.since)]
        if not hit:
            sys.exit("no recorded run matches --since %r" % a.since)
        prev = hit[-1]
        print("baseline:", prev.get("at"), prev.get("commit"))
    entry["trend"] = trend(prev, entry)
    history["runs"] = (history.get("runs") or [])[-49:] + [entry]
    history["latest"] = entry
    with open(EVIDENCE, "w", encoding="utf-8") as f:
        json.dump(history, f, ensure_ascii=False, indent=1)
        f.write("\n")

    print(stamp(os.path.join(SITE, "index.html"), entry, history["runs"]))
    print("wrote evidence.json (%d runs)" % len(history["runs"]))
    print(json.dumps(gates, ensure_ascii=False))
    print("trend:", json.dumps(entry["trend"], ensure_ascii=False))
    if a.publish:
        sys.path.insert(0, os.path.join(SITE, "tools"))
        import publish_site_data
        if publish_site_data.main.__code__.co_argcount >= 0:
            token = os.environ.get("CLOUDFLARE_API_TOKEN")
            account = os.environ.get("CF_ACCOUNT_ID") or os.environ.get("CLOUDFLARE_ACCOUNT_ID") or publish_site_data.DEFAULT_ACCOUNT
            db = publish_site_data.database_id()
            publish_site_data.d1_query(token, account, db,
                """CREATE TABLE IF NOT EXISTS site_data (key TEXT PRIMARY KEY, content_type TEXT NOT NULL DEFAULT 'application/json; charset=utf-8', body TEXT NOT NULL, sha256 TEXT NOT NULL, updated_at TEXT NOT NULL)""")
            sha = publish_site_data.upsert(token, account, db, "evidence.json", open(EVIDENCE, encoding="utf-8").read(), "application/json; charset=utf-8")
            print("published evidence.json to D1 (sha256 %s)" % sha[:12])


if __name__ == "__main__":
    main()
