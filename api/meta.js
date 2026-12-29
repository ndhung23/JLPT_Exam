const { loadStore, loadPastIndex, loadMockIndex } = require('./_lib/store');
const { checkRateLimit, sendJson } = require('./_lib/security');

module.exports = (req, res) => {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  const rl = checkRateLimit(req, 'meta', 60, 5 * 60 * 1000);
  if (!rl.allowed) {
    return sendJson(res, 429, { error: 'Quá nhiều yêu cầu. Vui lòng thử lại sau.' }, { 'Retry-After': rl.retryAfterSec });
  }

  const { exams, vocabBank, grammarBank, kanjiBank } = loadStore();
  const pastIndex = loadPastIndex();
  const mockIndex = loadMockIndex();
  const pastTotal = ['N5', 'N4', 'N3', 'N2', 'N1'].reduce((a, l) => a + (pastIndex[l]?.length || 0), 0);
  const mockTotal = ['N5', 'N4', 'N3', 'N2', 'N1'].reduce((a, l) => a + (mockIndex[l]?.length || 0), 0);
  const presetTotal = exams.N5.length + exams.N4.length + exams.N3.length + exams.N2.length + exams.N1.length;
  const countByLvl = (arr, getLvl) => {
    const out = { N5: 0, N4: 0, N3: 0, N2: 0, N1: 0 };
    for (const x of arr) {
      const l = getLvl(x);
      if (out[l] !== undefined) out[l]++;
    }
    return out;
  };
  const lessonMetaCfg = {
    N5: { label: 'Bài', min: 1, max: 25 },
    N4: { label: 'Bài', min: 26, max: 50 },
    N3: { label: 'Phần', min: 1, max: 20 },
    N2: { label: 'Phần', min: 1, max: 20 },
    N1: { label: 'Chương', min: 1, max: 22 },
  };
  const lessonRanges = {};
  for (const [lvl, cfg] of Object.entries(lessonMetaCfg)) {
    const vocabCounts = {};
    const grammarCounts = {};
    for (const w of vocabBank) {
      if (w[0] === lvl && typeof w[7] === 'number') {
        vocabCounts[w[7]] = (vocabCounts[w[7]] || 0) + 1;
      }
    }
    for (const g of grammarBank) {
      if (g[0] === lvl && typeof g[6] === 'number') {
        grammarCounts[g[6]] = (grammarCounts[g[6]] || 0) + 1;
      }
    }
    lessonRanges[lvl] = { ...cfg, vocabCounts, grammarCounts };
  }
  const summarize = (list) =>
    list.map((ex, index) => ({
      index,
      exam_id: ex.exam_id,
      title: ex.title,
      level: ex.level,
      time_limit_minutes: ex.time_limit_minutes,
      question_count: ex.sections.reduce(
        (acc, s) => acc + s.mondai.reduce((a2, m) => a2 + m.questions.length, 0),
        0
      ),
    }));

  return sendJson(res, 200, {
    exams: {
      N5: summarize(exams.N5),
      N4: summarize(exams.N4),
      N3: summarize(exams.N3),
      N2: summarize(exams.N2),
      N1: summarize(exams.N1),
    },
    pastExams: pastIndex,
    mockExams: mockIndex,
    lessonRanges,
    stats: {
      vocab_total: vocabBank.length,
      grammar_total: grammarBank.length,
      kanji_total: kanjiBank.length,
      vocab_by_level: countByLvl(vocabBank, (w) => w[0]),
      grammar_by_level: countByLvl(grammarBank, (g) => g[0]),
      kanji_by_level: countByLvl(kanjiBank, (k) => k.level),
      n5_exams: exams.N5.length,
      n4_exams: exams.N4.length,
      n3_exams: exams.N3.length,
      n2_exams: exams.N2.length,
      n1_exams: exams.N1.length,
      preset_exams_total: presetTotal,
      past_exams_total: pastTotal,
      mock_exams_total: mockTotal,
      total_exams: presetTotal + pastTotal + mockTotal,
    },
  });
};
