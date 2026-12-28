const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');

let cache = null;

function loadStore() {
  if (cache) return cache;
  const loadJson = (fn) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, fn), 'utf8'));
  cache = {
    exams: {
      N5: loadJson('exams_n5.json'),
      N4: loadJson('exams_n4.json'),
      N3: loadJson('exams_n3.json'),
      N2: loadJson('exams_n2.json'),
      N1: loadJson('exams_n1.json'),
    },
    vocabBank: loadJson('vocab_bank.json'),
    grammarBank: loadJson('grammar_bank.json'),
  };
  return cache;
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
      mondai: sec.mondai.map((m) => ({
        id: m.id,
        title: m.title,
        instruction_vi: m.instruction_vi || '',
        passage: m.passage || undefined,
        // NOTE: passage_vi intentionally omitted until graded!
        questions: m.questions.map((q) => ({
          number: q.number,
          prompt: q.prompt,
          passage: q.passage || undefined,
          options: q.options,
          // NOTE: answer_index & explanation_vi & passage_vi intentionally omitted!
        })),
      })),
    })),
  };
}

module.exports = { loadStore, stripExamForClient };
