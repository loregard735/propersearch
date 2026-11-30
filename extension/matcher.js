/* ProperSearch – keyword matcher (shared by content script and tests). */
(function (root) {
  'use strict';

  function normalize(s) {
    return (' ' + String(s || '') + ' ')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/(\d),(\d)/g, '$1.$2')
      .replace(/[^\p{L}\p{N}.,]+/gu, ' ')
      .replace(/\s+/g, ' ');
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Builds a test function for one term (already normalized, may contain spaces).
  function termTester(term) {
    const t = term.trim();
    if (!t) return null;
    const isNumber = /^\d+([.,]\d+)?$/.test(t);
    const isShort = t.length <= 2;
    if (isNumber) {
      // "2" must not match "20", "2024" or "1.2" – but may match "2kg", "v2".
      const re = new RegExp('(?<![\\d.,])' + escapeRe(t) + '(?!\\d|[.,]\\d)');
      return (text) => re.test(text);
    }
    if (isShort) {
      const re = new RegExp('(?<![\\p{L}\\p{N}])' + escapeRe(t) + '(?![\\p{L}\\p{N}])', 'u');
      return (text) => re.test(text);
    }
    if (t.includes(' ')) {
      // Phrase: words in sequence, separated by whitespace/punctuation.
      const re = new RegExp(t.split(' ').map(escapeRe).join('[\\s.,]+'));
      return (text) => re.test(text);
    }
    return (text) => text.includes(t);
  }

  /**
   * Query syntax:
   *   word            must contain
   *   "two words"     must contain the exact phrase
   *   -word / -"x y"  must NOT contain
   *   a|b             must contain a OR b
   */
  function parse(query) {
    const tokens = [];
    const re = /(-?)(?:"([^"]*)"|(\S+))/g;
    let m;
    while ((m = re.exec(String(query || '')))) {
      const neg = m[1] === '-';
      const raw = m[2] !== undefined ? m[2] : m[3];
      if (!raw) continue;
      const isPhrase = m[2] !== undefined;
      const alts = (isPhrase ? [raw] : raw.split('|'))
        .map((a) => normalize(a).trim())
        .filter(Boolean)
        .map(termTester)
        .filter(Boolean);
      if (!alts.length) continue;
      tokens.push({ neg, raw: (neg ? '-' : '') + (isPhrase ? '"' + raw + '"' : raw), test: (text) => alts.some((f) => f(text)) });
    }
    return tokens;
  }

  function compile(query) {
    const tokens = parse(query);
    const fn = function (text) {
      if (!tokens.length) return true;
      const n = normalize(text);
      for (const t of tokens) {
        const hit = t.test(n);
        if (t.neg ? hit : !hit) return false;
      }
      return true;
    };
    fn.tokens = tokens;
    fn.empty = tokens.length === 0;
    return fn;
  }

  root.PSMatcher = { normalize, parse, compile };
})(typeof globalThis !== 'undefined' ? globalThis : this);
