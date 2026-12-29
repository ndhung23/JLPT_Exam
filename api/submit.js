const { loadStore, loadPastLevel, loadMockLevel } = require('./_lib/store');
const { checkRateLimit, decryptToken, sendJson, readJsonBody } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  const rl = checkRateLimit(req, 'submit', 20, 5 * 60 * 1000);
  if (!rl.allowed) {
    return sendJson(
      res,
      429,
      { error: `Quá nhiều lượt nộp bài. Vui lòng đợi ${rl.retryAfterSec} giây.` },
      { 'Retry-After': rl.retryAfterSec }
    );
  }

  const body = await readJsonBody(req);
  const userAnswers = body.answers && typeof body.answers === 'object' ? body.answers : {};

  // Case 1: Preset Exam, Past Exam, or Pro Mock Exam (N5 -> N1)
  if (body.type === 'preset' || body.type === 'past' || body.type === 'mock') {
    const level = String(body.level || '').toUpperCase();
    const index = parseInt(body.index, 10);
    let list = null;
    if (body.type === 'past') {
      list = loadPastLevel(level);
    } else if (body.type === 'mock') {
      list = loadMockLevel(level);
    } else {
      const { exams } = loadStore();
      list = exams[level];
    }
    if (!list || isNaN(index) || index < 0 || index >= list.length) {
      return sendJson(res, 404, { error: 'Không tìm thấy đề thi để chấm điểm.' });
    }
    const exam = list[index];
    let correctTotal = 0;
    let totalQuestions = 0;
    const sectionScores = [];
    const details = {};       // number -> { correct_index, is_correct, explanation_vi, passage_vi, script_ja }
    const mondaiPassagesVi = {}; // mondaiId -> passage_vi

    for (const sec of exam.sections) {
      let sCorrect = 0;
      let sTotal = 0;
      for (const m of sec.mondai) {
        if (m.passage_vi) mondaiPassagesVi[m.id] = m.passage_vi;
        for (const q of m.questions) {
          sTotal++;
          totalQuestions++;
          const chosen = userAnswers[String(q.number)];
          const ok = typeof chosen === 'number' && chosen === q.answer_index;
          if (ok) {
            sCorrect++;
            correctTotal++;
          }
          details[String(q.number)] = {
            correct_index: q.answer_index,
            is_correct: ok,
            explanation_vi: q.explanation_vi || '',
            passage_vi: q.passage_vi || '',
            script_ja: q.script_ja || '',
          };
        }
      }
      sectionScores.push({ id: sec.id, name: sec.name, correct: sCorrect, total: sTotal });
    }

    const pct = totalQuestions ? Math.round((correctTotal / totalQuestions) * 100) : 0;
    const passThreshold = exam.pass_score_percent || 60;
    return sendJson(res, 200, {
      exam_id: exam.exam_id,
      correct_total: correctTotal,
      total_questions: totalQuestions,
      percent: pct,
      pass_score_percent: passThreshold,
      passed: pct >= passThreshold,
      section_scores: sectionScores,
      details,
      mondai_passages_vi: mondaiPassagesVi,
    });
  }

  // Case 2: Random Exam (decrypt AES-256-GCM sessionToken)
  if (body.type === 'random') {
    const session = decryptToken(body.sessionToken);
    if (!session || !Array.isArray(session.items)) {
      return sendJson(res, 400, { error: 'Phiên đề ngẫu nhiên không hợp lệ hoặc đã hết hạn (3 giờ).' });
    }
    let correctTotal = 0;
    const secMap = {};
    const details = {};
    for (const it of session.items) {
      if (!secMap[it.s]) secMap[it.s] = { id: it.s, name: it.sn, correct: 0, total: 0 };
      secMap[it.s].total++;
      const chosen = userAnswers[String(it.n)];
      const ok = typeof chosen === 'number' && chosen === it.a;
      if (ok) {
        correctTotal++;
        secMap[it.s].correct++;
      }
      details[String(it.n)] = {
        correct_index: it.a,
        is_correct: ok,
        explanation_vi: it.e || '',
        passage_vi: '',
      };
    }
    const totalQuestions = session.items.length;
    const pct = totalQuestions ? Math.round((correctTotal / totalQuestions) * 100) : 0;
    const passThreshold = session.pass_score_percent || 60;
    return sendJson(res, 200, {
      exam_id: 'RANDOM',
      correct_total: correctTotal,
      total_questions: totalQuestions,
      percent: pct,
      pass_score_percent: passThreshold,
      passed: pct >= passThreshold,
      section_scores: Object.values(secMap),
      details,
      mondai_passages_vi: {},
    });
  }

  return sendJson(res, 400, { error: 'Loại bài nộp không hợp lệ.' });
};
