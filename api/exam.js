const { loadStore, loadPastLevel, loadMockLevel, stripExamForClient } = require('./_lib/store');
const { checkRateLimit, sendJson } = require('./_lib/security');

module.exports = (req, res) => {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed' });
  }
  // Strict rate limit: max 25 exam fetches per 5 minutes per IP
  const rl = checkRateLimit(req, 'exam', 25, 5 * 60 * 1000);
  if (!rl.allowed) {
    return sendJson(
      res,
      429,
      { error: `Bạn yêu cầu đề quá nhanh. Vui lòng đợi ${rl.retryAfterSec} giây.` },
      { 'Retry-After': rl.retryAfterSec }
    );
  }

  const url = new URL(req.url, 'http://localhost');
  const source = (url.searchParams.get('source') || 'preset').toLowerCase();
  const level = (url.searchParams.get('level') || '').toUpperCase();
  const index = parseInt(url.searchParams.get('index') || '0', 10);

  let list = null;
  if (source === 'past') {
    list = loadPastLevel(level);
  } else if (source === 'mock') {
    list = loadMockLevel(level);
  } else {
    const { exams } = loadStore();
    list = exams[level];
  }

  if (!list || isNaN(index) || index < 0 || index >= list.length) {
    return sendJson(res, 404, { error: 'Không tìm thấy đề thi yêu cầu.' });
  }

  return sendJson(res, 200, {
    exam: stripExamForClient(list[index]),
  });
};
