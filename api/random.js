const { loadStore } = require('./_lib/store');
const { checkRateLimit, encryptToken, sendJson, readJsonBody } = require('./_lib/security');

// Replace exact plain-text target span inside a {Kanji|furi} ruby string with '（　　　）'
function maskRubyTarget(rubyStr, target) {
  if (!rubyStr || !target) return rubyStr;
  const segs = [];
  const re = /\{([^|{}]+)\|([^|{}]+)\}|([^{]+)/g;
  let m;
  let plain = '';
  while ((m = re.exec(rubyStr)) !== null) {
    if (m[1] !== undefined) {
      segs.push({ raw: m[0], plain: m[1], start: plain.length, end: plain.length + m[1].length });
      plain += m[1];
    } else {
      segs.push({ raw: m[3], plain: m[3], start: plain.length, end: plain.length + m[3].length });
      plain += m[3];
    }
  }
  const idx = plain.indexOf(target);
  if (idx === -1) return rubyStr.replace(target, '（　　　）');
  const endIdx = idx + target.length;
  let out = '';
  let inserted = false;
  for (const s of segs) {
    if (s.end <= idx || s.start >= endIdx) {
      out += s.raw;
    } else {
      // Partial overlap on a plain segment (non-ruby)
      if (!s.raw.startsWith('{')) {
        if (s.start < idx) out += s.plain.slice(0, idx - s.start);
        if (!inserted) { out += '（　　　）'; inserted = true; }
        if (s.end > endIdx) out += s.plain.slice(endIdx - s.start);
      } else if (!inserted) {
        out += '（　　　）';
        inserted = true;
      }
    }
  }
  return out;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function pickDistractors(pool, correctVal, getter, count) {
  const seen = new Set([correctVal]);
  const res = [];
  let tries = 0;
  while (res.length < count && tries < 400) {
    tries++;
    const cand = pool[Math.floor(Math.random() * pool.length)];
    const val = getter(cand);
    if (val && !seen.has(val)) {
      seen.add(val);
      res.push(val);
    }
  }
  return res;
}

function buildQuestion(num, mode, vPool, gPool, vDistPool, gDistPool, usedKeys, lessonLabel) {
  const modes =
    mode === 'mixed'
      ? ['kanji_read', 'kanji_pick', 'meaning_jp_vi', 'meaning_vi_jp', 'context_fill', 'grammar']
      : [mode];

  for (let attempt = 0; attempt < 80; attempt++) {
    const chosen = modes[Math.floor(Math.random() * modes.length)];
    if (chosen === 'grammar' && gPool.length >= 1 && gDistPool.length >= 4) {
      const g = gPool[Math.floor(Math.random() * gPool.length)];
      const key = 'g:' + g[1];
      if (usedKeys.has(key) || !g[1] || !g[2]) continue;
      const dist = pickDistractors(gDistPool, g[2], (x) => x[2], 3);
      if (dist.length < 3) continue;
      usedKeys.add(key);
      const opts = shuffle([g[2], ...dist]);
      const tag = g[6] && lessonLabel ? `${g[0]} · ${lessonLabel} ${g[6]}` : g[0];
      const patDisp = g[7] || g[1];
      const formDisp = g[8] || g[3];
      return {
        sectionId: 'grammar',
        number: num,
        meta_prefix: `[${tag}] `,
        prompt: `Mẫu ngữ pháp <u>${patDisp}</u> có nghĩa nào đúng nhất?${formDisp ? ' (' + formDisp + ')' : ''}`,
        options: opts,
        answer_index: opts.indexOf(g[2]),
        explanation_vi: `${g[1]} (${tag}): ${g[2]}.${g[4] ? ' Ví dụ: ' + g[4] + (g[5] ? ' — ' + g[5] : '') : ''}`,
      };
    }

    if (vPool.length < 1 || vDistPool.length < 4) continue;
    const w = vPool[Math.floor(Math.random() * vPool.length)];
    const [lvl, kana, kanji, hv, meaning, exJa, exVi, les, kanjiRuby, exJaRuby] = w;
    const key = 'v:' + chosen + ':' + (kanji || kana);
    if (usedKeys.has(key)) continue;
    const tag = les && lessonLabel ? `${lvl} · ${lessonLabel} ${les}` : lvl;

    if (chosen === 'kanji_read') {
      if (!kanji || !kana || kanji === kana) continue;
      const dist = pickDistractors(vDistPool, kana, (x) => x[1], 3);
      if (dist.length < 3) continue;
      usedKeys.add(key);
      const opts = shuffle([kana, ...dist]);
      return {
        sectionId: 'vocab',
        number: num,
        meta_prefix: `[${tag}] `,
        prompt: `Cách đọc Hiragana đúng của <u>${kanji}</u> là gì?`,
        options: opts,
        answer_index: opts.indexOf(kana),
        explanation_vi: `${kanji}（${kana}${hv ? ' - ' + hv : ''}）: ${meaning}.${exJa ? ' Ví dụ: ' + exJa + (exVi ? ' — ' + exVi : '') : ''}`,
      };
    }
    if (chosen === 'kanji_pick') {
      if (!kanji || !kana || kanji === kana) continue;
      const dist = pickDistractors(vDistPool, kanji, (x) => x[2], 3);
      if (dist.length < 3) continue;
      usedKeys.add(key);
      const opts = shuffle([kanji, ...dist]);
      return {
        sectionId: 'vocab',
        number: num,
        meta_prefix: `[${tag}] `,
        prompt: `Chữ Hán đúng cho <u>${kana}</u> (${meaning}) là gì?`,
        options: opts,
        answer_index: opts.indexOf(kanji),
        explanation_vi: `${kanji}（${kana}${hv ? ' - ' + hv : ''}）: ${meaning}.`,
      };
    }
    if (chosen === 'meaning_jp_vi') {
      const disp = kanji ? `${kanji}（${kana}）` : kana;
      const dist = pickDistractors(vDistPool, meaning, (x) => x[4], 3);
      if (dist.length < 3) continue;
      usedKeys.add(key);
      const opts = shuffle([meaning, ...dist]);
      return {
        sectionId: 'vocab',
        number: num,
        meta_prefix: `[${tag}] `,
        prompt: `Nghĩa đúng của từ <u>${disp}</u> là gì?`,
        options: opts,
        answer_index: opts.indexOf(meaning),
        explanation_vi: `${disp}${hv ? ' [' + hv + ']' : ''}: ${meaning}.${exJa ? ' Ví dụ: ' + exJa + (exVi ? ' — ' + exVi : '') : ''}`,
      };
    }
    if (chosen === 'meaning_vi_jp') {
      const disp = kanji ? `${kanji}（${kana}）` : kana;
      const dist = pickDistractors(vDistPool, disp, (x) => (x[2] ? `${x[2]}（${x[1]}）` : x[1]), 3);
      if (dist.length < 3) continue;
      usedKeys.add(key);
      const opts = shuffle([disp, ...dist]);
      return {
        sectionId: 'vocab',
        number: num,
        meta_prefix: `[${tag}] `,
        prompt: `Từ tiếng Nhật nào có nghĩa là: “<u>${meaning}</u>”?`,
        options: opts,
        answer_index: opts.indexOf(disp),
        explanation_vi: `${disp}${hv ? ' [' + hv + ']' : ''} = ${meaning}.${exJa ? ' Ví dụ: ' + exJa : ''}`,
      };
    }
    if (chosen === 'context_fill') {
      const target = kanji || kana;
      if (!exJa || !target || target.length < 2 || !exJa.includes(target)) continue;
      const targetRuby = kanjiRuby || target;
      const distEntries = [];
      const seen = new Set([target]);
      let tries = 0;
      while (distEntries.length < 3 && tries < 400) {
        tries++;
        const cand = vDistPool[Math.floor(Math.random() * vDistPool.length)];
        const cPlain = cand[2] || cand[1];
        if (cPlain && !seen.has(cPlain)) {
          seen.add(cPlain);
          distEntries.push(cand[8] || cPlain);
        }
      }
      if (distEntries.length < 3) continue;
      usedKeys.add(key);
      const maskedRuby = maskRubyTarget(exJaRuby || exJa, target);
      const opts = shuffle([targetRuby, ...distEntries]);
      return {
        sectionId: 'vocab',
        number: num,
        meta_prefix: `[${tag}] Điền từ thích hợp: `,
        prompt: maskedRuby,
        options: opts,
        answer_index: opts.indexOf(targetRuby),
        explanation_vi: `Đáp án: ${target}（${kana}${hv ? ' - ' + hv : ''} = ${meaning}）. Câu đầy đủ: ${exJa}${exVi ? ' — ' + exVi : ''}`,
      };
    }
  }
  return null;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  // Rate limit: max 10 random generations per 5 minutes per IP
  const rl = checkRateLimit(req, 'random', 10, 5 * 60 * 1000);
  if (!rl.allowed) {
    return sendJson(
      res,
      429,
      { error: `Quá nhiều lượt tạo đề ngẫu nhiên. Vui lòng đợi ${rl.retryAfterSec} giây.` },
      { 'Retry-After': rl.retryAfterSec }
    );
  }

  const body = await readJsonBody(req);
  const allowedLevels = new Set(['N5', 'N4', 'N3', 'N2', 'N1', 'ALL']);
  const allowedModes = new Set(['mixed', 'kanji_read', 'kanji_pick', 'meaning_jp_vi', 'meaning_vi_jp', 'context_fill', 'grammar']);
  const level = allowedLevels.has(String(body.level || '').toUpperCase()) ? String(body.level).toUpperCase() : 'N4';
  const mode = allowedModes.has(body.mode) ? body.mode : 'mixed';
  const count = Math.min(50, Math.max(5, parseInt(body.count, 10) || 20));
  const minutes = Math.min(180, Math.max(3, parseInt(body.minutes, 10) || 15));

  const { vocabBank, grammarBank } = loadStore();
  const baseVPool = level === 'ALL' ? vocabBank : vocabBank.filter((x) => x[0] === level);
  const baseGPool = level === 'ALL' ? grammarBank : grammarBank.filter((x) => x[0] === level);

  const labelMap = { N5: 'Bài', N4: 'Bài', N3: 'Phần', N2: 'Phần', N1: 'Chương' };
  const lessonLabel = labelMap[level] || '';

  // Optional lesson/chapter range filter (if neither is provided, use full level pool!)
  const rawFrom = body.lessonFrom !== undefined && body.lessonFrom !== null && body.lessonFrom !== '' ? parseInt(body.lessonFrom, 10) : NaN;
  const rawTo = body.lessonTo !== undefined && body.lessonTo !== null && body.lessonTo !== '' ? parseInt(body.lessonTo, 10) : NaN;
  const hasRange = level !== 'ALL' && (!isNaN(rawFrom) || !isNaN(rawTo));

  let fromL = rawFrom;
  let toL = rawTo;
  if (hasRange) {
    if (isNaN(fromL)) fromL = toL;
    if (isNaN(toL)) toL = fromL;
    if (fromL > toL) [fromL, toL] = [toL, fromL];
  }

  const vPool = hasRange ? baseVPool.filter((w) => typeof w[7] === 'number' && w[7] >= fromL && w[7] <= toL) : baseVPool;
  const gPool = hasRange ? baseGPool.filter((g) => typeof g[6] === 'number' && g[6] >= fromL && g[6] <= toL) : baseGPool;
  // Use filtered pool for distractors when large enough, otherwise fall back to full level pool so 1-lesson ranges never fail
  const vDistPool = vPool.length >= 12 ? vPool : baseVPool;
  const gDistPool = gPool.length >= 10 ? gPool : baseGPool;

  const usedKeys = new Set();
  const vocabQs = [];
  const gramQs = [];
  for (let i = 0; i < count; i++) {
    const q = buildQuestion(i + 1, mode, vPool, gPool, vDistPool, gDistPool, usedKeys, lessonLabel);
    if (q) {
      if (q.sectionId === 'grammar') gramQs.push(q);
      else vocabQs.push(q);
    }
  }

  let n = 1;
  const sections = [];
  const secretKey = [];

  const packSection = (id, name, title, instr, list) => {
    const clientQs = [];
    for (const q of list) {
      const num = n++;
      secretKey.push({
        n: num,
        s: id,
        sn: name,
        a: q.answer_index,
        e: q.explanation_vi,
      });
      clientQs.push({
        number: num,
        meta_prefix: q.meta_prefix || undefined,
        prompt: q.prompt,
        options: q.options,
      });
    }
    sections.push({
      id,
      name,
      time_minutes: minutes,
      mondai: [{ id: `r_${id}`, title, instruction_vi: instr, questions: clientQs }],
    });
  };

  if (vocabQs.length) {
    packSection('vocab', `文字・語彙 — Từ vựng ngẫu nhiên (${level})`, `Luyện tập Từ vựng JLPT ${level} (${vocabQs.length} câu)`, 'Chọn đáp án đúng nhất cho từng câu hỏi.', vocabQs);
  }
  if (gramQs.length) {
    packSection('grammar', `文法 — Ngữ pháp ngẫu nhiên (${level})`, `Luyện tập Ngữ pháp JLPT ${level} (${gramQs.length} câu)`, 'Chọn nghĩa / cách dùng đúng nhất của mẫu ngữ pháp.', gramQs);
  }

  if (!sections.length) {
    return sendJson(res, 400, { error: 'Không đủ dữ liệu cho bộ lọc đã chọn.' });
  }

  // Encrypt answer key with AES-256-GCM (3 hour TTL) so client cannot read answers!
  const sessionToken = encryptToken({
    exp: Date.now() + 3 * 60 * 60 * 1000,
    pass_score_percent: 60,
    items: secretKey,
  });

  const rangeTitle = hasRange
    ? ` · ${lessonLabel} ${fromL === toL ? fromL : `${fromL}→${toL}`}`
    : '';

  return sendJson(res, 200, {
    sessionToken,
    exam: {
      exam_id: `RAND_${level}_${Date.now()}`,
      title: `Đề luyện tập ngẫu nhiên JLPT ${level}${rangeTitle} (${n - 1} câu)`,
      level,
      time_limit_minutes: minutes,
      pass_score_percent: 60,
      sections,
    },
  });
};
