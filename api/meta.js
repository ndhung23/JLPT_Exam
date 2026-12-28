const { loadStore, loadPastIndex } = require('./_lib/store');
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
  const pastTotal = ['N5', 'N4', 'N3', 'N2', 'N1'].reduce((a, l) => a + (pastIndex[l]?.length || 0), 0);
  const presetTotal = exams.N5.length + exams.N4.length + exams.N3.length + exams.N2.length + exams.N1.length;
  const countByLvl = (arr, getLvl) => {
    const out = { N5: 0, N4: 0, N3: 0, N2: 0, N1: 0 };
    for (const x of arr) {
      const l = getLvl(x);
      if (out[l] !== undefined) out[l]++;
    }
    return out;
  };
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
      total_exams: presetTotal + pastTotal,
    },
  });
};
