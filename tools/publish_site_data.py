#!/usr/bin/env python3
"""把证据与实验原始 JSON 发布到 Cloudflare D1 的 site_data 表。

站点的只读接口由 Worker 提供：
  GET https://api.neox.loc.cc/data/evidence.json
  GET https://api.neox.loc.cc/data/experiments/<name>.json

需要环境变量 CLOUDFLARE_API_TOKEN（Workers/D1 写权限）；账号与库 id 可用
CF_ACCOUNT_ID / CF_D1_DATABASE_ID 覆盖，默认从 cloudflare/wrangler.toml 读取库 id。

用法：
  python3 tools/publish_site_data.py                  # evidence.json + data/experiments/*.json
  python3 tools/publish_site_data.py --evidence-only
  python3 tools/publish_site_data.py --base https://api.neox.loc.cc  # 只验证读取
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import pathlib
import re
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[1]
DEFAULT_ACCOUNT = "ecb71b3f29c6561e07b4a50cc727eeeb"
API = "https://api.cloudflare.com/client/v4"


def database_id() -> str:
    env = os.environ.get("CF_D1_DATABASE_ID")
    if env:
        return env
    toml = (ROOT / "cloudflare" / "wrangler.toml").read_text(encoding="utf-8")
    m = re.search(r'database_id\s*=\s*"([^"]+)"', toml)
    if not m:
        raise SystemExit("cannot find database_id in cloudflare/wrangler.toml")
    return m.group(1)


def cf_req(token: str, method: str, path: str, data=None):
    body = None
    headers = {"Authorization": "Bearer " + token}
    if data is not None:
        body = json.dumps(data).encode("utf-8")
        headers["Content-Type"] = "application/json"
    last = None
    for attempt in range(5):
        try:
            req = urllib.request.Request(API + path, data=body, headers=headers, method=method)
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read())
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(1.5 * (attempt + 1))
    raise SystemExit(f"Cloudflare API failed: {last}")


def d1_query(token: str, account: str, db: str, sql: str, params=None):
    payload = {"sql": sql}
    if params is not None:
        payload["params"] = params
    out = cf_req(token, "POST", f"/accounts/{account}/d1/database/{db}/query", payload)
    if not out.get("success"):
        raise SystemExit("D1 query failed: " + json.dumps(out.get("errors")))
    return out["result"]


def upsert(token: str, account: str, db: str, key: str, body: str, content_type: str):
    sha = hashlib.sha256(body.encode("utf-8")).hexdigest()
    d1_query(
        token, account, db,
        """INSERT INTO site_data (key, content_type, body, sha256, updated_at)
           VALUES (?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%S','now'))
           ON CONFLICT(key) DO UPDATE SET content_type=excluded.content_type,
             body=excluded.body, sha256=excluded.sha256, updated_at=excluded.updated_at""",
        [key, content_type, body, sha],
    )
    return sha


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--evidence", default=str(ROOT / "evidence.json"))
    ap.add_argument("--data-dir", default=str(ROOT / "data" / "experiments"))
    ap.add_argument("--evidence-only", action="store_true")
    ap.add_argument("--check", action="store_true", help="只读取校验，不写 D1")
    args = ap.parse_args()

    items = []
    ev = pathlib.Path(args.evidence)
    if ev.is_file():
        items.append(("evidence.json", ev.read_text(encoding="utf-8")))
    if not args.evidence_only:
        data_dir = pathlib.Path(args.data_dir)
        if data_dir.is_dir():
            for fn in sorted(data_dir.glob("*.json")):
                items.append((f"experiments/{fn.name}", fn.read_text(encoding="utf-8")))
    if not items:
        raise SystemExit(f"nothing to publish (evidence={ev}, data-dir={args.data_dir})")

    if args.check:
        base = "https://api.neox.loc.cc"
        obj = cf_req(os.environ["CLOUDFLARE_API_TOKEN"], "GET",
                     f"/accounts/{os.environ.get('CF_ACCOUNT_ID', DEFAULT_ACCOUNT)}/workers/scripts/neox-site-data/settings")
        if not obj.get("success"):
            raise SystemExit("cannot read worker settings")
        for key, body in items:
            req = urllib.request.Request(f"{base}/data/{key}", headers={"User-Agent": "neox-publish-check/1"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                got = resp.read().decode("utf-8")
            if got != body:
                raise SystemExit(f"mismatch for {key}")
        print(f"OK: {len(items)} objects match {base}/data/*")
        return 0

    token = os.environ.get("CLOUDFLARE_API_TOKEN")
    if not token:
        raise SystemExit("CLOUDFLARE_API_TOKEN is required to publish")
    account = os.environ.get("CF_ACCOUNT_ID") or os.environ.get("CLOUDFLARE_ACCOUNT_ID") or DEFAULT_ACCOUNT
    db = database_id()
    d1_query(token, account, db,
             """CREATE TABLE IF NOT EXISTS site_data (
                  key TEXT PRIMARY KEY,
                  content_type TEXT NOT NULL DEFAULT 'application/json; charset=utf-8',
                  body TEXT NOT NULL,
                  sha256 TEXT NOT NULL,
                  updated_at TEXT NOT NULL)""")
    for key, body in items:
        sha = upsert(token, account, db, key, body, "application/json; charset=utf-8")
        print(f"published {key} ({len(body)} chars, sha256 {sha[:12]})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
