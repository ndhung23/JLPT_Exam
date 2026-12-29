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

  // Build rich Kanji -> Furigana tables from vocabBank (prioritizing N5 -> N4 -> N3 -> N2 -> N1 common readings!)
  const levelPriority = { N5: 1, N4: 2, N3: 3, N2: 4, N1: 5 };
  const sortedVocab = vocabBank.slice().sort((a, b) => (levelPriority[a[0]] || 9) - (levelPriority[b[0]] || 9));

  const compoundFuriMap = new Map([
    ['今日', 'きょう'], ['明日', 'あした'], ['昨日', 'きのう'],
    ['今年', 'ことし'], ['去年', 'きょねん'], ['来年', 'らいねん'],
    ['日本', 'にほん'], ['大人', 'おとな'], ['上手', 'じょうず'], ['下手', 'へた'],
    ['名前', 'なまえ'], ['時間', 'じかん'], ['仕事', 'しごと'], ['友達', 'ともだち'],
    ['家族', 'かぞく'], ['天気', 'てんき'], ['元気', 'げんき'], ['大切', 'たいせつ'],
    ['大変', 'たいへん'], ['大丈夫', 'だいじょうぶ'], ['一番', 'いちばん'],
    ['一緒', 'いっしょ'], ['毎日', 'まいにち'], ['毎週', 'まいしゅう'], ['毎月', 'まいつき'], ['毎年', 'まいとし'],
  ]);
  const singleKanjiMap = new Map([
    ['後', 'あと'], ['前', 'まえ'], ['中', 'なか'], ['上', 'うえ'], ['下', 'した'],
    ['人', 'ひと'], ['方', 'かた'], ['物', 'もの'], ['事', 'こと'], ['所', 'ところ'],
    ['時', 'とき'], ['日', 'ひ'], ['年', 'とし'], ['月', 'つき'], ['何', 'なに'],
    ['私', 'わたし'], ['彼', 'かれ'], ['今', 'いま'], ['家', 'いえ'], ['店', 'みせ'],
    ['道', 'みち'], ['話', 'はなし'], ['声', 'こえ'], ['手', 'て'], ['目', 'め'],
    ['心', 'こころ'], ['力', 'ちから'], ['体', 'からだ'], ['顔', 'かお'], ['頭', 'あたま'],
    ['水', 'みず'], ['火', 'ひ'], ['木', 'き'], ['金', 'かね'], ['花', 'はな'],
    ['山', 'やま'], ['川', 'かわ'], ['海', 'うみ'], ['空', 'そら'], ['雨', 'あめ'],
    ['風', 'かぜ'], ['雪', 'ゆき'], ['春', 'はる'], ['夏', 'なつ'], ['秋', 'あき'], ['冬', 'ふゆ'],
    ['朝', 'あさ'], ['昼', 'ひる'], ['夜', 'よる'], ['町', 'まち'], ['国', 'くに'],
    ['車', 'くるま'], ['駅', 'えき'], ['本', 'ほん'], ['紙', 'かみ'],
    ['犬', 'いぬ'], ['猫', 'ねこ'], ['鳥', 'とり'], ['魚', 'さかな'], ['肉', 'にく'],
    ['色', 'いろ'], ['音', 'おと'], ['光', 'ひかり'], ['星', 'ほし'], ['子', 'こ'], ['絵', 'え'],
  ]);
  const mixedWordMap = new Map();    // Kanji+kana words & conjugated stems: { key -> rubyText }

  const pureKanjiRe = /^[\u4e00-\u9faf々]{2,6}$/;
  const singleKanjiRe = /^[\u4e00-\u9faf]$/;
  const pureHiraRe = /^[\u3041-\u3096ー]+$/;
  const hasKanjiRe = /[\u4e00-\u9faf]/;

  // Convert (kanjiWord, fullKana) into minimal ruby by stripping shared prefix/suffix kana
  // e.g. ("太い", "ふとい") -> "{太|ふと}い", ("書きます", "かきます") -> "{書|か}きます", ("絵はがき", "えはがき") -> "{絵|え}はがき"
  function makeWordRuby(kWord, kana) {
    let pre = 0;
    while (pre < kWord.length && pre < kana.length && kWord[pre] === kana[pre]) pre++;
    let suf = 0;
    while (
      suf < kWord.length - pre &&
      suf < kana.length - pre &&
      kWord[kWord.length - 1 - suf] === kana[kana.length - 1 - suf]
    ) {
      suf++;
    }
    const kCore = kWord.slice(pre, kWord.length - suf);
    const rCore = kana.slice(pre, kana.length - suf);
    if (!kCore || !rCore || !hasKanjiRe.test(kCore)) return null;
    if (!/^[\u4e00-\u9faf々]+$/.test(kCore)) return null; // skip multi-split words like 引き出す unless clean
    return {
      prefix: kWord.slice(0, pre),
      kCore,
      rCore,
      suffix: kWord.slice(kWord.length - suf),
      ruby: `${kWord.slice(0, pre)}{${kCore}|${rCore}}${kWord.slice(kWord.length - suf)}`,
    };
  }

  for (const w of sortedVocab) {
    const rawKana = (w[1] || '').trim().split(/[,\/、・()（）\[\]]/)[0].replace(/[～~]/g, '').trim();
    const rawKanji = (w[2] || '').trim().split(/[,\/、・()（）\[\]]/)[0].replace(/[～~]/g, '').trim();
    if (!rawKana || !rawKanji || !pureHiraRe.test(rawKana)) continue;

    if (pureKanjiRe.test(rawKanji)) {
      if (!compoundFuriMap.has(rawKanji)) compoundFuriMap.set(rawKanji, rawKana);
    } else if (singleKanjiRe.test(rawKanji)) {
      if (!singleKanjiMap.has(rawKanji)) singleKanjiMap.set(rawKanji, rawKana);
    } else if (hasKanjiRe.test(rawKanji) && rawKanji.length <= 10) {
      const info = makeWordRuby(rawKanji, rawKana);
      if (!info) continue;
      if (!mixedWordMap.has(rawKanji)) mixedWordMap.set(rawKanji, info.ruby);

      // Register conjugated stems for i-adjectives (大きい -> 大きく, 暗い -> 暗く, 太い -> 太く)
      if (!info.prefix && info.suffix.endsWith('い') && info.suffix.length <= 2) {
        const stemBase = info.kCore + info.suffix.slice(0, -1);
        const rubyBase = `{${info.kCore}|${info.rCore}}${info.suffix.slice(0, -1)}`;
        for (const end of ['く', 'かった', 'くない', 'ければ', 'さ']) {
          const form = stemBase + end;
          if (!mixedWordMap.has(form)) mixedWordMap.set(form, rubyBase + end);
        }
      }

      // Register common conjugated forms for -ます verbs (書きます -> 書いて/書く/書き, 降ります -> 降り/降って/降る, 下がります -> 下がり/下がって)
      if (!info.prefix && info.suffix.endsWith('ます') && info.suffix.length >= 2) {
        const masuStemSuf = info.suffix.slice(0, -2); // e.g. 'き' in 書きます, 'り' in 降ります, 'がり' in 下がります, 'け' in 掛けます
        const kStem = info.kCore + masuStemSuf;
        const rStem = `{${info.kCore}|${info.rCore}}${masuStemSuf}`;
        if (masuStemSuf.length >= 1) {
          if (!mixedWordMap.has(kStem)) mixedWordMap.set(kStem, rStem);
        }
        // Godan te/ta/u/nai forms based on last kana of masuStemSuf
        const last = masuStemSuf.slice(-1);
        const preSuf = masuStemSuf.slice(0, -1);
        const rPre = `{${info.kCore}|${info.rCore}}${preSuf}`;
        const kPre = info.kCore + preSuf;
        const godanMap = {
          'き': ['く', 'け', 'か', 'いて', 'いた'],
          'ぎ': ['ぐ', 'げ', 'が', 'いで', 'いだ'],
          'し': ['す', 'せ', 'さ', 'して', 'した'],
          'ち': ['つ', 'て', 'た', 'って', 'った'],
          'に': ['ぬ', 'ね', 'な', 'んで', 'んだ'],
          'び': ['ぶ', 'べ', 'ば', 'んで', 'んだ'],
          'み': ['む', 'め', 'ま', 'んで', 'んだ'],
          'り': ['る', 'れ', 'ら', 'って', 'った'],
          'い': ['う', 'え', 'わ', 'って', 'った'],
          'け': ['ける', 'けて', 'けた', 'けない'],
          'べ': ['べる', 'べて', 'べた', 'べない'],
          'め': ['める', 'めて', 'めた', 'めない'],
          'れ': ['れる', 'れて', 'れた', 'れない'],
          'で': ['でる', 'でて', 'でた', 'でない'],
          'て': ['てる', 'てて', 'てた', 'てない'],
          'せ': ['せる', 'せて', 'せた', 'せない'],
          'げ': ['げる', 'げて', 'げた', 'げない'],
          'ね': ['ねる', 'ねて', 'ねた', 'ねない'],
          'え': ['える', 'えて', 'えた', 'えない'],
        };
        if (godanMap[last]) {
          for (const end of godanMap[last]) {
            const form = kPre + end;
            if (form.length >= 2 && !mixedWordMap.has(form)) {
              mixedWordMap.set(form, rPre + end);
            }
          }
        }
      }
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
    singleKanjiMap,
    mixedWordMap,
  };
  return cache;
}

// Annotate plain Japanese text (without existing {K|f} markers) with accurate ruby for compounds, verbs/adjs & standalone Kanji, never touching <u>...</u>
function annotatePlainWithRuby(text) {
  if (!text || typeof text !== 'string') return text;
  if (/\{[^|{}]+\|[^|{}]+\}/.test(text)) return text; // already has context ruby
  const { compoundFuriMap, singleKanjiMap, mixedWordMap } = loadStore();
  if (!compoundFuriMap || !compoundFuriMap.size) return text;

  const isKanji = (ch) => /[\u4e00-\u9faf々]/.test(ch);
  const parts = text.split(/(<u>[\s\S]*?<\/u>)/g);

  return parts
    .map((part) => {
      if (part.startsWith('<u>')) return part;
      let out = '';
      let i = 0;
      const n = part.length;
      while (i < n) {
        const ch = part[i];
        // Only try dictionary match when current char is Kanji or starts a known mixed word
        if (isKanji(ch) || (ch === 'お' || ch === 'ご')) {
          let matched = false;
          const maxLen = Math.min(8, n - i);
          for (let len = maxLen; len >= 2; len--) {
            const sub = part.slice(i, i + len);
            if (mixedWordMap.has(sub)) {
              // Avoid splitting in the middle of a longer Kanji compound
              if (i > 0 && isKanji(part[i - 1]) && isKanji(sub[0])) continue;
              out += mixedWordMap.get(sub);
              i += len;
              matched = true;
              break;
            }
            if (compoundFuriMap.has(sub)) {
              out += `{${sub}|${compoundFuriMap.get(sub)}}`;
              i += len;
              matched = true;
              break;
            }
          }
          if (matched) continue;

          // Single standalone Kanji noun (not adjacent to another Kanji!)
          if (isKanji(ch)) {
            const prevK = i > 0 && isKanji(part[i - 1]);
            const nextK = i + 1 < n && isKanji(part[i + 1]);
            if (!prevK && !nextK && singleKanjiMap.has(ch)) {
              out += `{${ch}|${singleKanjiMap.get(ch)}}`;
              i++;
              continue;
            }
          }
        }
        out += ch;
        i++;
      }
      return out;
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

module.exports = { loadStore, loadPastIndex, loadPastLevel, stripExamForClient, annotatePlainWithRuby, normalizeText };
