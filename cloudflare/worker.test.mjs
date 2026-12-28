import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';

const ORIGIN = 'https://neox.loc.cc';

function makeCtx() {
  const pending = [];
  return {
    waitUntil(p) {
      pending.push(Promise.resolve(p).catch(() => {}));
    },
    async flush() {
      await Promise.all(pending);
    },
  };
}

// Minimal fake D1. `handler(sql, params, kind)` may return a canned value.
function makeDB(handler = () => undefined) {
  const calls = [];
  const defaultResult = (sql, params, kind) => {
    if (/SELECT 1 AS ok/.test(sql)) return { ok: 1 };
    if (/SELECT COUNT\(\*\) AS n FROM visits WHERE ts >= \?/.test(sql)) return { n: 3 };
    if (/SELECT COUNT\(\*\) AS n FROM visits$/.test(sql)) return { n: 42 };
    if (/SELECT COUNT\(\*\) AS n FROM feedback WHERE ip_hash = \?/.test(sql)) return { n: 0 };
    if (/SELECT COUNT\(\*\) AS total, COALESCE\(SUM\(helpful\)/.test(sql)) return { total: 3, helpful: 2, not_helpful: 1 };
    if (/SELECT kind, COUNT\(\*\) AS n FROM feedback GROUP BY kind/.test(sql)) return { results: [{ kind: 'unclear', n: 2 }, { kind: 'bug', n: 1 }] };
    if (/INSERT INTO feedback/.test(sql)) return { meta: { last_row_id: 9 } };
    if (/INSERT INTO pulse/.test(sql)) return { meta: { changes: 1 } };
    if (/FROM pulse ORDER BY day DESC/.test(sql)) {
      return { results: [{ day: '2026-12-25', ts: '2026-12-25 01:17:00', payload: JSON.stringify({ visits: { total: 42, today: 3 }, messages: 1, leads: 1, feedback: { total: 3, helpful: 2, not_helpful: 1, helpful_rate: 66.7, by_kind: { unclear: 2, bug: 1 } } }) }] };
    }
    if (/FROM feedback ORDER BY id DESC/.test(sql)) {
      return { results: [{ id: 9, ts: '2026-01-01 00:00:00', helpful: 0, kind: 'unclear', body: 'pricing was buried', email: '', path: '/', source: 'github', medium: 'social', campaign: 'launch' }] };
    }
    if (/SELECT COUNT\(\*\) AS n FROM messages WHERE ip_hash = \?/.test(sql)) return { n: 0 };
    if (/SELECT COUNT\(\*\) AS n FROM messages$/.test(sql)) return { n: 1 };
    if (/INSERT INTO messages/.test(sql)) return { meta: { last_row_id: 7 } };
    if (/INSERT INTO visits/.test(sql)) return { meta: { last_row_id: 1 } };
    if (/INSERT INTO events/.test(sql)) return { meta: { last_row_id: 1 } };
    if (/SELECT path, COUNT/.test(sql)) {
      return { results: [{ path: '/', n: 10 }] };
    }
    if (/top_countries|COALESCE\(country/.test(sql)) {
      return { results: [{ country: 'US', n: 5 }] };
    }
    if (/FROM visits GROUP BY COALESCE\(NULLIF\(source/.test(sql)) {
      return { results: [{ source: 'github', n: 10 }, { source: 'direct', n: 5 }] };
    }
    if (/FROM messages GROUP BY COALESCE\(NULLIF\(source/.test(sql)) {
      return { results: [{ source: 'github', n: 2 }] };
    }
    if (/SELECT event, COUNT/.test(sql)) {
      return { results: [{ event: 'cta_click', n: 4 }] };
    }
    if (/FROM messages ORDER BY id DESC/.test(sql)) {
      return {
        results: [
          { id: 1, ts: '2026-01-01 00:00:00', name: 'A', email: 'a@b.c', body: 'hi', path: '/', source: 'github', medium: 'social', campaign: 'launch' },
        ],
      };
    }
    return kind === 'all' ? { results: [] } : undefined;
  };

  return {
    calls,
    prepare(sql) {
      let params = [];
      const exec = (kind) => {
        calls.push({ sql, params, kind });
        const custom = handler(sql, params, kind);
        const out = custom !== undefined ? custom : defaultResult(sql, params, kind);
        return out;
      };
      return {
        bind(...args) {
          params = args;
          return this;
        },
        run() {
          return Promise.resolve(exec('run'));
        },
        first() {
          return Promise.resolve(exec('first'));
        },
        all() {
          return Promise.resolve(exec('all'));
        },
      };
    },
  };
}

function post(path, body, headers = {}, extra = {}) {
  return new Request(`https://neox-site-data.example${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
    ...extra,
  });
}

test('OPTIONS returns 204 with CORS headers for allowed origin', async () => {
  const res = await worker.fetch(new Request('https://x.test/api/visit', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), { DB: makeDB() }, makeCtx());
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.match(res.headers.get('Access-Control-Allow-Methods'), /POST/);
});

test('GET /health reports ok', async () => {
  const res = await worker.fetch(new Request('https://x.test/health', { headers: { Origin: ORIGIN } }), { DB: makeDB() }, makeCtx());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'neox-site-data');
});

test('POST /api/visit stores UTM attribution and returns counters', async () => {
  const db = makeDB();
  const env = { DB: db };
  const res = await worker.fetch(
    post('/api/visit', {
      path: '/pricing',
      utm_source: 'github',
      utm_medium: 'social',
      utm_campaign: 'launch',
      utm_content: 'post',
      utm_term: 'neox',
    }),
    env,
    makeCtx(),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { ok: true, visits_today: 3, visits_total: 42 });
  const ins = db.calls.find((c) => /INSERT INTO visits/.test(c.sql));
  assert.ok(ins);
  assert.equal(ins.params[1], '/pricing');
  assert.equal(ins.params[5], 'github');
  assert.equal(ins.params[6], 'social');
  assert.equal(ins.params[7], 'launch');
  assert.equal(ins.params[8], 'post');
  assert.equal(ins.params[9], 'neox');
});

test('POST /api/visit accepts nested utm and sanitizes/clamps values', async () => {
  const db = makeDB();
  const long = `x${'a'.repeat(300)}`;
  const res = await worker.fetch(
    post('/api/visit', { path: '/', utm: { utm_source: `evil\u0007\n${long}`, utm_campaign: 'c1' } }),
    { DB: db },
    makeCtx(),
  );
  assert.equal(res.status, 200);
  const ins = db.calls.find((c) => /INSERT INTO visits/.test(c.sql));
  assert.ok(ins.params[5].startsWith('evil'));
  assert.ok(!/[\u0000-\u001f\u007f]/.test(ins.params[5]));
  assert.equal(ins.params[5].length, 128);
  assert.equal(ins.params[7], 'c1');
});

test('POST /api/visit derives source from referrer host (strips www.)', async () => {
  const db = makeDB();
  const res = await worker.fetch(post('/api/visit', { path: '/', referrer: 'https://www.google.com/search?q=neox' }), { DB: db }, makeCtx());
  assert.equal(res.status, 200);
  const ins = db.calls.find((c) => /INSERT INTO visits/.test(c.sql));
  assert.equal(ins.params[5], 'google.com');
  assert.equal(ins.params[2], 'https://www.google.com/search?q=neox');
});

test('POST /api/visit defaults source to direct without utm or referrer', async () => {
  const db = makeDB();
  await worker.fetch(post('/api/visit', { path: '/' }), { DB: db }, makeCtx());
  const ins = db.calls.find((c) => /INSERT INTO visits/.test(c.sql));
  assert.equal(ins.params[5], 'direct');
});

test('GET /api/stats preserves legacy keys and adds sources/events/leads', async () => {
  const res = await worker.fetch(new Request('https://x.test/api/stats', { headers: { Origin: ORIGIN } }), { DB: makeDB() }, makeCtx());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.visits, { total: 42, today: 3 });
  assert.equal(body.messages, 1);
  assert.equal(body.leads, 1);
  assert.deepEqual(body.top_paths, [{ path: '/', n: 10 }]);
  assert.deepEqual(body.top_countries, [{ country: 'US', n: 5 }]);
  assert.deepEqual(body.sources, [
    { source: 'github', visits: 10, leads: 2 },
    { source: 'direct', visits: 5, leads: 0 },
  ]);
  assert.deepEqual(body.events, { cta_click: 4 });
});

test('POST /api/event accepts allowlisted event and stores fields', async () => {
  const db = makeDB();
  const res = await worker.fetch(
    post('/api/event', {
      event: 'cta_click',
      path: '/',
      detail: { button: 'hero' },
      utm: { utm_source: 'github', utm_medium: 'social', utm_campaign: 'launch' },
      session: 'sess-1',
    }),
    { DB: db },
    makeCtx(),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const ins = db.calls.find((c) => /INSERT INTO events/.test(c.sql));
  assert.ok(ins);
  assert.equal(ins.params[1], 'cta_click');
  assert.equal(ins.params[2], '/');
  assert.equal(ins.params[3], 'github');
  assert.equal(ins.params[4], 'social');
  assert.equal(ins.params[5], 'launch');
  assert.equal(ins.params[6], '{"button":"hero"}');
  assert.equal(ins.params[7], 'sess-1');
});

test('POST /api/event rejects unknown event names with 400', async () => {
  const db = makeDB();
  const res = await worker.fetch(post('/api/event', { event: 'drop_table', path: '/' }), { DB: db }, makeCtx());
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.equal(db.calls.length, 0);

  const res2 = await worker.fetch(post('/api/event', { path: '/' }), { DB: db }, makeCtx());
  assert.equal(res2.status, 400);
});

test('POST /api/message stores attribution and notifies webhook', async () => {
  const db = makeDB();
  const ctx = makeCtx();
  const fetched = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    fetched.push({ url, init });
    return new Response('{}', { status: 200 });
  };
  try {
    const env = {
      DB: db,
      ADMIN_TOKEN: 'secret',
      NOTIFY_WEBHOOK: 'https://hooks.example/notify',
    };
    const res = await worker.fetch(
      post(
        '/api/message',
        { name: 'Alice', email: 'a@b.c', body: 'Hello there', path: '/', utm_source: 'github', utm_medium: 'social', utm_campaign: 'launch' },
        { 'CF-Connecting-IP': '1.2.3.4' },
      ),
      env,
      ctx,
    );
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.deepEqual(body, { ok: true, id: 7, notified: true });
    await ctx.flush();
    const ins = db.calls.find((c) => /INSERT INTO messages/.test(c.sql));
    assert.ok(ins);
    assert.equal(ins.params[6], 'github');
    assert.equal(ins.params[7], 'social');
    assert.equal(ins.params[8], 'launch');
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0].url, 'https://hooks.example/notify');
    const payload = JSON.parse(fetched[0].init.body);
    assert.equal(payload.type, 'new_message');
    assert.equal(payload.id, 7);
    assert.equal(payload.name, 'Alice');
    assert.equal(payload.email, 'a@b.c');
    assert.equal(payload.body, 'Hello there');
    assert.equal(payload.source, 'github');
    assert.equal(payload.path, '/');
    assert.ok(payload.ts);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('POST /api/message succeeds when webhook fails', async () => {
  const db = makeDB();
  const ctx = makeCtx();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new Error('network down');
  };
  try {
    const res = await worker.fetch(
      post('/api/message', { body: 'Still stored' }),
      { DB: db, NOTIFY_WEBHOOK: 'https://hooks.example/notify' },
      ctx,
    );
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(body.id, 7);
    assert.equal(body.notified, false);
    await ctx.flush();
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('POST /api/message without notification channels returns notified false', async () => {
  const db = makeDB();
  const res = await worker.fetch(post('/api/message', { body: 'No channels' }), { DB: db }, makeCtx());
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.notified, false);
});

test('POST /api/message calls Telegram and Resend when configured', async () => {
  const db = makeDB();
  const ctx = makeCtx();
  const fetched = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    fetched.push({ url, init });
    return new Response('{}', { status: 200 });
  };
  try {
    const env = {
      DB: db,
      TELEGRAM_BOT_TOKEN: 'test-tg-token',
      TELEGRAM_CHAT_ID: '12345',
      RESEND_API_KEY: 're-key',
      NOTIFY_TO: 'ops@example.com',
      NOTIFY_FROM: 'site@example.com',
    };
    const res = await worker.fetch(post('/api/message', { name: 'Bob', email: 'b@c.d', body: 'Hi from tests', path: '/pricing' }), env, ctx);
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.notified, true);
    await ctx.flush();
    const urls = fetched.map((f) => f.url).sort();
    assert.deepEqual(urls, ['https://api.resend.com/emails', 'https://api.telegram.org/bottest-tg-token/sendMessage']);
    const tg = fetched.find((f) => f.url.includes('telegram'));
    const tgBody = JSON.parse(tg.init.body);
    assert.equal(tgBody.chat_id, '12345');
    assert.match(tgBody.text, /Hi from tests/);
    const rs = fetched.find((f) => f.url.includes('resend'));
    assert.equal(rs.init.headers.Authorization, 'Bearer re-key');
    const rsBody = JSON.parse(rs.init.body);
    assert.equal(rsBody.from, 'site@example.com');
    assert.deepEqual(rsBody.to, ['ops@example.com']);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('POST /api/message validates body length and rate limit (429)', async () => {
  const db = makeDB();
  const res = await worker.fetch(post('/api/message', { body: 'x' }), { DB: db }, makeCtx());
  assert.equal(res.status, 400);

  const dbLimited = makeDB((sql) => {
    if (/SELECT COUNT\(\*\) AS n FROM messages WHERE ip_hash/.test(sql)) return { n: 5 };
  });
  const res2 = await worker.fetch(post('/api/message', { body: 'Hello' }), { DB: dbLimited }, makeCtx());
  assert.equal(res2.status, 429);
  const body = await res2.json();
  assert.equal(body.ok, false);
});

test('Admin GET /api/messages requires token and returns new columns', async () => {
  const db = makeDB();
  const env = { DB: db, ADMIN_TOKEN: 'secret' };
  const resUnauth = await worker.fetch(new Request('https://x.test/api/messages'), env, makeCtx());
  assert.equal(resUnauth.status, 401);

  const resBad = await worker.fetch(new Request('https://x.test/api/messages', { headers: { Authorization: 'Bearer nope' } }), env, makeCtx());
  assert.equal(resBad.status, 401);

  const res = await worker.fetch(
    new Request('https://x.test/api/messages', { headers: { Authorization: 'Bearer secret', Origin: ORIGIN } }),
    env,
    makeCtx(),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.messages[0].source, 'github');
  const sel = db.calls.find((c) => /FROM messages ORDER BY id DESC/.test(c.sql));
  assert.match(sel.sql, /source, medium, campaign/);
});

test('Admin DELETE /api/messages/:id requires token and deletes', async () => {
  const db = makeDB();
  const env = { DB: db, ADMIN_TOKEN: 'secret' };
  const resUnauth = await worker.fetch(new Request('https://x.test/api/messages/7', { method: 'DELETE' }), env, makeCtx());
  assert.equal(resUnauth.status, 401);

  const res = await worker.fetch(
    new Request('https://x.test/api/messages/7', { method: 'DELETE', headers: { Authorization: 'Bearer secret', Origin: ORIGIN } }),
    env,
    makeCtx(),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  const del = db.calls.find((c) => /DELETE FROM messages WHERE id = \?/.test(c.sql));
  assert.ok(del);
  assert.deepEqual(del.params, [7]);
});

test('Unknown route returns 404', async () => {
  const res = await worker.fetch(new Request('https://x.test/nope'), { DB: makeDB() }, makeCtx());
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.ok, false);
});


test('POST /api/feedback validates and stores one-tap helpfulness', async () => {
  const db = makeDB();
  const bad = await worker.fetch(post('/api/feedback', { helpful: 'yes' }), { DB: db }, makeCtx());
  assert.equal(bad.status, 400);

  const short = await worker.fetch(post('/api/feedback', { helpful: false, body: 'x' }), { DB: db }, makeCtx());
  assert.equal(short.status, 400);

  const ok = await worker.fetch(
    post('/api/feedback', { helpful: true, kind: 'missing', path: '/#pricing', utm_source: 'hn', utm_medium: 'social' }),
    { DB: db },
    makeCtx(),
  );
  assert.equal(ok.status, 201);
  const body = await ok.json();
  assert.equal(body.ok, true);
  assert.equal(body.id, 9);
  const ins = db.calls.find((c) => /INSERT INTO feedback/.test(c.sql));
  assert.ok(ins);
  assert.deepEqual(ins.params.slice(1, 4), [1, 'missing', '']);
  assert.equal(ins.params[5], '/#pricing');
  assert.equal(ins.params[6], '19e36255972107d4');
  assert.equal(ins.params[7], 'hn');
  assert.equal(ins.params[8], 'social');
});

test('POST /api/feedback stores optional detail and notifies', async () => {
  const db = makeDB();
  const origFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(url);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const res = await worker.fetch(
      post('/api/feedback', { helpful: false, kind: 'unclear', body: '  what does this cost?  ', email: 'buyer@example.com' }),
      {
        DB: db,
        TELEGRAM_BOT_TOKEN: 'test-tg-token',
        TELEGRAM_CHAT_ID: '42',
        RESEND_API_KEY: 're_test',
        NOTIFY_TO: 'owner@example.com',
        NOTIFY_FROM: 'site@example.com',
      },
      makeCtx(),
    );
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.notified, true);
    const ins = db.calls.find((c) => /INSERT INTO feedback/.test(c.sql));
    assert.deepEqual(ins.params.slice(1, 5), [0, 'unclear', 'what does this cost?', 'buyer@example.com']);
    assert.ok(urls.some((u) => /api.telegram.org/.test(u)));
    assert.ok(urls.some((u) => /api.resend.com/.test(u)));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('POST /api/feedback enforces rate limit at 20 per hour', async () => {
  const db = makeDB((sql) => {
    if (/SELECT COUNT\(\*\) AS n FROM feedback WHERE ip_hash/.test(sql)) return { n: 20 };
  });
  const res = await worker.fetch(post('/api/feedback', { helpful: true }), { DB: db }, makeCtx());
  assert.equal(res.status, 429);
});

test('Admin GET and DELETE /api/feedback require token', async () => {
  const db = makeDB();
  const env = { DB: db, ADMIN_TOKEN: 'secret' };
  const unauth = await worker.fetch(new Request('https://x.test/api/feedback'), env, makeCtx());
  assert.equal(unauth.status, 401);

  const list = await worker.fetch(
    new Request('https://x.test/api/feedback', { headers: { Authorization: 'Bearer secret', Origin: ORIGIN } }),
    env,
    makeCtx(),
  );
  assert.equal(list.status, 200);
  const body = await list.json();
  assert.equal(body.feedback[0].kind, 'unclear');

  const delUnauth = await worker.fetch(new Request('https://x.test/api/feedback/9', { method: 'DELETE' }), env, makeCtx());
  assert.equal(delUnauth.status, 401);
  const del = await worker.fetch(
    new Request('https://x.test/api/feedback/9', { method: 'DELETE', headers: { Authorization: 'Bearer secret', Origin: ORIGIN } }),
    env,
    makeCtx(),
  );
  assert.equal(del.status, 200);
  const delCall = db.calls.find((c) => /DELETE FROM feedback WHERE id = \?/.test(c.sql));
  assert.deepEqual(delCall.params, [9]);
});

test('GET /api/stats reports feedback aggregates', async () => {
  const db = makeDB();
  const res = await worker.fetch(new Request('https://x.test/api/stats', { headers: { Origin: ORIGIN } }), { DB: db }, makeCtx());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.feedback.total, 3);
  assert.equal(body.feedback.helpful, 2);
  assert.equal(body.feedback.helpful_rate, 66.7);
  assert.deepEqual(body.feedback.by_kind, { unclear: 2, bug: 1 });
});

test('GET /api/pulse requires admin token and returns stored snapshots', async () => {
  const db = makeDB();
  const env = { DB: db, ADMIN_TOKEN: 'secret' };
  const denied = await worker.fetch(new Request('https://api.test/api/pulse'), env, makeCtx());
  assert.equal(denied.status, 401);
  const res = await worker.fetch(
    new Request('https://api.test/api/pulse?limit=5', { headers: { Authorization: 'Bearer secret' } }),
    env,
    makeCtx(),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.pulses.length, 1);
  assert.equal(body.pulses[0].day, '2026-12-25');
  assert.equal(body.pulses[0].stats.visits.total, 42);
  const sel = db.calls.find((c) => /FROM pulse ORDER BY day DESC/.test(c.sql));
  assert.ok(sel);
  assert.deepEqual(sel.params, [5]);
});

test('GET /data/evidence.json serves published row with ETag and CORS', async () => {
  const sha = 'a'.repeat(64);
  const db = makeDB((sql) => {
    if (/SELECT content_type, body, sha256, updated_at FROM site_data WHERE key = \?/.test(sql)) {
      return { content_type: 'application/json; charset=utf-8', body: '{"latest":{}}', sha256: sha, updated_at: '2026-12-28 13:00:00' };
    }
  });
  const res = await worker.fetch(new Request('https://api.test/data/evidence.json', { headers: { Origin: ORIGIN } }), { DB: db }, makeCtx());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Content-Type'), 'application/json; charset=utf-8');
  assert.equal(res.headers.get('ETag'), `"${sha}"`);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(await res.text(), '{"latest":{}}');
  const sel = db.calls.find((c) => /FROM site_data WHERE key = \?/.test(c.sql));
  assert.deepEqual(sel.params, ['evidence.json']);

  const cached = await worker.fetch(
    new Request('https://api.test/data/evidence.json', { headers: { Origin: ORIGIN, 'If-None-Match': `"${sha}"` } }),
    { DB: db },
    makeCtx(),
  );
  assert.equal(cached.status, 304);
});

test('GET /data/experiments/<name>.json serves published experiment rows', async () => {
  const db = makeDB((sql) => {
    if (/FROM site_data WHERE key = \?/.test(sql)) {
      return { content_type: 'application/json; charset=utf-8', body: '{"ok":true}', sha256: 'b'.repeat(64), updated_at: '2026-12-28 13:00:00' };
    }
  });
  const res = await worker.fetch(new Request('https://api.test/data/experiments/e1-facts-29.json'), { DB: db }, makeCtx());
  assert.equal(res.status, 200);
  const sel = db.calls.find((c) => /FROM site_data WHERE key = \?/.test(c.sql));
  assert.deepEqual(sel.params, ['experiments/e1-facts-29.json']);
});

test('data routes reject unpublished keys and missing rows', async () => {
  const db = makeDB();
  for (const path of ['/data/secret.txt', '/data/experiments/../x.json', '/data/experiments/%2e%2e%2fx.json', '/data/other.json']) {
    const res = await worker.fetch(new Request('https://api.test' + path), { DB: db }, makeCtx());
    assert.equal(res.status, 404, path);
  }
  const missing = await worker.fetch(new Request('https://api.test/data/evidence.json'), { DB: db }, makeCtx());
  assert.equal(missing.status, 404);
});

test('GET /data lists published objects without bodies', async () => {
  const db = makeDB((sql) => {
    if (/SELECT key, content_type, sha256, updated_at FROM site_data ORDER BY key/.test(sql)) {
      return { results: [{ key: 'evidence.json', content_type: 'application/json', sha256: 'a'.repeat(64), updated_at: '2026-12-28 13:00:00' }] };
    }
  });
  const res = await worker.fetch(new Request('https://api.test/data'), { DB: db }, makeCtx());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.objects.length, 1);
  assert.equal(body.objects[0].key, 'evidence.json');
});

test('scheduled handler writes a daily pulse snapshot', async () => {
  const db = makeDB();
  await worker.scheduled({ cron: '17 1 * * *' }, { DB: db });
  const ins = db.calls.find((c) => /INSERT INTO pulse/.test(c.sql));
  assert.ok(ins);
  assert.match(ins.params[0], /^\d{4}-\d{2}-\d{2}$/);
  const payload = JSON.parse(ins.params[2]);
  assert.equal(payload.visits.total, 42);
  assert.equal(payload.feedback.total, 3);
  assert.equal(payload.leads, 1);
});
