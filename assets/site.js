(() => {
  // 数据服务 = Cloudflare Worker + D1（自有域 api.neox.loc.cc，大陆可达）。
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
  const call = async (path, init, timeoutMs = 9000) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    try {
      const r = await fetch(API + path, { ...init, signal: ctl.signal });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(timer); }
  };

  // 归因：UTM 优先，其次首触 referrer，只有 direct 时不覆盖已有归因。
  const attribution = (() => {
    let stored = {};
    try { stored = JSON.parse(localStorage.getItem(ATTR_KEY) || '{}'); } catch (e) {}
    const q = new URLSearchParams(location.search);
    const utm = {};
    ['source', 'medium', 'campaign', 'content', 'term'].forEach(k => {
      const v = q.get('utm_' + k);
      if (v) utm[k] = v.slice(0, 120);
    });
    const hasUtm = Object.keys(utm).length > 0;
    if (hasUtm || !stored.ts) {
      stored = { ...utm, referrer: document.referrer || '', landing: location.pathname, ts: Date.now() };
      try { localStorage.setItem(ATTR_KEY, JSON.stringify(stored)); } catch (e) {}
    }
    return stored;
  })();

  const track = (event, detail) => {
    try {
      fetch(API + '/api/event', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          event, detail: String(detail || '').slice(0, 160),
          path: location.pathname,
          referrer: document.referrer || attribution.referrer || '',
          utm: { source: attribution.source, medium: attribution.medium, campaign: attribution.campaign, content: attribution.content, term: attribution.term }
        })
      }).catch(() => {});
    } catch (e) {}
  };

  call('/api/visit', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      path: location.pathname,
      referrer: document.referrer || attribution.referrer || '',
      utm: { source: attribution.source, medium: attribution.medium, campaign: attribution.campaign, content: attribution.content, term: attribution.term }
    })
  }, 6000).then(d => {
    if (!d || !d.ok) return;
    document.getElementById('ls-today').textContent = d.visits_today;
    document.getElementById('ls-total').textContent = d.visits_total;
    document.getElementById('live-stats').hidden = false;
  }).catch(() => {});

  // 价格卡片：选方案 -> 带入表单并聚焦。
  const form = document.getElementById('msg-form');
  const chosen = document.getElementById('chosen-plan');
  const planNames = TXT.plans;
  document.querySelectorAll('[data-plan]').forEach(btn => {
    btn.addEventListener('click', () => {
      const plan = btn.getAttribute('data-plan');
      if (form && form.elements.plan) form.elements.plan.value = plan;
      if (chosen) {
        chosen.hidden = false;
        chosen.textContent = TXT.chosen + (planNames[plan] || plan) + TXT.chosenSuffix;
      }
      if (form) {
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const email = form.elements.email;
        if (email) setTimeout(() => email.focus({ preventScroll: true }), 250);
      }
    });
  });

  // 通用 CTA 与站外链接事件。
  document.querySelectorAll('[data-track]').forEach(el => {
    el.addEventListener('click', () => track(el.getAttribute('data-track'), el.getAttribute('data-detail') || el.textContent.trim()));
  });
  document.querySelectorAll('a[href^="http"]').forEach(a => {
    if (new URL(a.href).hostname !== location.hostname) {
      a.addEventListener('click', () => track('outbound_click', a.href));
    }
  });

  // 命令块：点击复制（不弹窗、不改布局）。
  document.querySelectorAll('pre.cmd').forEach(pre => {
    pre.title = TXT.title;
    pre.addEventListener('click', async () => {
      const clone = pre.cloneNode(true);
      clone.querySelectorAll('b').forEach(b => b.remove());
      const text = clone.textContent.trim();
      try {
        await navigator.clipboard.writeText(text);
        const old = pre.getAttribute('data-orig') || pre.innerHTML;
        pre.setAttribute('data-orig', old);
        pre.classList.add('copied');
        pre.textContent = TXT.copied + text;
        setTimeout(() => { pre.innerHTML = old; pre.classList.remove('copied'); }, 1400);
        track('copy_command', text);
      } catch (e) {}
    });
  });

  // 价格区曝光（每个会话最多一次，刷新页面也靠 sessionStorage 去重）。
  const pricing = document.getElementById('pricing');
  if (pricing && 'IntersectionObserver' in window && !sessionStorage.getItem('neox_pricing_seen')) {
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        sessionStorage.setItem('neox_pricing_seen', '1');
        track('pricing_view', '');
        io.disconnect();
      }
    }, { threshold: 0.25 });
    io.observe(pricing);
  }

  // 表单：必填校验由浏览器完成；提交附带归因与所选方案。
  if (form) form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const st = document.getElementById('msg-status');
    const btn = form.querySelector('button[type=submit]');
    const fd = new FormData(form);
    const email = (fd.get('email') || '').trim();
    const body = (fd.get('body') || '').trim();
    if (!email || !body) { st.textContent = TXT.missing; return; }
    st.textContent = TXT.sending;
    if (btn) btn.disabled = true;
    try {
      const d = await call('/api/message', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          name: (fd.get('name') || '').trim(),
          email, body,
          plan: fd.get('plan') || '',
          path: location.pathname,
          referrer: document.referrer || attribution.referrer || '',
          utm: { source: attribution.source, medium: attribution.medium, campaign: attribution.campaign, content: attribution.content, term: attribution.term }
        })
      }, 12000);
      st.textContent = d.ok ? TXT.sent : (TXT.failed + (d.error || TXT.retry));
      if (d.ok) {
        track('lead_submit', fd.get('plan') || 'none');
        form.reset();
        if (form.elements.plan) form.elements.plan.value = '';
        if (chosen) { chosen.hidden = true; chosen.textContent = ''; }
      }
    } catch (e) {
      st.textContent = TXT.emailErr + (e && e.message ? e.message : TXT.retry) + TXT.emailTail + 'ruoxigod@icloud.com';
    } finally { if (btn) btn.disabled = false; }
  });

  // 页面反馈：一键 helpful；negative 再展开文字框，不强制留邮箱。
  const fbRoot = document.querySelector('[data-fb-root]');
  if (fbRoot) {
    const actions = fbRoot.querySelector('.fb-actions');
    const fbForm = document.getElementById('fb-form');
    const fbStatus = document.getElementById('fb-status');
    const fbBody = document.getElementById('fb-body');
    const postFb = (payload) => call('/api/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        ...payload,
        path: location.pathname,
        referrer: document.referrer || attribution.referrer || '',
        utm: { source: attribution.source, medium: attribution.medium, campaign: attribution.campaign, content: attribution.content, term: attribution.term }
      })
    }, 10000);
    fbRoot.querySelectorAll('[data-fb]').forEach(btn => btn.addEventListener('click', async () => {
      if (fbRoot.dataset.sent) return;
      const helpful = btn.getAttribute('data-fb') === 'yes';
      if (!helpful) {
        actions.hidden = true;
        fbForm.hidden = false;
        fbStatus.textContent = '';
        if (fbBody) fbBody.focus({ preventScroll: true });
        return;
      }
      actions.hidden = true;
      fbStatus.textContent = TXT.fbSending;
      try {
        const d = await postFb({ helpful: true, kind: 'other', body: '' });
        if (d && d.ok) {
          fbRoot.dataset.sent = '1';
          fbStatus.textContent = TXT.fbThanks;
        } else {
          actions.hidden = false;
          fbStatus.textContent = TXT.fbErr + ((d && d.error) || TXT.retry);
        }
      } catch (e) {
        actions.hidden = false;
        fbStatus.textContent = TXT.fbErr + ((e && e.message) || TXT.retry);
      }
    }));
    if (fbForm) fbForm.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(fbForm);
      const text = (fd.get('body') || '').trim();
      if (text.length < 2) { fbStatus.textContent = TXT.fbShort; return; }
      const submitBtn = fbForm.querySelector('button[type=submit]');
      if (submitBtn) submitBtn.disabled = true;
      fbStatus.textContent = TXT.fbSending;
      try {
        const d = await postFb({ helpful: false, kind: 'unclear', body: text, email: (fd.get('email') || '').trim() });
        if (d && d.ok) {
          fbRoot.dataset.sent = '1';
          fbForm.hidden = true;
          fbForm.reset();
          fbStatus.textContent = TXT.fbSent;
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
