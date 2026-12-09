/* ProperSearch – content script (injected on demand by background.js). */
(function () {
  'use strict';
  if (window.__PROPERSEARCH__) return;
  window.__PROPERSEARCH__ = true;

  const api = globalThis.browser || globalThis.chrome;
  const M = globalThis.PSMatcher;
  const HOST = location.hostname.replace(/^www\./, '');

  // ───────────────────────── Built-in site configs ─────────────────────────
  // item:      selector of each result card
  // title:     selector (inside item) of the text to match; falls back to the whole card
  // next:      selector of the "next page" link
  // pageParam: URL query param to increment when no next link exists
  // mode:      fetch (static HTML) | iframe (JS-rendered) | tab (background tab) | auto (fetch → iframe → tab)
  // query:     selector of the site's search box (to prefill keywords)
  const BUILTIN = [
    {
      name: 'Mercado Livre',
      test: /(^|\.)mercado(livre|libre)\./,
      cfg: {
        item: 'li.ui-search-layout__item, ol.ui-search-layout > li, .ui-search-results > .ui-search-layout > div',
        title: '.poly-component__title, .poly-component__title-wrapper, .ui-search-item__title, h2, h3',
        next: 'li.andes-pagination__button--next a, a.andes-pagination__link[title="Seguinte"], a.andes-pagination__link[title="Siguiente"], a[rel="next"]',
        pageParam: '',
        mode: 'auto',
        query: 'input.nav-search-input, input[name="as_word"]',
      },
    },
    {
      name: 'Amazon',
      test: /(^|\.)amazon\./,
      cfg: {
        item: 'div.s-result-item[data-component-type="s-search-result"]',
        title: 'h2',
        next: 'a.s-pagination-next',
        pageParam: 'page',
        mode: 'fetch',
        query: '#twotabsearchtextbox, input[name="field-keywords"]',
      },
    },
    {
      name: 'AliExpress',
      test: /(^|\.)aliexpress\./,
      cfg: {
        item: '#card-list > div, .search-item-card-wrapper-gallery, .search-item-card-wrapper-list',
        title: 'h3, [title]',
        next: '',
        pageParam: 'page',
        mode: 'iframe',
        query: '#search-words, input[name="SearchText"], input.search--keyword--15P08Ji',
      },
    },
  ];

  const EMPTY_CFG = { item: '', title: '', next: '', pageParam: '', mode: 'auto', query: '' };
  const DEFAULT_SETTINGS = { autoFill: true, dim: false, maxPages: 8 };

  // ───────────────────────── State ─────────────────────────
  const S = {
    cfg: { ...EMPTY_CFG },
    source: 'nenhuma',
    builtinName: '',
    settings: { ...DEFAULT_SETTINGS },
    query: '',
    match: M.compile(''),
    active: false,
    visited: new Set([location.href]),
    nextUrl: undefined, // undefined = not computed yet, null = none
    lastUrl: location.href,
    pagesLoaded: 0,
    loading: false,
    filling: false,
    exhausted: false,
    endReason: '', // nolink | last | empty
    method: (() => { try { return sessionStorage.getItem('ps:method') || ''; } catch (e) { return ''; } })(), // what worked on this site
    pageUrl: location.href,
    baseline: 0,
    seen: new Set(),
    extra: null,
    sentinel: null,
    error: '',
    panelOpen: false,
  };

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const qsa = (sel, root = document) => {
    if (!sel) return [];
    try { return [...root.querySelectorAll(sel)]; } catch (e) { return []; }
  };
  const qs = (sel, root = document) => {
    if (!sel) return null;
    try { return root.querySelector(sel); } catch (e) { return null; }
  };
  const isOurs = (el) => !!(el && el.closest && el.closest('[data-ps-ui]'));

  // ───────────────────────── Config / storage ─────────────────────────
  async function loadConfig() {
    const b = BUILTIN.find((x) => x.test.test(location.hostname));
    let cfg = { ...EMPTY_CFG };
    if (b) { cfg = { ...cfg, ...b.cfg }; S.source = 'embutida'; S.builtinName = b.name; }
    try {
      const data = await api.storage.local.get(['sites', 'settings']);
      const learned = (data.sites || {})[HOST];
      if (learned) {
        for (const k of Object.keys(EMPTY_CFG)) if (learned[k]) cfg[k] = learned[k];
        S.source = b ? 'embutida + aprendida' : 'aprendida';
      }
      S.settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
    } catch (e) { /* storage unavailable */ }
    S.cfg = cfg;
  }

  async function saveLearned(partial) {
    const data = await api.storage.local.get('sites');
    const sites = data.sites || {};
    sites[HOST] = { ...(sites[HOST] || {}), ...partial };
    await api.storage.local.set({ sites });
    await loadConfig();
  }

  async function forgetSite() {
    const data = await api.storage.local.get('sites');
    const sites = data.sites || {};
    delete sites[HOST];
    await api.storage.local.set({ sites });
    await loadConfig();
  }

  async function saveSettings() {
    try { await api.storage.local.set({ settings: S.settings }); } catch (e) {}
  }

  // ───────────────────────── Page styles ─────────────────────────
  function ensurePageStyle() {
    if (document.getElementById('ps-page-style')) return;
    const st = document.createElement('style');
    st.id = 'ps-page-style';
    st.textContent = `
      html[data-ps-active]:not([data-ps-dim]) [data-ps="hide"] { display: none !important; }
      html[data-ps-active][data-ps-dim] [data-ps="hide"] { opacity: .18 !important; filter: grayscale(1) !important; }
      html[data-ps-active] [data-ps-page] img { opacity: 1 !important; }
      [data-ps-extra] { margin-top: 0 !important; }
      .ps-sentinel { width: 100%; height: 1px; }
    `;
    (document.head || document.documentElement).appendChild(st);
  }

  // ───────────────────────── Items ─────────────────────────
  function getItems(root = document, sel = S.cfg.item) {
    const all = qsa(sel, root).filter((el) => !isOurs(el));
    const set = new Set(all);
    // keep outermost matches only
    return all.filter((el) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
      return true;
    });
  }

  function itemText(el) {
    if (S.cfg.title) {
      const parts = [];
      for (const t of qsa(S.cfg.title, el)) {
        const s = (t.textContent || '') + ' ' + (t.getAttribute('title') || '') + ' ' + (t.getAttribute('aria-label') || '');
        if (s.trim()) parts.push(s);
        if (parts.length >= 2) break;
      }
      if (parts.length) return parts.join(' ');
    }
    const alts = qsa('img[alt]', el).map((i) => i.alt).join(' ');
    return (el.textContent || '') + ' ' + alts;
  }

  function isPending(el) {
    // Placeholder skeletons (e.g. AliExpress lazily fills cards on scroll)
    return (el.textContent || '').trim().length < 3 && !el.querySelector('img[alt]:not([alt=""])');
  }

  function itemKey(el) {
    const asin = el.getAttribute('data-asin') || el.getAttribute('data-id') || el.getAttribute('data-product-id');
    if (asin) return 'id:' + asin;
    const a = el.matches('a[href]') ? el : el.querySelector('a[href]');
    if (a) {
      try {
        const u = new URL(a.getAttribute('href'), location.href);
        // Amazon sponsored links wrap the real URL
        const inner = u.searchParams.get('url');
        if (inner) { try { return 'u:' + new URL(inner, location.href).pathname; } catch (e) {} }
        return 'u:' + u.hostname + u.pathname;
      } catch (e) {}
    }
    return 't:' + M.normalize(itemText(el)).slice(0, 120);
  }

  function evaluate(el) {
    if (isPending(el)) { el.setAttribute('data-ps', 'pending'); return 'pending'; }
    if (!S.active) { el.removeAttribute('data-ps'); return 'show'; }
    const ok = S.match(itemText(el));
    el.setAttribute('data-ps', ok ? 'show' : 'hide');
    return ok ? 'show' : 'hide';
  }

  function counts() {
    const c = { total: 0, show: 0, hide: 0, pending: 0 };
    for (const el of getItems()) {
      const r = el.getAttribute('data-ps') || 'show';
      c.total++;
      c[r] = (c[r] || 0) + 1;
    }
    return c;
  }

  function evaluateAll() {
    if (!S.cfg.item) return;
    for (const el of getItems()) {
      evaluate(el);
      S.seen.add(itemKey(el));
    }
  }

  function apply() {
    ensurePageStyle();
    S.match = M.compile(S.query);
    S.active = !S.match.empty && !!S.cfg.item;
    const html = document.documentElement;
    html.toggleAttribute('data-ps-active', S.active);
    html.toggleAttribute('data-ps-dim', !!S.settings.dim);
    if (!S.baseline) S.baseline = getItems().filter((el) => !el.closest('[data-ps-extra]')).length;
    evaluateAll();
    ensureObservers();
    updateStatus();
    try { sessionStorage.setItem('ps:kw:' + detectSearchQuery(), S.query); } catch (e) {}
    saveState();
  }

  // ───────────────────────── Persist across page changes ─────────────────────────
  // sessionStorage is per tab + origin, so it survives manual page changes on the same site;
  // background.js re-injects this script after each navigation while the filter/panel is on.
  function saveState() {
    try {
      sessionStorage.setItem('ps:state', JSON.stringify({ query: S.query, active: S.active, panelOpen: S.panelOpen, search: detectSearchQuery() }));
    } catch (e) {}
    try { api.runtime.sendMessage({ type: 'ps-state', host: HOST, active: S.active, panelOpen: S.panelOpen }); } catch (e) {}
  }

  async function restore() {
    await ready;
    let st = null;
    try { st = JSON.parse(sessionStorage.getItem('ps:state') || 'null'); } catch (e) {}
    if (!st || (!st.active && !st.panelOpen)) return;
    if (S.restoredUrl === location.href) return;
    S.restoredUrl = location.href;
    // Only on result pages: wait a bit for JS-rendered lists
    for (let i = 0; i < 20 && !getItems().length; i++) await sleep(250);
    if (!getItems().length) return;
    if (st.active && st.query && !S.active && (!st.search || st.search === detectSearchQuery())) {
      S.query = st.query;
      apply();
      autoFill();
    }
    if (st.panelOpen && !S.panelOpen) openPanel(false);
  }

  // Sites that change page without reloading (pushState): start the paging over
  function checkUrlChange() {
    const noHash = (u) => u.split('#')[0];
    if (noHash(location.href) === noHash(S.pageUrl)) return;
    S.pageUrl = location.href;
    if (S.extra) { S.extra.remove(); S.extra = null; }
    S.visited = new Set([location.href]);
    S.seen = new Set();
    S.pagesLoaded = 0;
    S.error = '';
    resetPaging();
    if (S.active) { apply(); if (S.committed) autoFill(); }
  }

  // ───────────────────────── Next page discovery ─────────────────────────
  const NEXT_TEXT = /^(pr[oó]xim[ao]|seguinte|siguiente|next|suivant|weiter)\b|^[›»>→]$/i;

  function findNextUrl(doc, baseUrl) {
    const noHash = (u) => u.split('#')[0];
    // Empty/"#"/javascript: hrefs (Mercado Livre's "Seguinte" is <a href="">, driven by JS) and links
    // back to the same page are not real next links.
    const resolve = (h) => {
      if (!h || !h.trim() || /^\s*(#|javascript:)/i.test(h)) return null;
      try {
        const u = new URL(h, baseUrl).href;
        return noHash(u) === noHash(baseUrl) ? null : u;
      } catch (e) { return null; }
    };
    const fromEl = (el) => {
      if (!el || el.getAttribute('aria-disabled') === 'true' || el.classList.contains('disabled')) return null;
      const a = el.closest('a[href]') || el.querySelector('a[href]');
      return a ? resolve(a.getAttribute('href')) : null;
    };
    S.nextGuess = false;
    const viaLink = (u) => { S.sawNextLink = true; return u; };
    const guess = (u) => { S.nextGuess = true; return u; };
    for (const el of qsa(S.cfg.next, doc)) { const u = fromEl(el); if (u) return viaLink(u); }
    const rel = qs('link[rel="next"][href], a[rel~="next"][href]', doc);
    if (rel) { const u = resolve(rel.getAttribute('href')); if (u) return viaLink(u); }
    for (const a of qsa('a[href]', doc)) {
      if (isOurs(a)) continue;
      const label = (a.getAttribute('aria-label') || a.getAttribute('title') || a.textContent || '').trim();
      if (label.length > 30 || !NEXT_TEXT.test(label)) continue;
      const ctx = (a.className + ' ' + (a.parentElement ? a.parentElement.className : '') + ' ' + (a.closest('nav,[role=navigation],[class*="pagina"],[class*="pager"]') ? 'pag' : '')).toLowerCase();
      if (/pag|next|nav/.test(ctx) || /^[›»>→]$/.test(label) || label.length < 12) {
        const u = resolve(a.getAttribute('href'));
        if (u && u !== baseUrl) return viaLink(u);
      }
    }
    // Explicit pageParam always applies; the implicit "page" guess only if the site never offered a next link
    // (otherwise a missing link means we reached the last page).
    const param = S.cfg.pageParam || (!S.sawNextLink && new URL(baseUrl).searchParams.has('page') ? 'page' : '');
    if (param) {
      const u = new URL(baseUrl);
      const cur = parseInt(u.searchParams.get(param), 10) || 1;
      u.searchParams.set(param, String(cur + 1));
      return S.cfg.pageParam ? u.href : guess(u.href);
    }
    if (!S.sawNextLink) { const u = mlNextUrl(baseUrl); if (u) return guess(u); }
    return null;
  }

  // Mercado Livre paginates by offset in the path: /termo_Desde_49_NoIndex_True
  function mlNextUrl(baseUrl) {
    if (!/(^|\.)mercado(livre|libre)\./.test(location.hostname)) return null;
    const u = new URL(baseUrl);
    u.hash = '';
    const segs = u.pathname.split('/');
    let last = segs.pop() || segs.pop() || '';
    if (!last || last.startsWith('_') && !/_Desde_/.test(last)) return null;
    const step = S.pageSize || S.baseline || 48;
    S.pageSize = step;
    const m = last.match(/_Desde_(\d+)/);
    if (m) last = last.replace(m[0], '_Desde_' + (parseInt(m[1], 10) + step));
    else if (/_NoIndex_True/.test(last)) last = last.replace('_NoIndex_True', '_Desde_' + (step + 1) + '_NoIndex_True');
    else last += '_Desde_' + (step + 1) + '_NoIndex_True';
    segs.push(last);
    u.pathname = segs.join('/');
    return u.href;
  }

  // ───────────────────────── Loading pages ─────────────────────────
  function pageFetch(url) {
    // In Firefox, content.fetch makes the request as the page (cookies, same origin).
    const opts ={ credentials: 'include', headers: { Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } };
    try {
      if (typeof content !== 'undefined' && content && content.fetch) return content.fetch(url, opts);
    } catch (e) { /* fall through */ }
    return fetch(url, opts);
  }

  async function fetchDoc(url) {
    const res = await pageFetch(url);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const html = await res.text();
    return new DOMParser().parseFromString(html, 'text/html');
  }

  async function loadViaTab(url) {
    const r = await api.runtime.sendMessage({ type: 'ps-load-tab', url, item: S.cfg.item });
    if (!r || r.error) throw new Error((r && r.error) || 'falha ao abrir aba');
    return new DOMParser().parseFromString(r.html, 'text/html');
  }

  async function loadViaIframe(url) {
    const f = document.createElement('iframe');
    f.setAttribute('data-ps-ui', '1');
    f.setAttribute('aria-hidden', 'true');
    f.tabIndex = -1;
    f.style.cssText = 'position:fixed;left:0;top:0;width:100vw;height:100vh;opacity:0;pointer-events:none;z-index:-2147483647;border:0;';
    f.src = url;
    document.documentElement.appendChild(f);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => { f.remove(); reject(new Error('tempo esgotado ao carregar página')); }, 30000);
      const onLoad = () => {
        let href = '';
        try { href = f.contentWindow.location.href; } catch (e) { href = 'x'; }
        if (href === 'about:blank') return; // initial blank document
        clearTimeout(t); f.removeEventListener('load', onLoad); resolve();
      };
      f.addEventListener('load', onLoad);
    });
    const w = f.contentWindow;
    const d = f.contentDocument;
    if (!d) { f.remove(); throw new Error('página bloqueou carregamento em iframe'); }
    // Scroll through the page so lazy cards render
    let last = -1, stable = 0;
    const t0 = Date.now();
    while (Date.now() - t0 < 25000) {
      const n = getItems(d).filter((el) => !isPending(el)).length;
      const atBottom = w.scrollY + w.innerHeight >= d.documentElement.scrollHeight - 5;
      if (n === last && atBottom && (n > 0 || Date.now() - t0 > 8000)) { if (++stable >= 4) break; } else stable = 0;
      last = n;
      w.scrollBy(0, Math.max(400, w.innerHeight * 0.9));
      await sleep(350);
    }
    return { doc: d, dispose: () => f.remove() };
  }

  function fixLazy(root) {
    for (const s of root.querySelectorAll('script, noscript, iframe')) s.remove();
    for (const img of root.querySelectorAll('img')) {
      const ds = img.getAttribute('data-src') || img.getAttribute('data-lazy-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy');
      const cur = img.getAttribute('src') || '';
      if (ds && (!cur || cur.startsWith('data:') || /blank|placeholder|pixel|spacer/i.test(cur))) img.setAttribute('src', ds);
      const dss = img.getAttribute('data-srcset');
      if (dss) img.setAttribute('srcset', dss);
      img.removeAttribute('loading');
      img.classList.forEach((c) => { if (/lazy/i.test(c)) img.classList.remove(c); });
    }
    for (const src of root.querySelectorAll('source[data-srcset]')) src.setAttribute('srcset', src.getAttribute('data-srcset'));
  }

  function ensureExtraContainer() {
    if (S.extra && S.extra.isConnected) return S.extra;
    const items = getItems().filter((el) => !el.closest('[data-ps-extra]'));
    const last = items[items.length - 1];
    if (!last || !last.parentElement) return null;
    const parent = last.parentElement;
    const box = parent.cloneNode(false);
    box.setAttribute('data-ps-extra', '1');
    parent.after(box);
    S.extra = box;
    if (S.sentinel) box.after(S.sentinel);
    return box;
  }

  function end(reason) { S.exhausted = true; S.endReason = reason; }

  async function loadNext() {
    if (S.loading || S.exhausted || !S.cfg.item) return 0;
    if (S.nextUrl === undefined || (S.nextUrl === null && !S.pagesLoaded)) S.nextUrl = findNextUrl(document, location.href);
    const url = S.nextUrl;
    if (!url) {
      if (S.pagesLoaded) end('last');
      else S.endReason = 'nolink'; // pagination may still render: try again next time
      updateStatus();
      return 0;
    }
    S.endReason = '';
    if (S.visited.has(url)) { end('last'); updateStatus(); return 0; }
    S.loading = true; S.error = '';
    updateStatus();
    let dispose = null;
    try {
      let doc = null, found = [];
      const errors = [];
      const mode = S.cfg.mode || 'auto';
      const methods = mode === 'auto' ? ['fetch', 'iframe', 'tab'] : [mode];
      // try first whatever already worked on this page
      if (S.method && methods.includes(S.method)) methods.sort((a, b) => (b === S.method) - (a === S.method));
      for (const m of methods) {
        try {
          if (m === 'fetch') doc = await fetchDoc(url);
          else if (m === 'iframe') { const r = await loadViaIframe(url); doc = r.doc; dispose = r.dispose; }
          else doc = await loadViaTab(url);
          found = getItems(doc).filter((el) => !isPending(el));
        } catch (e) {
          errors.push(m + ': ' + (e && e.message || e));
          found = [];
        }
        if (found.length) {
          S.method = m;
          try { sessionStorage.setItem('ps:method', m); } catch (e) {}
          break;
        }
        if (dispose) { dispose(); dispose = null; }
      }
      S.visited.add(url);
      S.lastUrl = url;
      if (!found.length) {
        // The link exists, but the page came back without results (verification/login page, blocked…)
        if (S.nextGuess && S.pagesLoaded) { end('last'); return 0; } // guessed URL past the last page
        end('empty');
        S.error = 'a página seguinte abriu sem anúncios' + (errors.length ? ' (' + errors.join('; ') + ')' : ' – o site pode ter pedido verificação/login');
        return 0;
      }
      S.nextUrl = findNextUrl(doc, url);
      const box = ensureExtraContainer();
      if (!box) throw new Error('não encontrei onde inserir os resultados');
      const pageNo = S.pagesLoaded + 2;
      let added = 0;
      for (const el of found) {
        const key = itemKey(el);
        if (S.seen.has(key)) continue;
        S.seen.add(key);
        const node = document.importNode(el, true);
        fixLazy(node);
        node.setAttribute('data-ps-page', String(pageNo));
        box.appendChild(node);
        evaluate(node);
        added++;
      }
      S.pagesLoaded++;
      if (!added) end('last'); // site is repeating the last page
      return added;
    } catch (e) {
      S.error = String(e && e.message || e);
      return 0;
    } finally {
      if (dispose) dispose();
      S.loading = false;
      updateStatus();
    }
  }

  async function fill(target) {
    if (S.filling || !S.active) return;
    S.filling = true;
    try {
      let pages = 0;
      while (S.active && !S.exhausted && pages < S.settings.maxPages) {
        const c = counts();
        if (c.show + c.pending >= target) break;
        const r = await loadNext();
        pages++;
        if (!r) break;
        await sleep(400);
      }
    } finally {
      S.filling = false;
      updateStatus();
    }
  }

  function initialTarget() { return Math.max(12, S.baseline); }
  // committed = the user confirmed the keywords (Enter / pause); avoids loading pages while typing
  function autoFill() { S.committed = true; if (S.settings.autoFill) fill(initialTarget()); }

  // ───────────────────────── Observers ─────────────────────────
  let mo = null, io = null, moTimer = 0;
  function ensureObservers() {
    if (!mo) {
      mo = new MutationObserver((muts) => {
        if (muts.every((m) => isOurs(m.target))) return;
        clearTimeout(moTimer);
        moTimer = setTimeout(() => { checkUrlChange(); evaluateAll(); updateStatus(); }, 250);
      });
      mo.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    if (!S.sentinel) {
      S.sentinel = document.createElement('div');
      S.sentinel.className = 'ps-sentinel';
      S.sentinel.setAttribute('data-ps-ui', '1');
    }
    if (!S.sentinel.isConnected) {
      const items = getItems();
      const anchor = S.extra && S.extra.isConnected ? S.extra : items.length && items[items.length - 1].parentElement;
      if (anchor) anchor.after(S.sentinel);
    }
    if (!io && S.sentinel.isConnected) {
      io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting) && S.active && S.committed && S.settings.autoFill && !S.filling) {
          fill(counts().show + initialTarget());
        }
      }, { rootMargin: '0px 0px 1200px 0px' });
      io.observe(S.sentinel);
    }
  }

  // ───────────────────────── Search query detection ─────────────────────────
  function detectSearchQuery() {
    const sels = [S.cfg.query, 'input[type="search"]', 'input[name="q"]', 'input[name="k"]', 'input[name="query"]', 'input[name="search"]', 'input[name="SearchText"]', 'input[name="keyword"]', 'input[name="keywords"]'].filter(Boolean);
    for (const sel of sels) {
      for (const i of qsa(sel)) if (!isOurs(i) && i.value && i.value.trim()) return i.value.trim();
    }
    const u = new URL(location.href);
    for (const p of ['q', 'k', 'query', 'search', 'SearchText', 'keyword', 'keywords', 'as_word', 's']) {
      const v = u.searchParams.get(p);
      if (v && v.trim()) return v.trim();
    }
    const ali = location.pathname.match(/\/w\/wholesale-(.+?)\.html/);
    if (ali) return decodeURIComponent(ali[1]).replace(/-/g, ' ');
    if (/mercado(livre|libre)/.test(location.hostname)) {
      const seg = location.pathname.split('/').filter(Boolean)[0] || '';
      if (seg && !seg.startsWith('_')) return decodeURIComponent(seg.split('_')[0]).replace(/-/g, ' ');
    }
    return '';
  }

  // ───────────────────────── Selector generation ─────────────────────────
  const STATE_CLASS = /^(is-|has-)?(active|selected|hover|hovered|focus|focused|open|opened|visible|hidden|loaded|loading|lazy|current|first|last|odd|even)$/i;
  const looksHashed = (c) => /--[A-Za-z0-9_-]{5,}$/.test(c) || /^[a-z]{1,3}[_-][A-Za-z0-9]{4,}$/.test(c) || /^[A-Za-z]{1,2}\d[A-Za-z0-9]{3,}$/.test(c) || /\d{3,}/.test(c) || c.startsWith('ps-');

  function classesOf(el) {
    return [...el.classList].filter((c) => c.length < 60 && !STATE_CLASS.test(c) && !c.startsWith('ps-'));
  }
  function stableClasses(el) {
    const all = classesOf(el);
    const st = all.filter((c) => !looksHashed(c));
    return st.length ? st : all;
  }
  const esc = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/[^\w-]/g, '\\$&'));
  function simpleSel(el, maxClasses = 3) {
    return el.tagName.toLowerCase() + stableClasses(el).slice(0, maxClasses).map((c) => '.' + esc(c)).join('');
  }
  function similar(a, b) {
    if (a.tagName !== b.tagName) return false;
    const ca = new Set(classesOf(a)), cb = new Set(classesOf(b));
    if (!ca.size && !cb.size) return true;
    let inter = 0;
    ca.forEach((c) => { if (cb.has(c)) inter++; });
    return inter / new Set([...ca, ...cb]).size >= 0.5;
  }
  function count(sel) { return qsa(sel).filter((e) => !isOurs(e)).length; }

  function parentSel(p, depth = 0) {
    if (p === document.body) return 'body';
    if (p.id && !looksHashed(p.id) && count('#' + esc(p.id)) === 1) return '#' + esc(p.id);
    const s = simpleSel(p);
    if (count(s) <= 3 || depth >= 2 || !p.parentElement) return s;
    return parentSel(p.parentElement, depth + 1) + ' > ' + s;
  }

  function repeatingAncestors(el) {
    const res = [];
    for (let cur = el; cur && cur !== document.body && cur !== document.documentElement; cur = cur.parentElement) {
      const p = cur.parentElement;
      if (!p) break;
      const sibs = [...p.children].filter((s) => s !== cur && similar(s, cur));
      if (sibs.length >= 2) res.push(cur);
    }
    return res;
  }

  function defaultItemIndex(cands) {
    const i = cands.findIndex((c) => (c.matches('a[href]') || c.querySelector('a[href]')) && c.querySelector('img') && (c.textContent || '').trim().length >= 20);
    return i >= 0 ? i : 0;
  }

  function buildItemSelector(el) {
    const p = el.parentElement;
    const group = [...p.children].filter((s) => similar(s, el));
    let common = stableClasses(el);
    for (const g of group) { const gc = new Set(classesOf(g)); common = common.filter((c) => gc.has(c)); }
    const tag = el.tagName.toLowerCase();
    let sel = tag + common.slice(0, 3).map((c) => '.' + esc(c)).join('');
    const ok = (s) => { const list = qsa(s); return list.includes(el) && list.length >= Math.min(group.length, 3); };
    if (!common.length || count(sel) > group.length * 3 || !ok(sel)) {
      const withParent = parentSel(p) + ' > ' + sel;
      if (ok(withParent)) sel = withParent;
      else sel = parentSel(p) + ' > ' + tag;
    }
    return sel;
  }

  function buildRelSelector(el, item) {
    if (el === item) return '';
    const s1 = simpleSel(el);
    if (qs(s1, item) === el) return s1;
    const chain = [];
    for (let cur = el; cur && cur !== item; cur = cur.parentElement) {
      chain.unshift(simpleSel(cur, 2));
      const s = chain.join(' > ');
      if (qs(s, item) === el) return s;
    }
    // positional fallback
    const path = [];
    for (let cur = el; cur && cur !== item; cur = cur.parentElement) {
      const idx = [...cur.parentElement.children].filter((c) => c.tagName === cur.tagName).indexOf(cur) + 1;
      path.unshift(cur.tagName.toLowerCase() + ':nth-of-type(' + idx + ')');
    }
    return ':scope > ' + path.join(' > ');
  }

  function buildNextSelector(el) {
    const a = el.closest('a[href]') || el;
    const tag = a.tagName.toLowerCase();
    const cands = [];
    if (a.getAttribute('rel')) cands.push(`${tag}[rel="${a.getAttribute('rel')}"]`);
    for (const attr of ['aria-label', 'title']) {
      const v = a.getAttribute(attr);
      if (v && v.length < 40) cands.push(`${tag}[${attr}="${v.replace(/"/g, '\\"')}"]`);
    }
    const cls = stableClasses(a).filter((c) => /next|prox|seg|sig/i.test(c));
    if (cls.length) cands.push(tag + '.' + esc(cls[0]));
    if (a.parentElement) {
      const pc = stableClasses(a.parentElement).filter((c) => /next|prox|seg|sig/i.test(c));
      if (pc.length) cands.push(simpleSel(a.parentElement, 1).split('.')[0] + '.' + esc(pc[0]) + ' ' + tag);
    }
    cands.push(simpleSel(a));
    cands.push(parentSel(a.parentElement) + ' > ' + simpleSel(a));
    for (const c of cands) { const l = qsa(c); if (l.length >= 1 && l[0] === a) return c; }
    return cands[cands.length - 1];
  }

  // ───────────────────────── UI (shadow DOM) ─────────────────────────
  let host, shadow, ui = {};

  const CSS_UI = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    .panel { position: fixed; top: 16px; right: 16px; width: 360px; max-width: calc(100vw - 32px); max-height: calc(100vh - 32px); overflow: auto;
      background: #fff; color: #1d1d1f; border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,.28), 0 0 0 1px rgba(0,0,0,.08);
      font-size: 13px; line-height: 1.4; z-index: 2147483647; }
    .hd { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #e8590c; color: #fff; border-radius: 12px 12px 0 0; cursor: move; user-select: none; }
    .hd b { font-size: 14px; flex: 1; }
    .chip { font-size: 11px; background: rgba(255,255,255,.22); padding: 2px 7px; border-radius: 99px; }
    .x { background: none; border: 0; color: #fff; font-size: 18px; cursor: pointer; padding: 0 4px; line-height: 1; }
    .bd { padding: 12px; display: flex; flex-direction: column; gap: 10px; }
    input[type=text] { width: 100%; padding: 9px 10px; font-size: 14px; border: 2px solid #ddd; border-radius: 8px; outline: none; color: #111; background: #fff; }
    input[type=text]:focus { border-color: #e8590c; }
    .hint { color: #666; font-size: 11.5px; }
    .hint code { background: #f1f1f1; padding: 0 4px; border-radius: 4px; font-family: ui-monospace, Consolas, monospace; }
    .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    button.b { border: 1px solid #ccc; background: #f7f7f7; color: #222; border-radius: 7px; padding: 6px 10px; font-size: 12.5px; cursor: pointer; }
    button.b:hover { background: #eee; }
    button.p { background: #e8590c; border-color: #e8590c; color: #fff; font-weight: 600; }
    button.p:hover { background: #d9480f; }
    button.b:disabled { opacity: .5; cursor: default; }
    .status { background: #fff4e6; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; }
    .status .big { font-size: 15px; font-weight: 700; }
    .err { color: #c92a2a; }
    .warn { background: #fff3bf; border-radius: 8px; padding: 8px 10px; }
    label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
    details { border-top: 1px solid #eee; padding-top: 8px; }
    summary { cursor: pointer; font-weight: 600; color: #444; }
    .grid { display: grid; grid-template-columns: 82px 1fr; gap: 6px; align-items: center; margin-top: 8px; }
    .grid input, .grid select { width: 100%; padding: 5px 6px; font-size: 12px; border: 1px solid #ccc; border-radius: 6px; font-family: ui-monospace, Consolas, monospace; color: #111; background: #fff; }
    .muted { color: #888; font-size: 11.5px; }
    .pill { position: fixed; right: 16px; bottom: 16px; display: flex; align-items: center; gap: 6px; background: #e8590c; color: #fff; border-radius: 99px;
      padding: 7px 8px 7px 14px; font-size: 13px; box-shadow: 0 4px 16px rgba(0,0,0,.3); cursor: pointer; z-index: 2147483647; }
    .pill button { background: rgba(255,255,255,.25); border: 0; color: #fff; border-radius: 99px; width: 22px; height: 22px; cursor: pointer; }
    .hl { position: fixed; pointer-events: none; border: 2px solid #e8590c; background: rgba(232,89,12,.12); border-radius: 4px; z-index: 2147483646; transition: all .05s; }
    .hl.m { border: 1px dashed #1c7ed6; background: rgba(28,126,214,.06); }
    .tip { position: fixed; left: 50%; top: 12px; transform: translateX(-50%); background: #1d1d1f; color: #fff; padding: 8px 14px; border-radius: 8px; font-size: 13px;
      pointer-events: none; z-index: 2147483647; max-width: 90vw; text-align: center; box-shadow: 0 4px 16px rgba(0,0,0,.35); }
    .tip code { color: #ffc078; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }
    [hidden] { display: none !important; }
  `;

  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v === true) el.setAttribute(k, '');
      else if (v !== false && v != null) el.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  }

  function buildUI() {
    host = document.createElement('div');
    host.setAttribute('data-ps-ui', '1');
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';
    shadow = host.attachShadow({ mode: 'open' });
    shadow.append(h('style', {}, CSS_UI));

    // stop the page from hijacking keystrokes while typing in the panel
    for (const ev of ['keydown', 'keyup', 'keypress']) {
      host.addEventListener(ev, (e) => {
        e.stopPropagation();
        if (ev === 'keydown' && e.key === 'Escape') { e.preventDefault(); closePanel(); }
      });
    }

    ui.input = h('input', { type: 'text', placeholder: 'Palavras que o anúncio DEVE conter…', spellcheck: 'false' });
    ui.input.addEventListener('input', () => {
      S.committed = false;
      clearTimeout(ui.typeTimer);
      ui.typeTimer = setTimeout(() => { S.query = ui.input.value; apply(); clearTimeout(ui.fillTimer); ui.fillTimer = setTimeout(autoFill, 1200); }, 200);
    });
    ui.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { clearTimeout(ui.typeTimer); clearTimeout(ui.fillTimer); S.query = ui.input.value; apply(); autoFill(); }
    });

    ui.chip = h('span', { class: 'chip' });
    ui.status = h('div', { class: 'status' });
    ui.warn = h('div', { class: 'warn', hidden: true });
    ui.more = h('button', { class: 'b', onclick: async () => { await loadNext(); } }, '+ Carregar próxima página');
    ui.autoFill = h('input', { type: 'checkbox', onchange: () => { S.settings.autoFill = ui.autoFill.checked; saveSettings(); if (S.settings.autoFill) autoFill(); } });
    ui.dim = h('input', { type: 'checkbox', onchange: () => { S.settings.dim = ui.dim.checked; saveSettings(); apply(); } });
    ui.maxPages = h('input', { type: 'number', min: '1', max: '50', style: 'width:52px', onchange: () => { S.settings.maxPages = Math.max(1, Math.min(50, parseInt(ui.maxPages.value, 10) || 8)); saveSettings(); } });

    ui.f = {};
    const field = (k, label, ph) => { ui.f[k] = h('input', { type: 'text', placeholder: ph || '' }); return [h('span', { class: 'muted' }, label), ui.f[k]]; };
    ui.f.mode = h('select', {}, h('option', { value: 'auto' }, 'auto (fetch → iframe → aba)'), h('option', { value: 'fetch' }, 'fetch (HTML estático)'), h('option', { value: 'iframe' }, 'iframe (sites com JS)'), h('option', { value: 'tab' }, 'aba em segundo plano'));

    const panel = h('div', { class: 'panel' },
      h('div', { class: 'hd' }, h('b', {}, 'ProperSearch'), ui.chip, h('button', { class: 'x', title: 'Fechar (Esc) – o filtro continua ativo', onclick: closePanel }, '×')),
      h('div', { class: 'bd' },
        ui.input,
        h('div', { class: 'hint' }, 'Todas as palavras são obrigatórias. ', h('code', {}, '"frase exata"'), ' ', h('code', {}, '-excluir'), ' ', h('code', {}, 'a|b'), ' (uma ou outra). Enter aplica.'),
        h('div', { class: 'row' },
          h('button', { class: 'b p', onclick: () => { S.query = ui.input.value; apply(); autoFill(); } }, 'Filtrar'),
          h('button', { class: 'b', onclick: () => { ui.input.value = detectSearchQuery(); ui.input.focus(); } }, 'Usar termo da busca'),
          h('button', { class: 'b', onclick: () => { ui.input.value = ''; S.query = ''; apply(); } }, 'Limpar')),
        ui.warn,
        ui.status,
        h('div', { class: 'row' }, ui.more),
        h('label', {}, ui.autoFill, 'Completar a lista com as próximas páginas'),
        h('label', {}, ui.dim, 'Esmaecer em vez de ocultar'),
        h('label', {}, 'Máx. páginas por vez:', ui.maxPages),
        h('details', {},
          h('summary', {}, 'Ensinar este site (' + HOST + ')'),
          h('div', { class: 'muted', style: 'margin:6px 0' }, 'Clique num anúncio da lista; use ↑/↓ para ajustar o tamanho da seleção. Título e próxima página são opcionais.'),
          h('div', { class: 'row' },
            h('button', { class: 'b p', onclick: () => startPicker('item') }, '1. Selecionar anúncio'),
            h('button', { class: 'b', onclick: () => startPicker('title') }, '2. Título'),
            h('button', { class: 'b', onclick: () => startPicker('next') }, '3. Próxima página')),
          h('details', { style: 'margin-top:8px' },
            h('summary', {}, 'Seletores (avançado)'),
            h('div', { class: 'grid' },
              field('item', 'anúncio', 'li.resultado'),
              field('title', 'título', 'h2 (opcional)'),
              field('next', 'próxima', 'a.next (opcional)'),
              field('pageParam', 'param. pág.', 'page (opcional)'),
              h('span', { class: 'muted' }, 'modo'), ui.f.mode),
            h('div', { class: 'row', style: 'margin-top:8px' },
              h('button', { class: 'b p', onclick: saveAdvanced }, 'Salvar'),
              h('button', { class: 'b', onclick: async () => { if (confirm('Esquecer as configurações aprendidas para ' + HOST + '?')) { await forgetSite(); fillAdvanced(); apply(); } } }, 'Esquecer site'))))),
      h('div', { class: 'muted', style: 'padding:0 12px 10px' }, 'Atalho: Ctrl+Shift+U (altere em about:addons → ⚙ → Gerenciar atalhos)'));
    ui.panel = panel;

    // drag by header
    const hd = panel.firstChild;
    hd.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const r = panel.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      const mv = (ev) => { panel.style.left = Math.max(0, ev.clientX - dx) + 'px'; panel.style.top = Math.max(0, ev.clientY - dy) + 'px'; panel.style.right = 'auto'; };
      const up = () => { window.removeEventListener('mousemove', mv, true); window.removeEventListener('mouseup', up, true); };
      window.addEventListener('mousemove', mv, true);
      window.addEventListener('mouseup', up, true);
      e.preventDefault();
    });

    ui.pillText = h('span');
    ui.pill = h('div', { class: 'pill', hidden: true, title: 'Abrir ProperSearch', onclick: (e) => { if (!e.target.closest('button')) openPanel(); } },
      ui.pillText, h('button', { title: 'Desativar filtro', onclick: () => { S.query = ''; if (ui.input) ui.input.value = ''; apply(); } }, '×'));

    ui.tip = h('div', { class: 'tip', hidden: true });
    ui.hl = h('div', { class: 'hl', hidden: true });
    ui.marks = h('div');

    shadow.append(panel, ui.pill, ui.marks, ui.hl, ui.tip);
    document.documentElement.appendChild(host);
  }

  function fillAdvanced() {
    for (const k of ['item', 'title', 'next', 'pageParam']) ui.f[k].value = S.cfg[k] || '';
    ui.f.mode.value = S.cfg.mode || 'auto';
  }

  async function saveAdvanced() {
    const v = {};
    for (const k of ['item', 'title', 'next', 'pageParam']) v[k] = ui.f[k].value.trim();
    v.mode = ui.f.mode.value;
    if (v.item) { try { document.querySelector(v.item); } catch (e) { alert('Seletor de anúncio inválido'); return; } }
    await saveLearned(v);
    resetPaging();
    apply();
  }

  function resetPaging() {
    S.nextUrl = undefined;
    S.sawNextLink = false;
    S.exhausted = false;
    S.endReason = '';
    S.baseline = 0;
  }

  function updateStatus() {
    const c = S.cfg.item ? counts() : { total: 0, show: 0, hide: 0, pending: 0 };
    const hidden = S.active ? c.hide : 0;
    try { api.runtime.sendMessage({ type: 'ps-badge', text: S.active ? String(c.show) : '' }); } catch (e) {}
    if (!ui.panel) return;
    ui.chip.textContent = S.builtinName || (S.cfg.item ? 'aprendido' : 'não configurado');
    ui.chip.title = 'Configuração: ' + S.source;
    ui.autoFill.checked = !!S.settings.autoFill;
    ui.dim.checked = !!S.settings.dim;
    ui.maxPages.value = S.settings.maxPages;

    if (!S.cfg.item) {
      ui.warn.hidden = false;
      ui.warn.textContent = 'Este site ainda não é conhecido. Abra "Ensinar este site" e clique em "1. Selecionar anúncio".';
    } else if (c.total === 0) {
      ui.warn.hidden = false;
      ui.warn.textContent = 'Nenhum anúncio encontrado com o seletor atual. Se o site mudou, ensine-o novamente.';
    } else ui.warn.hidden = true;

    ui.status.textContent = '';
    if (S.active) {
      ui.status.append(h('div', { class: 'big' }, `${c.show} de ${c.total} anúncios`), h('div', {}, `${hidden} ocultos${c.pending ? ` · ${c.pending} carregando` : ''}${S.pagesLoaded ? ` · +${S.pagesLoaded} página(s) carregada(s)` : ''}`));
    } else {
      ui.status.append(h('div', {}, `${c.total} anúncios na página. Digite as palavras e tecle Enter.`));
    }
    if (S.loading) ui.status.append(h('div', {}, `⏳ Carregando página ${S.pagesLoaded + 2}…`));
    else if (S.endReason === 'last') ui.status.append(h('div', { class: 'muted' }, 'Não há mais páginas.'));
    else if (S.endReason === 'nolink') ui.status.append(h('div', { class: 'muted' }, 'Não encontrei link de próxima página. Ensine o botão em "3. Próxima página".'));
    if (S.error) ui.status.append(h('div', { class: 'err' }, 'Erro: ' + S.error));
    ui.more.disabled = S.loading || S.exhausted || !S.cfg.item;

    ui.pillText.textContent = `ProperSearch: ${c.show}/${c.total}${S.loading ? ' ⏳' : ''}`;
    ui.pill.hidden = S.panelOpen || !S.active;
  }

  function openPanel(focus = true) {
    if (!host) buildUI();
    S.panelOpen = true;
    ui.panel.hidden = false;
    fillAdvanced();
    if (!ui.input.value) {
      let v = '';
      const q = detectSearchQuery();
      try { v = sessionStorage.getItem('ps:kw:' + q) || ''; } catch (e) {}
      ui.input.value = S.query || v || q;
    }
    updateStatus();
    saveState();
    if (focus) setTimeout(() => { ui.input.focus(); ui.input.select(); }, 0);
  }

  function closePanel() {
    if (!ui.panel) return;
    S.panelOpen = false;
    ui.panel.hidden = true;
    updateStatus();
    saveState();
  }

  function togglePanel() { (S.panelOpen ? closePanel : openPanel)(); }

  // ───────────────────────── Element picker ─────────────────────────
  let P = null;

  function rectBox(el, cls) {
    const r = el.getBoundingClientRect();
    const d = h('div', { class: 'hl' + (cls ? ' ' + cls : '') });
    Object.assign(d.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    return d;
  }
  function placeHl(el) {
    if (!el) { ui.hl.hidden = true; return; }
    const r = el.getBoundingClientRect();
    Object.assign(ui.hl.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    ui.hl.hidden = false;
  }
  function tip(html) {
    ui.tip.hidden = false;
    ui.tip.textContent = '';
    for (const part of html) ui.tip.append(typeof part === 'string' ? document.createTextNode(part) : part);
  }

  function startPicker(kind) {
    if (!host) buildUI();
    if (kind === 'title' && !S.cfg.item) { alert('Primeiro selecione um anúncio.'); return; }
    stopPicker();
    ui.panel.hidden = true;
    ui.pill.hidden = true;
    P = { kind, target: null, cands: [], idx: 0, offset: 0, el: null, sel: '' };
    const label = { item: 'Clique em UM anúncio da lista', title: 'Clique no TÍTULO de um anúncio', next: 'Clique no botão/link de PRÓXIMA página' }[kind];
    tip([label, ' · ↑/↓ ajusta · Esc cancela']);
    window.addEventListener('mousemove', onPickMove, true);
    window.addEventListener('scroll', onPickScroll, true);
    window.addEventListener('keydown', onPickKey, true);
    for (const ev of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) window.addEventListener(ev, onPickClick, true);
  }

  function stopPicker() {
    if (!P) return;
    window.removeEventListener('mousemove', onPickMove, true);
    window.removeEventListener('scroll', onPickScroll, true);
    window.removeEventListener('keydown', onPickKey, true);
    for (const ev of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'auxclick', 'contextmenu']) window.removeEventListener(ev, onPickClick, true);
    P = null;
    ui.hl.hidden = true;
    ui.tip.hidden = true;
    ui.marks.textContent = '';
  }

  function computePick() {
    if (!P || !P.target) return;
    const t = P.target;
    ui.marks.textContent = '';
    if (P.kind === 'item') {
      P.cands = repeatingAncestors(t);
      if (!P.cands.length) { P.el = null; placeHl(t); tip(['Não encontrei uma lista repetida aqui. Tente outro ponto do anúncio.']); return; }
      const i = Math.max(0, Math.min(P.cands.length - 1, defaultItemIndex(P.cands) + P.offset));
      P.el = P.cands[i];
      P.sel = buildItemSelector(P.el);
      const matches = qsa(P.sel).filter((e) => !isOurs(e));
      for (const m of matches.slice(0, 150)) if (m !== P.el) ui.marks.append(rectBox(m, 'm'));
      placeHl(P.el);
      tip([`${matches.length} anúncios semelhantes · nível ${i + 1}/${P.cands.length} · ↑ maior / ↓ menor · clique para confirmar`, h('br'), h('code', {}, P.sel)]);
    } else if (P.kind === 'title') {
      const item = t.closest(S.cfg.item);
      if (!item) { P.el = null; placeHl(t); tip(['Passe o mouse sobre o título DENTRO de um anúncio.']); return; }
      let el = t;
      for (let k = 0; k < P.offset && el.parentElement && el.parentElement !== item; k++) el = el.parentElement;
      P.el = el;
      P.sel = buildRelSelector(el, item);
      const items = getItems();
      const cov = items.filter((it) => { const x = qs(P.sel, it); return x && x.textContent.trim(); }).length;
      placeHl(el);
      tip([`Título encontrado em ${cov}/${items.length} anúncios · ↑ maior / ↓ menor · clique para confirmar`, h('br'), h('code', {}, P.sel || '(anúncio inteiro)'), h('br'), (el.textContent || '').trim().slice(0, 90)]);
    } else {
      let el = t.closest('a[href],button,[role=button]') || t;
      for (let k = 0; k < P.offset && el.parentElement; k++) el = el.parentElement;
      P.el = el;
      P.sel = buildNextSelector(el);
      const a = el.closest('a[href]') || el.querySelector('a[href]');
      placeHl(el);
      const href = a ? (a.getAttribute('href') || '').trim() : '';
      tip([href && !/^(#|javascript:)/i.test(href) ? 'Link: ' + href.slice(0, 80) : 'Botão sem link (JS) – vou calcular o endereço da próxima página', h('br'), h('code', {}, P.sel)]);
    }
  }

  function onPickMove(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    if (!el || isOurs(el) || el === P.target) return;
    P.target = el;
    P.offset = 0;
    computePick();
  }
  function onPickScroll() { computePick(); }
  function onPickKey(e) {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') { stopPicker(); openPanel(); return; }
    if (P.kind === 'item') {
      if (e.key === 'ArrowUp') P.offset++;
      if (e.key === 'ArrowDown') P.offset--;
    } else {
      if (e.key === 'ArrowUp') P.offset++;
      if (e.key === 'ArrowDown') P.offset = Math.max(0, P.offset - 1);
    }
    computePick();
  }
  async function onPickClick(e) {
    if (isOurs(e.target)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type !== 'click' || !P || !P.el) return;
    const { kind, sel, el } = P;
    stopPicker();
    if (kind === 'item') {
      await saveLearned({ item: sel, title: S.builtinName ? S.cfg.title : '' });
      resetPaging();
    } else if (kind === 'title') {
      await saveLearned({ title: sel });
    } else {
      const a = el.closest('a[href]') || el.querySelector('a[href]');
      if (a) await saveLearned({ next: sel });
      else await saveLearned({ next: '', pageParam: S.cfg.pageParam || 'page' });
      S.nextUrl = undefined; S.exhausted = false; S.endReason = ''; S.error = '';
    }
    openPanel();
    apply();
  }

  // ───────────────────────── Messaging / init ─────────────────────────
  api.runtime.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'ps-toggle') {
      ready.then(async () => { if (!S.panelOpen && !S.active) await loadConfig(); togglePanel(); });
      return Promise.resolve(true);
    }
    if (msg.type === 'ps-restore') { restore(); return Promise.resolve(true); }
    if (msg.type === 'ps-pick') { ready.then(() => { openPanel(); startPicker(msg.kind || 'item'); }); return Promise.resolve(true); }
  });

  const ready = loadConfig();
})();
