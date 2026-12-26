(() => {
  const API = (window.NEOX_API_BASE || 'https://api.neox.loc.cc').replace(/\/$/, '');
  const EN = (document.documentElement.lang || '').toLowerCase().startsWith('en');
  const TXT = EN ? {
    sent: 'Sent. We reply within 1 business day.',
    sending: 'Sending…',
    missing: 'Please fill in your email and scenario.',
    failed: 'Failed: ',
    retry: 'try again later',
    copied: 'Copied: ',
    title: 'Click to copy',
    chosen: 'Selected: ',
    chosenSuffix: ' (attached automatically)',
    emailErr: 'Network error: ',
    emailTail: '; or email ',
    plans: { checkup: 'GateProof Audit · ¥8,000', landing: 'GateProof Landing · ¥68,000', private: 'Private Deployment · ¥148,000' },
    fbSending: 'Sending…',
    fbThanks: 'Thank you — recorded.',
    fbShort: 'Tell us what was missing (at least 2 characters).',
    fbSent: 'Received. Thank you — we read every note.',
    fbErr: 'Failed: '
  } : {
    sent: '已收到，1 个工作日内回复。',
    sending: '发送中…',
    missing: '请填写邮箱和场景。',
    failed: '失败：',
    retry: '请稍后重试',
    copied: '已复制：',
    title: '点击复制命令',
    chosen: '已选方案：',
    chosenSuffix: '（提交时自动附上）',
    emailErr: '网络错误：',
    emailTail: '；也可以直接写信到 ',
    plans: { checkup: '门证付费体检 · ¥8,000', landing: '门证落地 · ¥68,000', private: '门证私有部署 · ¥148,000' },
    fbSending: '发送中…',
    fbThanks: '谢谢，已记下。',
    fbShort: '说说哪里没讲清（至少 2 个字）。',
    fbSent: '已收到，谢谢——每条都会看。',
    fbErr: '失败：'
  };

  const ATTR_KEY = 'neox_attr_v1';
  const EMAIL = 'ruoxigod@icloud.com';
  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const get = id => document.getElementById(id);

  const call = async (path, init, timeoutMs = 9000) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(API + path, { ...init, signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  };

  const attribution = (() => {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(ATTR_KEY) || '{}'); } catch (e) {}
    const q = new URLSearchParams(location.search);
    const utm = {};
    for (const k of ['source', 'medium', 'campaign', 'content', 'term']) {
      const v = q.get('utm_' + k);
      if (v) utm[k] = v.slice(0, 120);
    }
    if (Object.keys(utm).length || !stored.ts) {
      stored = { ...utm, referrer: document.referrer || '', landing: location.pathname, ts: Date.now() };
      try { localStorage.setItem(ATTR_KEY, JSON.stringify(stored)); } catch (e) {}
    }
    return stored;
  })();

  const context = () => ({
    path: location.pathname,
    referrer: document.referrer || attribution.referrer || '',
    utm: {
      source: attribution.source, medium: attribution.medium, campaign: attribution.campaign,
      content: attribution.content, term: attribution.term
    }
  });

  const track = (event, detail) => {
    try {
      fetch(API + '/api/event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({ event, detail: String(detail || '').slice(0, 160), ...context() })
      }).catch(() => {});
    } catch (e) {}
  };

  call('/api/visit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(context())
  }, 6000).then(d => {
    if (!d || !d.ok) return;
    const today = get('ls-today'), total = get('ls-total'), stats = get('live-stats');
    if (!today || !total || !stats) return;
    today.textContent = d.visits_today;
    total.textContent = d.visits_total;
    stats.hidden = false;
  }).catch(() => {});

  const form = get('msg-form');
  const chosen = get('chosen-plan');
  const planButtons = [...document.querySelectorAll('[data-plan]')];
  const clearPlan = () => planButtons.forEach(b => { b.classList.remove('selected'); b.setAttribute('aria-pressed', 'false'); });
  planButtons.forEach(btn => {
    btn.setAttribute('aria-pressed', 'false');
    btn.addEventListener('click', () => {
      const plan = btn.getAttribute('data-plan');
      if (form && form.elements.plan) form.elements.plan.value = plan;
      if (chosen) {
        chosen.hidden = false;
        chosen.textContent = TXT.chosen + (TXT.plans[plan] || plan) + TXT.chosenSuffix;
      }
      clearPlan();
      btn.classList.add('selected');
      btn.setAttribute('aria-pressed', 'true');
      if (form) {
        form.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' });
        const email = form.elements.email;
        if (email) setTimeout(() => email.focus({ preventScroll: true }), reduceMotion ? 0 : 280);
      }
    });
  });

  document.querySelectorAll('[data-track]').forEach(el => {
    el.addEventListener('click', () => track(el.getAttribute('data-track'), el.getAttribute('data-detail') || el.textContent.trim()));
  });
  document.querySelectorAll('a[href^="http"]').forEach(a => {
    if (new URL(a.href).hostname !== location.hostname) {
      a.addEventListener('click', () => track('outbound_click', a.href));
    }
  });

  document.querySelectorAll('pre.cmd').forEach(pre => {
    const original = pre.innerHTML;
    let busy = false;
    const copy = async () => {
      if (busy) return;
      const clone = pre.cloneNode(true);
      clone.querySelectorAll('b').forEach(b => b.remove());
      const text = clone.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
        busy = true;
        pre.classList.add('copied');
        pre.textContent = TXT.copied + text;
        setTimeout(() => { pre.innerHTML = original; pre.classList.remove('copied'); busy = false; }, 1400);
        track('copy_command', text);
      } catch (e) {}
    };
    pre.title = TXT.title;
    pre.setAttribute('role', 'button');
    pre.tabIndex = 0;
    pre.addEventListener('click', copy);
    pre.addEventListener('keydown', ev => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); copy(); }
    });
  });

  const pricing = get('pricing');
  let pricingSeen = false;
  try { pricingSeen = !!sessionStorage.getItem('neox_pricing_seen'); } catch (e) {}
  if (pricing && 'IntersectionObserver' in window && !pricingSeen) {
    const io = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      try { sessionStorage.setItem('neox_pricing_seen', '1'); } catch (e) {}
      track('pricing_view', '');
      io.disconnect();
    }, { threshold: 0.25 });
    io.observe(pricing);
  }

  if (form) form.addEventListener('submit', async ev => {
    ev.preventDefault();
    const st = get('msg-status');
    const btn = form.querySelector('button[type=submit]');
    const fd = new FormData(form);
    const email = (fd.get('email') || '').trim();
    const body = (fd.get('body') || '').trim();
    if (!email || !body) { st.textContent = TXT.missing; st.classList.remove('ok'); return; }
    st.textContent = TXT.sending;
    st.classList.remove('ok');
    if (btn) btn.disabled = true;
    try {
      const d = await call('/api/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: (fd.get('name') || '').trim(),
          email, body,
          plan: fd.get('plan') || '',
          ...context()
        })
      }, 12000);
      const ok = !!(d && d.ok);
      st.textContent = ok ? TXT.sent : TXT.failed + ((d && d.error) || TXT.retry);
      st.classList.toggle('ok', ok);
      if (ok) {
        track('lead_submit', fd.get('plan') || 'none');
        form.reset();
        if (form.elements.plan) form.elements.plan.value = '';
        if (chosen) { chosen.hidden = true; chosen.textContent = ''; }
        clearPlan();
      }
    } catch (e) {
      st.textContent = TXT.emailErr + ((e && e.message) || TXT.retry) + TXT.emailTail + EMAIL;
      st.classList.remove('ok');
    } finally { if (btn) btn.disabled = false; }
  });

  const fbRoot = document.querySelector('[data-fb-root]');
  if (fbRoot) {
    const actions = fbRoot.querySelector('.fb-actions');
    const fbForm = get('fb-form');
    const fbStatus = get('fb-status');
    const fbBody = get('fb-body');
    const postFb = payload => call('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...payload, ...context() })
    }, 10000);
    fbRoot.querySelectorAll('[data-fb]').forEach(btn => btn.addEventListener('click', async () => {
      if (fbRoot.dataset.sent) return;
      const helpful = btn.getAttribute('data-fb') === 'yes';
      if (!helpful) {
        if (actions) actions.hidden = true;
        if (fbForm) fbForm.hidden = false;
        fbStatus.textContent = '';
        fbStatus.classList.remove('ok');
        if (fbBody) fbBody.focus({ preventScroll: true });
        return;
      }
      if (actions) actions.hidden = true;
      fbStatus.textContent = TXT.fbSending;
      fbStatus.classList.remove('ok');
      try {
        const d = await postFb({ helpful: true, kind: 'other', body: '' });
        if (d && d.ok) {
          fbRoot.dataset.sent = '1';
          fbStatus.textContent = TXT.fbThanks;
          fbStatus.classList.add('ok');
        } else {
          if (actions) actions.hidden = false;
          fbStatus.textContent = TXT.fbErr + ((d && d.error) || TXT.retry);
        }
      } catch (e) {
        if (actions) actions.hidden = false;
        fbStatus.textContent = TXT.fbErr + ((e && e.message) || TXT.retry);
      }
    }));
    if (fbForm) fbForm.addEventListener('submit', async ev => {
      ev.preventDefault();
      const fd = new FormData(fbForm);
      const text = (fd.get('body') || '').trim();
      if (text.length < 2) { fbStatus.textContent = TXT.fbShort; return; }
      const submitBtn = fbForm.querySelector('button[type=submit]');
      if (submitBtn) submitBtn.disabled = true;
      fbStatus.textContent = TXT.fbSending;
      fbStatus.classList.remove('ok');
      try {
        const d = await postFb({ helpful: false, kind: 'unclear', body: text, email: (fd.get('email') || '').trim() });
        if (d && d.ok) {
          fbRoot.dataset.sent = '1';
          fbForm.hidden = true;
          fbForm.reset();
          fbStatus.textContent = TXT.fbSent;
          fbStatus.classList.add('ok');
        } else {
          fbStatus.textContent = TXT.fbErr + ((d && d.error) || TXT.retry);
          if (submitBtn) submitBtn.disabled = false;
        }
      } catch (e) {
        fbStatus.textContent = TXT.fbErr + ((e && e.message) || TXT.retry);
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  }
})();
