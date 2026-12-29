const { loadStore, loadPastLevel, loadMockLevel } = require('./_lib/store');
const { checkRateLimit, decryptToken, sendJson, readJsonBody } = require('./_lib/security');

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  // Generous rate limit for instant practice mode (450 checks / 5 min per IP)
  const rl = checkRateLimit(req, 'check', 450, 5 * 60 * 1000);
  if (!rl.allowed) {
    return sendJson(
      res,
      429,
      { error: `Bạn kiểm tra đáp án quá nhanh. Vui lòng đợi ${rl.retryAfterSec} giây.` },
      { 'Retry-After': rl.retryAfterSec }
    );
  }

  const body = await readJsonBody(req);
  const qNum = parseInt(body.number, 10);
  const choice = parseInt(body.choice, 10);
  if (isNaN(qNum) || isNaN(choice)) {
    return sendJson(res, 400, { error: 'Thiếu số câu hỏi hoặc đáp án chọn.' });
  }

  // Case 1: Preset, Past, or Pro Mock exam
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
      return sendJson(res, 404, { error: 'Không tìm thấy đề thi.' });
    }
    const exam = list[index];
    for (const sec of exam.sections) {
      for (const m of sec.mondai) {
        for (const q of m.questions) {
          if (q.number === qNum) {
            return sendJson(res, 200, {
              number: q.number,
              correct_index: q.answer_index,
              is_correct: choice === q.answer_index,
              explanation_vi: q.explanation_vi || '',
              passage_vi: q.passage_vi || '',
              script_ja: q.script_ja || '',
            });
          }
        }
      }
    }
    return sendJson(res, 404, { error: 'Không tìm thấy câu hỏi.' });
  }

  // Case 2: Random exam (AES-256-GCM sessionToken)
  if (body.type === 'random') {
    const session = decryptToken(body.sessionToken);
    if (!session || !Array.isArray(session.items)) {
      return sendJson(res, 400, { error: 'Phiên đề ngẫu nhiên không hợp lệ hoặc đã hết hạn.' });
    }
    const item = session.items.find((it) => it.n === qNum);
    if (!item) {
      return sendJson(res, 404, { error: 'Không tìm thấy câu hỏi.' });
    }
    return sendJson(res, 200, {
      number: item.n,
      correct_index: item.a,
      is_correct: choice === item.a,
      explanation_vi: item.e || '',
      passage_vi: '',
      script_ja: '',
    });
  }

  return sendJson(res, 400, { error: 'Loại đề không hợp lệ.' });
};
