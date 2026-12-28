const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');

let cache = null;
let pastIndexCache = null;
const pastLevelCache = {};

function loadPastIndex() {
  if (pastIndexCache) return pastIndexCache;
  const p = path.join(DATA_DIR, 'past_index.json');
  pastIndexCache = fs.existsSync(p)
    ? JSON.parse(fs.readFileSync(p, 'utf8'))
    : { N5: [], N4: [], N3: [], N2: [], N1: [] };
  return pastIndexCache;
}

function loadPastLevel(level) {
  const lvl = String(level || '').toUpperCase();
  if (!['N5', 'N4', 'N3', 'N2', 'N1'].includes(lvl)) return null;
  if (pastLevelCache[lvl]) return pastLevelCache[lvl];
  const p = path.join(DATA_DIR, `past_${lvl.toLowerCase()}.json`);
  if (!fs.existsSync(p)) return [];
  pastLevelCache[lvl] = JSON.parse(fs.readFileSync(p, 'utf8'));
  return pastLevelCache[lvl];
}

const LEVEL_ORDER = { N5: 1, N4: 2, N3: 3, N2: 4, N1: 5 };
const KANJI_RE = /[\u4e00-\u9faf\u3400-\u4dbf]/g;

function normalizeText(str) {
  return String(str || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

function buildKanjiIndex(vocabBank) {
  const map = new Map();
  for (let wi = 0; wi < vocabBank.length; wi++) {
    const w = vocabBank[wi];
    const [lvl, kana, kanji, hv, meaning] = w;
    if (!kanji) continue;
    const kForms = kanji.split(/[,\/、・()（）]/).map((s) => s.trim()).filter(Boolean);
    const hvForms = (hv || '').split(/[,\/、・()（）]/).map((s) => s.trim()).filter(Boolean);
    const seenInWord = new Set();

    for (let fi = 0; fi < kForms.length; fi++) {
      const chars = kForms[fi].match(KANJI_RE);
      if (!chars) continue;
      const hvf = hvForms[fi] || hvForms[0] || '';
      const syllables = hvf
        ? hvf
            .replace(/[-–—]/g, ' ')
            .split(/\s+/)
            .map((s) => s.replace(/[^A-ZÀ-ỸĂÂĐÊÔƠƯ]/gi, '').toUpperCase())
            .filter(Boolean)
        : [];
      const exactMatch = syllables.length === chars.length;

      chars.forEach((ch, idx) => {
        let rec = map.get(ch);
        if (!rec) {
          rec = { char: ch, level: lvl, hvCounts: {}, wordIndices: [] };
          map.set(ch, rec);
        }
        if ((LEVEL_ORDER[lvl] || 9) < (LEVEL_ORDER[rec.level] || 9)) {
          rec.level = lvl;
        }
        if (exactMatch && syllables[idx]) {
          rec.hvCounts[syllables[idx]] = (rec.hvCounts[syllables[idx]] || 0) + 1;
        }
        if (!seenInWord.has(ch)) {
          seenInWord.add(ch);
          rec.wordIndices.push(wi);
        }
      });
    }
  }

  const kanjiBank = [];
  const kanjiMap = new Map();
  for (const rec of map.values()) {
    const topHv = Object.entries(rec.hvCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map((e) => e[0])
      .join(', ');

    // Sort word indices by level N5 -> N1
    rec.wordIndices.sort(
      (a, b) => (LEVEL_ORDER[vocabBank[a][0]] || 9) - (LEVEL_ORDER[vocabBank[b][0]] || 9)
    );

    const sampleWords = rec.wordIndices.slice(0, 4).map((idx) => {
      const w = vocabBank[idx];
      return { lvl: w[0], kana: w[1], kanji: w[2], hv: w[3], meaning: w[4] };
    });

    const entry = {
      char: rec.char,
      level: rec.level,
      hv: topHv,
      wordCount: rec.wordIndices.length,
      sampleWords,
      wordIndices: rec.wordIndices,
      _hvTokens: topHv ? topHv.split(',').map((s) => normalizeText(s.trim())).filter(Boolean) : [],
      _search: normalizeText(
        rec.char + ' ' + topHv + ' ' + sampleWords.map((s) => `${s.kana} ${s.kanji} ${s.hv} ${s.meaning}`).join(' ')
      ),
    };
    kanjiBank.push(entry);
    kanjiMap.set(rec.char, entry);
  }

  kanjiBank.sort((a, b) => {
    const ld = (LEVEL_ORDER[a.level] || 9) - (LEVEL_ORDER[b.level] || 9);
    if (ld !== 0) return ld;
    return b.wordCount - a.wordCount;
  });

  return { kanjiBank, kanjiMap };
}

function loadStore() {
  if (cache) return cache;
  const loadJson = (fn) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, fn), 'utf8'));
  const vocabBank = loadJson('vocab_bank.json');
  const grammarBank = loadJson('grammar_bank.json');
  const { kanjiBank, kanjiMap } = buildKanjiIndex(vocabBank);

  const vocabSearch = vocabBank.map((w) =>
    normalizeText(`${w[1] || ''} ${w[2] || ''} ${w[3] || ''} ${w[4] || ''}`)
  );
  const grammarSearch = grammarBank.map((g) =>
    normalizeText(`${g[1] || ''} ${g[2] || ''} ${g[3] || ''} ${g[4] || ''} ${g[5] || ''}`)
  );

  // Build pure-Kanji compound (len 2..6) -> Hiragana lookup for preset exams without inline ruby
  const compoundFuriMap = new Map();
  const pureKanjiRe = /^[\u4e00-\u9faf々]{2,6}$/;
  const pureHiraRe = /^[\u3041-\u3096ー]+$/;
  for (const w of vocabBank) {
    const kana = (w[1] || '').trim();
    const kanji = (w[2] || '').trim();
    if (!kana || !kanji || !pureHiraRe.test(kana)) continue;
    const primaryK = kanji.split(/[,\/、・()（）]/)[0].trim();
    if (pureKanjiRe.test(primaryK) && !compoundFuriMap.has(primaryK)) {
      compoundFuriMap.set(primaryK, kana);
    }
  }

  cache = {
    exams: {
      N5: loadJson('exams_n5.json'),
      N4: loadJson('exams_n4.json'),
      N3: loadJson('exams_n3.json'),
      N2: loadJson('exams_n2.json'),
      N1: loadJson('exams_n1.json'),
    },
    vocabBank,
    vocabSearch,
    grammarBank,
    grammarSearch,
    kanjiBank,
    kanjiMap,
    compoundFuriMap,
  };
  return cache;
}

// Annotate plain Japanese text (without existing {K|f} markers) using safe 2..6-char Kanji compounds, never touching <u>...</u>
function annotatePlainWithRuby(text) {
  if (!text || typeof text !== 'string') return text;
  if (/\{[^|{}]+\|[^|{}]+\}/.test(text)) return text; // already has context ruby
  const { compoundFuriMap } = loadStore();
  if (!compoundFuriMap || !compoundFuriMap.size) return text;

  // Split by <u>...</u> so underlined target words are NEVER annotated
  const parts = text.split(/(<u>[\s\S]*?<\/u>)/g);
  return parts
    .map((part) => {
      if (part.startsWith('<u>')) return part;
      // Replace pure-Kanji runs using greedy longest-match from compoundFuriMap
      return part.replace(/[\u4e00-\u9faf々]{2,}/g, (run) => {
        let out = '';
        let i = 0;
        while (i < run.length) {
          let matched = false;
          const maxLen = Math.min(6, run.length - i);
          for (let len = maxLen; len >= 2; len--) {
            const sub = run.slice(i, i + len);
            const reading = compoundFuriMap.get(sub);
            if (reading) {
              out += `{${sub}|${reading}}`;
              i += len;
              matched = true;
              break;
            }
          }
          if (!matched) {
            out += run[i];
            i++;
          }
        }
        return out;
      });
    })
    .join('');
}

// Strip all sensitive answer keys & explanations before sending exam to client
function stripExamForClient(exam) {
  return {
    exam_id: exam.exam_id,
    title: exam.title,
    level: exam.level,
    time_limit_minutes: exam.time_limit_minutes,
    pass_score_percent: exam.pass_score_percent || 60,
    sections: exam.sections.map((sec) => ({
      id: sec.id,
      name: sec.name,
      time_minutes: sec.time_minutes,
      mondai: sec.mondai.map((m) => {
        const mTitle = m.title || '';
        const isKanjiTest = /Đọc Kanji|Chọn Kanji|Viết Kanji|読み方|漢字|どう かきますか|ひらがなで/.test(mTitle);
        return {
          id: m.id,
          title: m.title,
          instruction_vi: m.instruction_vi || '',
          passage: m.passage ? annotatePlainWithRuby(m.passage) : undefined,
          // NOTE: passage_vi intentionally omitted until graded!
          questions: m.questions.map((q) => ({
            number: q.number,
            prompt: annotatePlainWithRuby(q.prompt),
            passage: q.passage ? annotatePlainWithRuby(q.passage) : undefined,
            audio: q.audio || undefined,
            images: q.images || undefined,
            options: isKanjiTest ? q.options : q.options.map((o) => annotatePlainWithRuby(o)),
            // NOTE: answer_index, explanation_vi, passage_vi & script_ja intentionally omitted!
          })),
        };
      }),
    })),
  };
}

module.exports = { loadStore, loadPastIndex, loadPastLevel, stripExamForClient, normalizeText };
