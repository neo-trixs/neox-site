// neox-site-data — Cloudflare Worker + D1 data server for neox.loc.cc / neo-trixs.github.io
// Routes:
//   GET  /health                      liveness + db reachability
//   POST /api/visit                   record a page view, return counters
//   POST /api/event                   record an allowlisted conversion event
//   GET  /api/stats                   aggregate counters (public)
//   POST /api/message                 store a contact message (+ optional notifications)
//   GET  /api/messages                list messages (Authorization: Bearer ADMIN_TOKEN)
//   DELETE /api/messages/:id          delete one message (admin)
//   POST /api/feedback                store one-tap helpfulness + optional text
//   GET  /api/feedback                list feedback (Authorization: Bearer ADMIN_TOKEN)
//   DELETE /api/feedback/:id          delete one feedback entry (admin)
//   GET  /data                       list published data objects
//   GET  /data/evidence.json         latest evidence snapshot (D1 site_data)
//   GET  /data/experiments/<name>.json  experiment result JSON (D1 site_data)

const ALLOWED_ORIGINS = [
  'https://neox.loc.cc',
  'https://neo-trixs.github.io',
  'http://neox.loc.cc',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

const ALLOWED_EVENTS = new Set([
  'cta_click',
  'copy_command',
  'outbound_click',
  'lead_submit',
  'pricing_view',
]);
const FEEDBACK_KINDS = new Set(['unclear', 'missing', 'bug', 'pricing', 'other']);

function cors(origin) {
  const allow = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status = 200, origin = '') {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...cors(origin) },
  });
}

const nowIso = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const utf8 = new TextEncoder();

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', utf8.encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function clean(s, n) {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n);
}

function clamp(s, n) {
  return clean(s, n);
}

function pickString(...vals) {
  for (const v of vals) {
    if (typeof v === 'string' && v.trim()) return v;
  }
  return '';
}

function extractAttribution(body) {
  const b = body && typeof body === 'object' ? body : {};
  const u = b.utm && typeof b.utm === 'object' ? b.utm : {};
  return {
    source: clean(pickString(u.utm_source, u.source, b.utm_source, b.source), 128),
    medium: clean(pickString(u.utm_medium, u.medium, b.utm_medium, b.medium), 128),
    campaign: clean(pickString(u.utm_campaign, u.campaign, b.utm_campaign, b.campaign), 128),
    content: clean(pickString(u.utm_content, u.content, b.utm_content, b.content), 128),
    term: clean(pickString(u.utm_term, u.term, b.utm_term, b.term), 128),
  };
}

function hostFromReferrer(referer) {
  if (!referer) return '';
  try {
    const raw = /^[a-z][a-z0-9+.-]*:\/\//i.test(referer) ? referer : `https://${referer}`;
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, '');
    return clean(host, 128);
  } catch {
    return '';
  }
}

function deriveSource(explicit, referer) {
  if (explicit) return explicit;
  return hostFromReferrer(referer) || 'direct';
}

function eventDetail(detail) {
  if (typeof detail === 'string') return clean(detail, 500);
  if (detail == null) return '';
  try {
    return clean(JSON.stringify(detail), 500);
  } catch {
    return '';
  }
}

async function sendNotifications(env, payload) {
  const tasks = [];

  if (env.NOTIFY_WEBHOOK) {
    tasks.push(async () => {
      const r = await fetch(env.NOTIFY_WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!r.ok) throw new Error(`webhook ${r.status}`);
      return true;
    });
  }

  const isFeedback = payload.type === 'new_feedback';
  const title = isFeedback
    ? `New feedback on neox.loc.cc (${payload.helpful ? 'helpful' : 'not helpful'})`
    : 'New message on neox.loc.cc';
  const lines = isFeedback
    ? [
        'New feedback on neox.loc.cc',
        `id: ${payload.id}`,
        `helpful: ${payload.helpful ? 'yes' : 'no'} / kind: ${payload.kind || '-'}`,
        `email: ${payload.email || '-'}`,
        `source: ${payload.source || 'direct'} / path: ${payload.path || '-'}`,
        '',
        payload.body || '(no text)',
      ]
    : [
        'New message on neox.loc.cc',
        `id: ${payload.id}`,
        `from: ${payload.name || '-'} <${payload.email || '-'}>`,
        `source: ${payload.source || 'direct'} / path: ${payload.path || '-'}`,
        '',
        payload.body,
      ];

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    tasks.push(async () => {
      const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: lines.join('\n') }),
      });
      if (!r.ok) throw new Error(`telegram ${r.status}`);
      return true;
    });
  }

  if (env.RESEND_API_KEY && env.NOTIFY_TO && env.NOTIFY_FROM) {
    tasks.push(async () => {
      const emailLines = isFeedback
        ? [
            `id: ${payload.id}`,
            `ts: ${payload.ts}`,
            `helpful: ${payload.helpful ? 'yes' : 'no'}`,
            `kind: ${payload.kind || '-'}`,
            `email: ${payload.email || '-'}`,
            `path: ${payload.path || '-'}`,
            `source: ${payload.source || '-'}`,
            '',
            payload.body || '(no text)',
          ]
        : [
            `id: ${payload.id}`,
            `ts: ${payload.ts}`,
            `name: ${payload.name}`,
            `email: ${payload.email}`,
            `path: ${payload.path}`,
            `source: ${payload.source}`,
            '',
            payload.body,
          ];
      const r = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
        },
        body: JSON.stringify({
          from: env.NOTIFY_FROM,
          to: [env.NOTIFY_TO],
          subject: `${title} (${payload.source || 'direct'})`,
          text: emailLines.join('\n'),
        }),
      });
      if (!r.ok) throw new Error(`resend ${r.status}`);
      return true;
    });
  }

  if (!tasks.length) return false;
  const results = await Promise.allSettled(tasks.map((fn) => fn()));
  return results.some((r) => r.status === 'fulfilled' && r.value === true);
}

async function computeStats(env) {

        const today = nowIso().slice(0, 10);
        const total = await env.DB.prepare('SELECT COUNT(*) AS n FROM visits').first();
        const td = await env.DB.prepare('SELECT COUNT(*) AS n FROM visits WHERE ts >= ?').bind(`${today} 00:00:00`).first();
        const byPath = await env.DB.prepare('SELECT path, COUNT(*) AS n FROM visits GROUP BY path ORDER BY n DESC LIMIT 10').all();
        const byCountry = await env.DB.prepare("SELECT COALESCE(country,'??') AS country, COUNT(*) AS n FROM visits GROUP BY country ORDER BY n DESC LIMIT 10").all();
        const msg = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages').first();
        const srcVisits = await env.DB.prepare(
          "SELECT COALESCE(NULLIF(source,''),'direct') AS source, COUNT(*) AS n FROM visits GROUP BY COALESCE(NULLIF(source,''),'direct') ORDER BY n DESC LIMIT 20",
        ).all();
        const srcLeads = await env.DB.prepare(
          "SELECT COALESCE(NULLIF(source,''),'direct') AS source, COUNT(*) AS n FROM messages GROUP BY COALESCE(NULLIF(source,''),'direct')",
        ).all();
        const evRows = await env.DB.prepare('SELECT event, COUNT(*) AS n FROM events GROUP BY event').all();
        const leadMap = new Map((srcLeads.results || []).map((r) => [r.source, r.n]));
        const sources = (srcVisits.results || []).map((r) => ({
          source: r.source,
          visits: r.n,
          leads: leadMap.get(r.source) || 0,
        }));
        const events = {};
        for (const r of evRows.results || []) events[r.event] = r.n;
        const fb = await env.DB.prepare(
          'SELECT COUNT(*) AS total, COALESCE(SUM(helpful),0) AS helpful, COALESCE(SUM(CASE WHEN helpful=0 THEN 1 ELSE 0 END),0) AS not_helpful FROM feedback',
        ).first();
        const fbKinds = await env.DB.prepare('SELECT kind, COUNT(*) AS n FROM feedback GROUP BY kind ORDER BY n DESC').all();
        const byKind = {};
        for (const r of fbKinds.results || []) byKind[r.kind || 'other'] = r.n;
        const fbTotal = Number(fb.total || 0);
        const fbHelpful = Number(fb.helpful || 0);
        const feedback = {
          total: fbTotal,
          helpful: fbHelpful,
          not_helpful: Number(fb.not_helpful || 0),
          helpful_rate: fbTotal ? Math.round((fbHelpful * 1000) / fbTotal) / 10 : null,
          by_kind: byKind,
        };
          return {
    visits: { total: total.n, today: td.n },
    messages: msg.n,
    top_paths: byPath.results,
    top_countries: byCountry.results,
    sources,
    events,
    leads: msg.n,
    feedback,
  };
}

async function runPulse(env, date = new Date()) {
  const stats = await computeStats(env);
  const ts = date.toISOString().replace('T', ' ').slice(0, 19);
  const day = ts.slice(0, 10);
  await env.DB.prepare(
    'INSERT INTO pulse (day, ts, payload) VALUES (?,?,?) ON CONFLICT(day) DO UPDATE SET ts=excluded.ts, payload=excluded.payload',
  )
    .bind(day, ts, JSON.stringify(stats))
    .run();
  return { day, ts, stats };
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const origin = req.headers.get('Origin') || '';
    const p = url.pathname;

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });

    try {
      if (p === '/health' && req.method === 'GET') {
        const row = await env.DB.prepare('SELECT 1 AS ok').first();
        return json({ ok: row?.ok === 1, service: 'neox-site-data', db: 'd1', ts: nowIso() }, 200, origin);
      }

      if (p === '/api/visit' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const path = clamp(body.path || url.searchParams.get('path') || '/', 200);
        const referer = clamp(pickString(body.referrer, body.ref), 300);
        const ua = clamp(req.headers.get('User-Agent') || '', 200);
        const country = (req.cf && req.cf.country) || null;
        const attr = extractAttribution(body);
        const source = deriveSource(attr.source, referer);
        await env.DB.prepare(
          'INSERT INTO visits (ts, path, referer, country, ua, source, medium, campaign, content, term) VALUES (?,?,?,?,?,?,?,?,?,?)',
        )
          .bind(nowIso(), path, referer, country, ua, source, attr.medium, attr.campaign, attr.content, attr.term)
          .run();
        const today = nowIso().slice(0, 10);
        const t = await env.DB.prepare('SELECT COUNT(*) AS n FROM visits WHERE ts >= ?').bind(`${today} 00:00:00`).first();
        const a = await env.DB.prepare('SELECT COUNT(*) AS n FROM visits').first();
        return json({ ok: true, visits_today: t.n, visits_total: a.n }, 200, origin);
      }

      if (p === '/api/event' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const event = clean(body.event, 64);
        if (!ALLOWED_EVENTS.has(event)) return json({ ok: false, error: 'invalid event' }, 400, origin);
        const path = clamp(body.path || url.searchParams.get('path') || '/', 200);
        const attr = extractAttribution(body);
        const source = attr.source || 'direct';
        const detail = eventDetail(body.detail);
        const session = clamp(body.session || '', 100);
        await env.DB.prepare(
          'INSERT INTO events (ts, event, path, source, medium, campaign, detail, session) VALUES (?,?,?,?,?,?,?,?)',
        )
          .bind(nowIso(), event, path, source, attr.medium, attr.campaign, detail, session)
          .run();
        return json({ ok: true }, 200, origin);
      }

      if (p === '/api/stats' && req.method === 'GET') {
        return json({ ok: true, ...(await computeStats(env)) }, 200, origin);
      }

      if (p === '/api/message' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        const text = clamp((body.body || '').trim(), 4000);
        if (text.length < 2) return json({ ok: false, error: 'body too short' }, 400, origin);
        const ip = req.headers.get('CF-Connecting-IP') || '0.0.0.0';
        const ipHash = (await sha256hex(ip)).slice(0, 16);
        const hourAgo = new Date(Date.now() - 3600e3).toISOString().replace('T', ' ').slice(0, 19);
        const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE ip_hash = ? AND ts >= ?').bind(ipHash, hourAgo).first();
        if (recent.n >= 5) return json({ ok: false, error: 'rate limited, try later' }, 429, origin);
        const attr = extractAttribution(body);
        const source = attr.source || 'direct';
        const ts = nowIso();
        const name = clamp(body.name || '', 100);
        const email = clamp(body.email || '', 200);
        const path = clamp(body.path || '', 200);
        const r = await env.DB.prepare(
          'INSERT INTO messages (ts, name, email, body, path, ip_hash, source, medium, campaign) VALUES (?,?,?,?,?,?,?,?,?)',
        )
          .bind(ts, name, email, text, path, ipHash, source, attr.medium, attr.campaign)
          .run();
        const id = r.meta.last_row_id;
        const payload = {
          type: 'new_message',
          id,
          ts,
          name,
          email,
          body: text,
          source,
          path,
        };
        let notified = false;
        try {
          const pNotify = sendNotifications(env, payload);
          if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(pNotify.catch(() => false));
          notified = await pNotify;
        } catch {
          notified = false;
        }
        return json({ ok: true, id, notified }, 201, origin);
      }

      if (p === '/api/messages' && req.method === 'GET') {
        const auth = req.headers.get('Authorization') || '';
        if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false, error: 'unauthorized' }, 401, origin);
        const rows = await env.DB.prepare(
          'SELECT id, ts, name, email, body, path, source, medium, campaign FROM messages ORDER BY id DESC LIMIT 100',
        ).all();
        return json({ ok: true, messages: rows.results }, 200, origin);
      }

      const mDel = p.match(/^\/api\/messages\/(\d+)$/);
      if (mDel && req.method === 'DELETE') {
        const auth = req.headers.get('Authorization') || '';
        if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false, error: 'unauthorized' }, 401, origin);
        await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(Number(mDel[1])).run();
        return json({ ok: true }, 200, origin);
      }

      if (p === '/api/feedback' && req.method === 'POST') {
        const body = await req.json().catch(() => ({}));
        if (typeof body.helpful !== 'boolean') return json({ ok: false, error: 'helpful must be boolean' }, 400, origin);
        const helpful = body.helpful;
        const rawKind = clean(body.kind || '', 32);
        const kind = FEEDBACK_KINDS.has(rawKind) ? rawKind : (helpful ? 'other' : 'unclear');
        const text = clamp((body.body || '').trim(), 1000);
        if (!helpful && text.length < 2) return json({ ok: false, error: 'tell us what was missing' }, 400, origin);
        const ip = req.headers.get('CF-Connecting-IP') || '0.0.0.0';
        const ipHash = (await sha256hex(ip)).slice(0, 16);
        const hourAgo = new Date(Date.now() - 3600e3).toISOString().replace('T', ' ').slice(0, 19);
        const recent = await env.DB.prepare('SELECT COUNT(*) AS n FROM feedback WHERE ip_hash = ? AND ts >= ?').bind(ipHash, hourAgo).first();
        if (recent.n >= 20) return json({ ok: false, error: 'rate limited, try later' }, 429, origin);
        const attr = extractAttribution(body);
        const source = attr.source || 'direct';
        const ts = nowIso();
        const email = clamp(body.email || '', 200);
        const path = clamp(body.path || '', 200);
        const r = await env.DB.prepare(
          'INSERT INTO feedback (ts, helpful, kind, body, email, path, ip_hash, source, medium, campaign) VALUES (?,?,?,?,?,?,?,?,?,?)',
        )
          .bind(ts, helpful ? 1 : 0, kind, text, email, path, ipHash, source, attr.medium, attr.campaign)
          .run();
        const id = r.meta.last_row_id;
        const payload = {
          type: 'new_feedback',
          id,
          ts,
          helpful,
          kind,
          body: text,
          email,
          path,
          source,
        };
        let notified = false;
        try {
          const pNotify = sendNotifications(env, payload);
          if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(pNotify.catch(() => false));
          notified = await pNotify;
        } catch {
          notified = false;
        }
        return json({ ok: true, id, notified }, 201, origin);
      }

      if (p === '/api/feedback' && req.method === 'GET') {
        const auth = req.headers.get('Authorization') || '';
        if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false, error: 'unauthorized' }, 401, origin);
        const rows = await env.DB.prepare(
          'SELECT id, ts, helpful, kind, body, email, path, source, medium, campaign FROM feedback ORDER BY id DESC LIMIT 200',
        ).all();
        return json({ ok: true, feedback: rows.results }, 200, origin);
      }

      const fDel = p.match(/^\/api\/feedback\/(\d+)$/);
      if (fDel && req.method === 'DELETE') {
        const auth = req.headers.get('Authorization') || '';
        if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) return json({ ok: false, error: 'unauthorized' }, 401, origin);
        await env.DB.prepare('DELETE FROM feedback WHERE id = ?').bind(Number(fDel[1])).run();
        return json({ ok: true }, 200, origin);
      }

      if (p === '/api/pulse' && req.method === 'GET') {
        const auth = req.headers.get('Authorization') || '';
        if (!env.ADMIN_TOKEN || auth !== `Bearer ${env.ADMIN_TOKEN}`) {
          return json({ ok: false, error: 'unauthorized' }, 401, origin);
        }
        const lim = Math.max(1, Math.min(180, Number(url.searchParams.get('limit')) || 30));
        const rows = await env.DB.prepare('SELECT day, ts, payload FROM pulse ORDER BY day DESC LIMIT ?').bind(lim).all();
        const pulses = (rows.results || []).map((r) => {
          let stats = null;
          try {
            stats = JSON.parse(r.payload);
          } catch {
            stats = null;
          }
          return { day: r.day, ts: r.ts, stats };
        });
        return json({ ok: true, pulses }, 200, origin);
      }

      if (p === '/data' && req.method === 'GET') {
        const rows = await env.DB.prepare('SELECT key, content_type, sha256, updated_at FROM site_data ORDER BY key').all();
        return json({ ok: true, objects: rows.results || [] }, 200, origin);
      }

      if (p.startsWith('/data/') && req.method === 'GET') {
        const key = decodeURIComponent(p.slice('/data/'.length));
        if (!/^(evidence\.json|experiments\/[A-Za-z0-9._-]+\.json)$/.test(key)) {
          return json({ ok: false, error: 'not found' }, 404, origin);
        }
        const row = await env.DB.prepare('SELECT content_type, body, sha256, updated_at FROM site_data WHERE key = ?').bind(key).first();
        if (!row) return json({ ok: false, error: 'not found' }, 404, origin);
        const etag = `"${row.sha256}"`;
        if (req.headers.get('If-None-Match') === etag) {
          return new Response(null, { status: 304, headers: { ETag: etag, ...cors(origin) } });
        }
        return new Response(row.body, {
          status: 200,
          headers: {
            'Content-Type': row.content_type || 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=300',
            ETag: etag,
            'X-Content-Type-Options': 'nosniff',
            ...cors(origin),
          },
        });
      }

      return json({ ok: false, error: 'not found' }, 404, origin);
    } catch (e) {
      return json({ ok: false, error: String(e && e.message ? e.message : e) }, 500, origin);
    }
  },

  async scheduled(event, env) {
    await runPulse(env, new Date());
  },
};
