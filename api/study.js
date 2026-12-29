const { loadStore, normalizeText } = require('./_lib/store');
const { checkRateLimit, sendJson } = require('./_lib/security');

const VALID_LEVELS = new Set(['ALL', 'N5', 'N4', 'N3', 'N2', 'N1']);

module.exports = (req, res) => {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  const rl = checkRateLimit(req, 'study', 240, 5 * 60 * 1000);
  if (!rl.allowed) {
    return sendJson(
      res,
      429,
      { error: `Bạn tra cứu quá nhanh. Vui lòng đợi ${rl.retryAfterSec} giây.` },
      { 'Retry-After': rl.retryAfterSec }
    );
  }

  const url = new URL(req.url, 'http://localhost');
  const type = (url.searchParams.get('type') || 'vocab').toLowerCase();
  const rawLevel = (url.searchParams.get('level') || 'ALL').toUpperCase();
  const level = VALID_LEVELS.has(rawLevel) ? rawLevel : 'ALL';
  const rawQ = (url.searchParams.get('q') || '').trim().slice(0, 80);
  const qNorm = normalizeText(rawQ);
  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
  const limit = Math.min(60, Math.max(10, parseInt(url.searchParams.get('limit') || '40', 10) || 40));

  const { vocabBank, vocabSearch, grammarBank, grammarSearch, kanjiBank, kanjiMap } = loadStore();

  // Detail lookup for a single Kanji character
  if (type === 'kanji_detail') {
    const ch = (url.searchParams.get('char') || '').trim();
    const rec = kanjiMap.get(ch);
    if (!rec) {
      return sendJson(res, 404, { error: 'Không tìm thấy chữ Hán yêu cầu.' });
    }
    const words = rec.wordIndices.slice(0, 60).map((idx) => {
      const w = vocabBank[idx];
      return {
        level: w[0],
        kana: w[1] || '',
        kanji: w[2] || '',
        hv: w[3] || '',
        meaning: w[4] || '',
        exJa: w[5] || '',
        exVi: w[6] || '',
      };
    });
    return sendJson(res, 200, {
      char: rec.char,
      level: rec.level,
      hv: rec.hv,
      wordCount: rec.wordCount,
      words,
    });
  }

  // 0. Quizlet Flashcard Deck lookup by level + optional lesson range
  if (type === 'deck') {
    const lvl = level === 'ALL' ? 'N4' : level;
    const rawFrom = url.searchParams.get('lessonFrom');
    const rawTo = url.searchParams.get('lessonTo');
    let fromL = rawFrom !== null && rawFrom !== '' ? parseInt(rawFrom, 10) : NaN;
    let toL = rawTo !== null && rawTo !== '' ? parseInt(rawTo, 10) : NaN;
    const hasRange = !isNaN(fromL) || !isNaN(toL);
    if (hasRange) {
      if (isNaN(fromL)) fromL = toL;
      if (isNaN(toL)) toL = fromL;
      if (fromL > toL) [fromL, toL] = [toL, fromL];
    }
    const maxDeck = Math.min(250, Math.max(10, parseInt(url.searchParams.get('limit') || '200', 10) || 200));

    const matched = [];
    for (let i = 0; i < vocabBank.length; i++) {
      const w = vocabBank[i];
      if (w[0] !== lvl) continue;
      if (hasRange && (typeof w[7] !== 'number' || w[7] < fromL || w[7] > toL)) continue;
      matched.push({ idx: i, w });
    }
    const total = matched.length;
    const sliced = matched.slice(0, maxDeck);
    const items = sliced.map(({ idx, w }) => ({
      id: `${w[0]}_${idx}`,
      level: w[0],
      kana: w[1] || '',
      kanji: w[2] || '',
      hv: w[3] || '',
      meaning: w[4] || '',
      exJa: w[5] || '',
      exVi: w[6] || '',
      lesson: typeof w[7] === 'number' ? w[7] : null,
      kanjiRuby: w[8] || w[2] || '',
      exJaRuby: w[9] || w[5] || '',
    }));
    return sendJson(res, 200, {
      type: 'deck',
      level: lvl,
      lessonFrom: hasRange ? fromL : null,
      lessonTo: hasRange ? toL : null,
      total,
      returned: items.length,
      items,
    });
  }

  // 1. Vocabulary
  if (type === 'vocab') {
    const matched = [];
    for (let i = 0; i < vocabBank.length; i++) {
      const w = vocabBank[i];
      if (level !== 'ALL' && w[0] !== level) continue;
      if (qNorm && !vocabSearch[i].includes(qNorm)) continue;
      matched.push(w);
    }
    const total = matched.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = matched.slice(start, start + limit).map((w) => ({
      level: w[0],
      kana: w[1] || '',
      kanji: w[2] || '',
      hv: w[3] || '',
      meaning: w[4] || '',
      exJa: w[5] || '',
      exVi: w[6] || '',
      lesson: typeof w[7] === 'number' ? w[7] : null,
      exJaRuby: w[9] || w[5] || '',
    }));
    return sendJson(res, 200, { type: 'vocab', level, q: rawQ, page: safePage, limit, total, totalPages, items });
  }

  // 2. Grammar
  if (type === 'grammar') {
    const matched = [];
    for (let i = 0; i < grammarBank.length; i++) {
      const g = grammarBank[i];
      if (level !== 'ALL' && g[0] !== level) continue;
      if (qNorm && !grammarSearch[i].includes(qNorm)) continue;
      matched.push(g);
    }
    const total = matched.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = matched.slice(start, start + limit).map((g) => ({
      level: g[0],
      pattern: g[1] || '',
      meaning: g[2] || '',
      formation: g[3] || '',
      exJa: g[4] || '',
      exVi: g[5] || '',
      lesson: typeof g[6] === 'number' ? g[6] : null,
      formationRuby: g[8] || g[3] || '',
      exJaRuby: g[9] || g[4] || '',
    }));
    return sendJson(res, 200, { type: 'grammar', level, q: rawQ, page: safePage, limit, total, totalPages, items });
  }

  // 3. Kanji
  if (type === 'kanji') {
    const matched = [];
    for (let i = 0; i < kanjiBank.length; i++) {
      const k = kanjiBank[i];
      if (level !== 'ALL' && k.level !== level) continue;
      if (qNorm && !k._search.includes(qNorm)) continue;
      matched.push(k);
    }
    if (qNorm) {
      const rank = (k) => {
        if (k.char === rawQ) return 0;
        if (k._hvTokens && k._hvTokens.includes(qNorm)) return 1;
        if (k._hvTokens && k._hvTokens.some((t) => t.startsWith(qNorm))) return 2;
        return 3;
      };
      matched.sort((a, b) => rank(a) - rank(b));
    }
    const total = matched.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = matched.slice(start, start + limit).map((k) => ({
      char: k.char,
      level: k.level,
      hv: k.hv,
      wordCount: k.wordCount,
      sampleWords: k.sampleWords,
    }));
    return sendJson(res, 200, { type: 'kanji', level, q: rawQ, page: safePage, limit, total, totalPages, items });
  }

  return sendJson(res, 400, { error: 'Loại tài liệu không hợp lệ (vocab, grammar, kanji).' });
};
