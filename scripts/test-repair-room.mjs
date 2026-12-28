#!/usr/bin/env node
/* ==========================================================================
   scripts/test-repair-room.mjs — Kiểm thử đơn vị & bảo mật Phòng chữa bài thông minh (OT-CHUA)
   Chạy bằng: node scripts/test-repair-room.mjs
   Dev by Thkc
   ========================================================================== */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { gradeQuiz } from '../js/quiz/grader.js';
import {
  REPAIR_GROUPS,
  formatPointValue,
  getRepairRoomPermissions,
  analyzeRepairResult,
  selectRepairQuestions,
  matchesReviewFilter,
  renderRepairRoomPanel,
} from '../js/quiz/repair-room.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS  ${name}`);
  } catch (err) {
    console.error(`FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

function makeMcq(key, answer = 0, extra = {}) {
  return {
    id: key,
    key,
    part: 1,
    type: 'mcq',
    question: `Câu trắc nghiệm ${key}`,
    options: [
      { index: 0, text: 'A' },
      { index: 1, text: 'B' },
      { index: 2, text: 'C' },
      { index: 3, text: 'D' },
    ],
    answer,
    ...extra,
  };
}

function makeTf(key, answers = [true, false, true, false], extra = {}) {
  const ids = ['a', 'b', 'c', 'd'];
  return {
    id: key,
    key,
    part: 2,
    type: 'truefalse',
    question: `Câu đúng sai ${key}`,
    statements: answers.map((ans, i) => ({
      id: ids[i] || `s${i + 1}`,
      text: `Mệnh đề ${i + 1}`,
      answer: ans,
    })),
    ...extra,
  };
}

function makeShort(key, answer = ['42'], extra = {}) {
  return {
    id: key,
    key,
    part: 3,
    type: 'short',
    question: `Câu trả lời ngắn ${key}`,
    answer,
    ...extra,
  };
}

function buildResult(subjectId, questions, answers, extras = {}) {
  const graded = gradeQuiz(questions, answers, { subjectId });
  return {
    ...graded,
    subjectId,
    subjectName: subjectId === 'toan' ? 'Toán học' : 'Vật lí',
    questions,
    answers,
    ...extras,
  };
}

/* --------------------------------------------------------------------------
   1. Phân tích điểm mất đúng thang chấm, không đếm trùng (đề Toán 10 điểm chuẩn)
   -------------------------------------------------------------------------- */
test('Đề Toán 10đ đủ 3 dạng câu: tách 3 nhóm rời nhau và tổng điểm mất khớp tuyệt đối', () => {
  const questions = [
    // 12 câu MCQ (12 * 0.25 = 3.0đ): 8 đúng, 2 sai (0đ), 2 bỏ trống
    ...Array.from({ length: 8 }, (_, i) => makeMcq(`TOAN-M-OK-${i + 1}`, 0)),
    makeMcq('TOAN-M-WRONG-1', 0),
    makeMcq('TOAN-M-WRONG-2', 1),
    makeMcq('TOAN-M-BLANK-1', 2),
    makeMcq('TOAN-M-BLANK-2', 3),
    // 4 câu Đúng/Sai (4 * 1.0 = 4.0đ):
    // - TF-1: đúng 4/4 (1.0đ, mất 0)
    // - TF-2: đúng 3/4 (0.5đ, partial_tf, mất 0.5)
    // - TF-3: đúng 1/4 (0.1đ, partial_tf, mất 0.9)
    // - TF-4: trả lời 0/4 đúng (0đ, wrong, mất 1.0)
    makeTf('TOAN-TF-1', [true, true, false, false]),
    makeTf('TOAN-TF-2', [true, true, false, false]),
    makeTf('TOAN-TF-3', [true, true, false, false]),
    makeTf('TOAN-TF-4', [true, true, false, false]),
    // 6 câu Trả lời ngắn Toán (6 * 0.5 = 3.0đ): 3 đúng, 2 sai, 1 bỏ trống
    makeShort('TOAN-S-OK-1', ['10']),
    makeShort('TOAN-S-OK-2', ['2,5']),
    makeShort('TOAN-S-OK-3', ['1/2']),
    makeShort('TOAN-S-WRONG-1', ['7']),
    makeShort('TOAN-S-WRONG-2', ['8']),
    makeShort('TOAN-S-BLANK-1', ['9']),
  ];

  const answers = {
    'TOAN-M-OK-1': 0, 'TOAN-M-OK-2': 0, 'TOAN-M-OK-3': 0, 'TOAN-M-OK-4': 0,
    'TOAN-M-OK-5': 0, 'TOAN-M-OK-6': 0, 'TOAN-M-OK-7': 0, 'TOAN-M-OK-8': 0,
    'TOAN-M-WRONG-1': 1,
    'TOAN-M-WRONG-2': 0,
    'TOAN-TF-1': { a: true, b: true, c: false, d: false },
    'TOAN-TF-2': { a: true, b: true, c: false, d: true },  // 3/4 -> +0.5, mất 0.5
    'TOAN-TF-3': { a: true, b: false, c: true, d: true },  // 1/4 -> +0.1, mất 0.9
    'TOAN-TF-4': { a: false, b: false, c: true, d: true }, // 0/4 -> +0, mất 1.0
    'TOAN-S-OK-1': '10',
    'TOAN-S-OK-2': '2.5',
    'TOAN-S-OK-3': '0,5',
    'TOAN-S-WRONG-1': '99',
    'TOAN-S-WRONG-2': '0',
  };

  const result = buildResult('toan', questions, answers);
  const analysis = analyzeRepairResult(result);

  assert.equal(analysis.accessible, true);
  assert.equal(analysis.totalQuestions, 22);
  assert.equal(analysis.totalMaxPoints, 10);
  assert.equal(analysis.isTenPointRawScale, true);

  // Kiểm tra từng nhóm rời nhau
  // wrong: 2 MCQ (0.5) + 1 TF 0/4 (1.0) + 2 Short (1.0) = 5 câu, mất 2.5đ
  assert.equal(analysis.groups.wrong.count, 5);
  assert.equal(analysis.groups.wrong.lostPoints, 2.5);

  // partial_tf: TF-2 (mất 0.5) + TF-3 (mất 0.9) = 2 câu, mất 1.4đ, đã giữ 0.6đ
  assert.equal(analysis.groups.partial_tf.count, 2);
  assert.equal(analysis.groups.partial_tf.lostPoints, 1.4);
  assert.equal(analysis.groups.partial_tf.earnedPoints, 0.6);

  // unanswered: 2 MCQ (0.5) + 1 Short (0.5) = 3 câu, mất 1.0đ
  assert.equal(analysis.groups.unanswered.count, 3);
  assert.equal(analysis.groups.unanswered.lostPoints, 1);

  // Không đếm trùng: tổng 3 nhóm rời nhau === all_unmet === tổng mất toàn bài
  const sumCounts = analysis.groups.wrong.count + analysis.groups.partial_tf.count + analysis.groups.unanswered.count;
  const sumLostMilli = analysis.groups.wrong.lostMilli + analysis.groups.partial_tf.lostMilli + analysis.groups.unanswered.lostMilli;
  assert.equal(sumCounts, analysis.groups.all_unmet.count);
  assert.equal(sumCounts, result.wrongIds.length);
  assert.equal(sumLostMilli, analysis.groups.all_unmet.lostMilli);
  assert.equal(sumLostMilli, analysis.totalLostMilli);
  assert.equal(analysis.totalMaxMilli - analysis.totalEarnedMilli, analysis.totalLostMilli);
  assert.equal(analysis.totalLostPoints, 4.9);
  assert.equal(analysis.totalEarnedPoints, 5.1);

  // Khớp grader.js
  assert.equal(analysis.groups.unanswered.count, result.unanswered);
  assert.equal(analysis.groups.partial_tf.count, result.partial);
  assert.equal(analysis.groups.wrong.count, result.wrong - result.partial);
});

/* --------------------------------------------------------------------------
   2. Thang chấm môn khác Toán (Short 0.25đ), câu điểm tùy chỉnh & Đ/S trả lời dở
   -------------------------------------------------------------------------- */
test('Môn Vật lí (Short 0.25đ), điểm tùy chỉnh, Đ/S trả lời dở 2/4 ý và bài không đủ 10đ', () => {
  const questions = [
    makeMcq('LY-1', 0),                                   // 0.25đ - đúng
    makeShort('LY-S1', ['12']),                           // 0.25đ - sai -> mất 0.25
    makeTf('LY-TF-PART', [true, false, true, false]),     // 1.0đ - chỉ chọn a=true, b=false (2/4 đúng -> +0.25, mất 0.75)
    makeTf('LY-TF-BLANK', [true, false, true, false]),    // 1.0đ - không chọn ý nào -> bỏ trống, mất 1.0
    makeMcq('LY-CUSTOM', 2, { points: 2.5 }),             // 2.5đ tùy chỉnh - sai -> mất 2.5
  ];
  const answers = {
    'LY-1': 0,
    'LY-S1': '99',
    'LY-TF-PART': { a: true, b: false },
    'LY-CUSTOM': 0,
  };

  const result = buildResult('vatly', questions, answers);
  const analysis = analyzeRepairResult(result);

  assert.equal(analysis.totalMaxPoints, 5);
  assert.equal(analysis.isTenPointRawScale, false);
  assert.equal(analysis.totalEarnedPoints, 0.5);
  assert.equal(analysis.totalLostPoints, 4.5);
  assert.equal(analysis.scale10Earned, 1);
  assert.equal(analysis.scale10Lost, 9);

  assert.equal(analysis.groups.wrong.count, 2);        // LY-S1 (0.25) + LY-CUSTOM (2.5) = 2.75
  assert.equal(analysis.groups.wrong.lostPoints, 2.75);
  assert.equal(analysis.groups.partial_tf.count, 1);   // LY-TF-PART (0.75)
  assert.equal(analysis.groups.partial_tf.lostPoints, 0.75);
  assert.equal(analysis.groups.unanswered.count, 1);   // LY-TF-BLANK (1.0)
  assert.equal(analysis.groups.unanswered.lostPoints, 1);

  assert.equal(
    analysis.groups.wrong.lostMilli + analysis.groups.partial_tf.lostMilli + analysis.groups.unanswered.lostMilli,
    analysis.totalLostMilli
  );
});

/* --------------------------------------------------------------------------
   3. Ưu tiên câu tự tin nhưng sai theo dữ liệu thực & KHÔNG suy đoán khi thiếu
   -------------------------------------------------------------------------- */
test('Ưu tiên certainty="sure" nhưng sai lên đầu, bảo toàn thứ tự gốc và không đếm trùng', () => {
  const questions = [
    makeMcq('Q1-OK-SURE', 0),
    makeMcq('Q2-WRONG-UNSURE', 0),
    makeMcq('Q3-WRONG-SURE', 0),
    makeTf('Q4-TF-PARTIAL-GUESS', [true, true, false, false]),
    makeTf('Q5-TF-PARTIAL-SURE', [true, true, false, false]),
    makeMcq('Q6-BLANK-SURE', 0),
    makeShort('Q7-SHORT-WRONG-SURE', ['5']),
  ];
  const answers = {
    'Q1-OK-SURE': 0,
    'Q2-WRONG-UNSURE': 1,
    'Q3-WRONG-SURE': 2,
    'Q4-TF-PARTIAL-GUESS': { a: true, b: true, c: true, d: true }, // 2/4 -> +0.25, mất 0.75
    'Q5-TF-PARTIAL-SURE': { a: true, b: true, c: false, d: true }, // 3/4 -> +0.5, mất 0.5
    'Q7-SHORT-WRONG-SURE': '9',
  };
  const certainty = {
    'Q1-OK-SURE': 'sure',           // đúng -> không tính tự tin sai
    'Q2-WRONG-UNSURE': 'unsure',    // phân vân -> không ưu tiên
    'Q3-WRONG-SURE': 'sure',        // sai + chắc chắn -> ƯU TIÊN
    'Q4-TF-PARTIAL-GUESS': 'guess', // đoán -> không ưu tiên
    'Q5-TF-PARTIAL-SURE': 'sure',   // Đ/S chưa trọn + chắc chắn -> ƯU TIÊN
    'Q6-BLANK-SURE': 'sure',        // bỏ trống -> không tính tự tin sai
    'Q7-SHORT-WRONG-SURE': 'sure',  // sai + chắc chắn -> ƯU TIÊN
  };

  const result = buildResult('toan', questions, answers, { certainty });
  const analysis = analyzeRepairResult(result);

  assert.equal(analysis.hasCertaintyData, true);
  assert.equal(analysis.confidentWrongCount, 3);
  assert.equal(analysis.groups.confident_wrong.isSubset, true);
  assert.deepEqual(analysis.groups.confident_wrong.keys, ['Q3-WRONG-SURE', 'Q5-TF-PARTIAL-SURE', 'Q7-SHORT-WRONG-SURE']);
  // Điểm mất của tập con tự tin sai = 0.25 + 0.5 + 0.5 = 1.25 (không cộng vào tổng mất 2.75!)
  assert.equal(analysis.confidentWrongLostPoints, 1.25);
  assert.equal(
    analysis.groups.wrong.lostMilli + analysis.groups.partial_tf.lostMilli + analysis.groups.unanswered.lostMilli,
    analysis.totalLostMilli
  );

  // Luyện tất cả chưa đạt với ưu tiên tự tin sai
  const allPrio = selectRepairQuestions(analysis, REPAIR_GROUPS.ALL_UNMET, { prioritizeConfidentWrong: true });
  assert.equal(allPrio.hasCertaintyPriority, true);
  assert.equal(allPrio.prioritizedCount, 3);
  assert.deepEqual(allPrio.keys, [
    'Q3-WRONG-SURE', 'Q5-TF-PARTIAL-SURE', 'Q7-SHORT-WRONG-SURE',
    'Q2-WRONG-UNSURE', 'Q4-TF-PARTIAL-GUESS', 'Q6-BLANK-SURE',
  ]);

  // Tắt ưu tiên -> giữ nguyên thứ tự gốc
  const allNoPrio = selectRepairQuestions(analysis, REPAIR_GROUPS.ALL_UNMET, { prioritizeConfidentWrong: false });
  assert.equal(allNoPrio.hasCertaintyPriority, false);
  assert.deepEqual(allNoPrio.keys, [
    'Q2-WRONG-UNSURE', 'Q3-WRONG-SURE', 'Q4-TF-PARTIAL-GUESS',
    'Q5-TF-PARTIAL-SURE', 'Q6-BLANK-SURE', 'Q7-SHORT-WRONG-SURE',
  ]);

  // Luyện riêng Đ/S chưa trọn điểm -> đưa Q5 lên trước Q4
  const tfPrio = selectRepairQuestions(analysis, REPAIR_GROUPS.PARTIAL_TF, { prioritizeConfidentWrong: true });
  assert.deepEqual(tfPrio.keys, ['Q5-TF-PARTIAL-SURE', 'Q4-TF-PARTIAL-GUESS']);

  // Luyện riêng bỏ trống -> không có câu tự tin sai
  const blankSel = selectRepairQuestions(analysis, REPAIR_GROUPS.UNANSWERED, { prioritizeConfidentWrong: true });
  assert.deepEqual(blankSel.keys, ['Q6-BLANK-SURE']);
  assert.equal(blankSel.hasCertaintyPriority, false);
});

test('Thiếu dữ liệu certainty: không suy đoán, giữ nguyên thứ tự gốc', () => {
  const questions = [makeMcq('A1', 0), makeMcq('A2', 1), makeShort('A3', ['3'])];
  const answers = { A1: 1, A2: 0 };
  const result = buildResult('hoahoc', questions, answers, {
    timePerQuestion: { A1: 2, A2: 1 }, // thời gian nhanh nhưng KHÔNG được suy đoán là tự tin!
    certainty: undefined,
  });

  const analysis = analyzeRepairResult(result);
  assert.equal(analysis.hasCertaintyData, false);
  assert.equal(analysis.confidentWrongCount, 0);

  const sel = selectRepairQuestions(analysis, REPAIR_GROUPS.ALL_UNMET, { prioritizeConfidentWrong: true });
  assert.equal(sel.hasCertaintyPriority, false);
  assert.equal(sel.prioritizedCount, 0);
  assert.deepEqual(sel.keys, ['A1', 'A2', 'A3']);
});

/* --------------------------------------------------------------------------
   4. Bảo mật đề, quyền xem đáp án, CBT, Lộ trình 9+, không lộ bài chưa công bố
   -------------------------------------------------------------------------- */
test('Ma trận quyền & bảo mật: không lộ đề chưa công bố, khóa retake, bảo toàn CBT & 9+', () => {
  const questions = [makeMcq('S1', 0), makeMcq('S2', 1)];
  const answers = { S1: 1 };

  // 4a. Tự luyện bình thường -> xem + làm lại OK
  const practice = buildResult('toan', questions, answers);
  assert.deepEqual(
    { v: getRepairRoomPermissions(practice).canViewAnalysis, r: getRepairRoomPermissions(practice).canRetake },
    { v: true, r: true }
  );

  // 4b. CBT -> xem + làm lại OK
  const cbt = buildResult('toan', questions, answers, { cbtMode: true });
  assert.equal(getRepairRoomPermissions(cbt).canViewAnalysis, true);
  assert.equal(getRepairRoomPermissions(cbt).canRetake, true);

  // 4c. Lộ trình 9+ -> chỉ xem phân tích, KHÔNG làm lại để giữ nguyên tiến độ 9+
  const lt9 = buildResult('toan', questions, answers, { roadmapId: 'lt9_w1_s1' });
  const lt9Analysis = analyzeRepairResult(lt9);
  assert.equal(lt9Analysis.accessible, true);
  assert.equal(lt9Analysis.permissions.canRetake, false);
  assert.equal(selectRepairQuestions(lt9Analysis, REPAIR_GROUPS.ALL_UNMET).blocked, true);

  // 4d. Đề chưa công bố (deferredGrading = true) -> chặn hoàn toàn, không lộ số liệu
  const deferred = buildResult('toan', questions, answers, { assignmentId: 'EX01', deferredGrading: true });
  const defAnalysis = analyzeRepairResult(deferred);
  assert.equal(defAnalysis.accessible, false);
  assert.equal(defAnalysis.items.length, 0);
  assert.equal(defAnalysis.totalLostMilli, 0);
  assert.equal(selectRepairQuestions(defAnalysis, REPAIR_GROUPS.WRONG).blocked, true);

  // 4e. Đề lớp đã cắt đáp án (stripped) dù thiếu cờ deferredGrading -> chặn hoàn toàn
  const stripped = {
    subjectId: 'toan',
    assignmentId: 'EX02',
    questions: [{ id: 'X1', key: 'X1', type: 'mcq', options: [{ index: 0, text: 'A' }] }],
    answers: { X1: 0 },
  };
  assert.equal(analyzeRepairResult(stripped).accessible, false);

  // 4f. Đề lớp mở điểm nhưng KHÓA đáp án (answerVisibility='after_release', chưa release) -> CHẶN để không lộ câu sai
  const ansLocked = buildResult('toan', questions, answers, {
    assignmentId: 'EX03',
    scoreVisibility: 'immediate',
    answerVisibility: 'after_release',
    resultsReleased: false,
  });
  assert.equal(analyzeRepairResult(ansLocked).accessible, false);

  // 4g. Đề lớp answerVisibility='never' -> CHẶN kể cả đã release
  const ansNever = buildResult('toan', questions, answers, {
    assignmentId: 'EX04',
    scoreVisibility: 'immediate',
    answerVisibility: 'never',
    resultsReleased: true,
  });
  assert.equal(analyzeRepairResult(ansNever).accessible, false);

  // 4h. Đề lớp ẩn điểm (scoreVisibility='after_release', chưa release) -> CHẶN để không lộ điểm mất
  const scoreLocked = buildResult('toan', questions, answers, {
    assignmentId: 'EX05',
    scoreVisibility: 'after_release',
    answerVisibility: 'immediate',
    resultsReleased: false,
  });
  assert.equal(analyzeRepairResult(scoreLocked).accessible, false);

  // 4i. Đề lớp đã công bố nhưng allowRetake=false -> xem phân tích OK, CHẶN luyện lại
  const noRetake = buildResult('toan', questions, answers, {
    assignmentId: 'EX06',
    scoreVisibility: 'after_release',
    answerVisibility: 'after_release',
    resultsReleased: true,
    allowRetake: false,
  });
  const noRetakeAnalysis = analyzeRepairResult(noRetake);
  assert.equal(noRetakeAnalysis.accessible, true);
  assert.equal(noRetakeAnalysis.permissions.canRetake, false);
  assert.equal(selectRepairQuestions(noRetakeAnalysis, REPAIR_GROUPS.WRONG).blocked, true);

  // 4j. Đề lớp đã công bố và cho làm lại -> xem + luyện lại OK
  const releasedOk = buildResult('toan', questions, answers, {
    assignmentId: 'EX07',
    scoreVisibility: 'after_release',
    answerVisibility: 'after_release',
    resultsReleased: true,
    allowRetake: true,
  });
  const relAnalysis = analyzeRepairResult(releasedOk);
  assert.equal(relAnalysis.accessible, true);
  assert.equal(relAnalysis.permissions.canRetake, true);
  assert.equal(selectRepairQuestions(relAnalysis, REPAIR_GROUPS.ALL_UNMET).questions.length, 2);
});

/* --------------------------------------------------------------------------
   5. Trùng khóa câu hỏi, lọc xem lại & render DOM giả lập
   -------------------------------------------------------------------------- */
test('Khử xung đột khóa trùng & lọc xem lại matchesReviewFilter chính xác', () => {
  const q1 = makeMcq('DUP', 0);
  const q2 = makeMcq('DUP', 1);
  const result = buildResult('toan', [q1, q2], { DUP: 0 });
  const analysis = analyzeRepairResult(result);

  assert.equal(analysis.totalQuestions, 2);
  assert.equal(analysis.correctCount, 1);
  assert.equal(analysis.groups.wrong.count, 1);
  assert.equal(analysis.totalLostPoints, 0.25);

  assert.equal(matchesReviewFilter({ group: 'wrong', isConfidentWrong: true }, 'all'), true);
  assert.equal(matchesReviewFilter({ group: 'correct', isConfidentWrong: false }, REPAIR_GROUPS.ALL_UNMET), false);
  assert.equal(matchesReviewFilter({ group: 'partial_tf', isConfidentWrong: false }, REPAIR_GROUPS.PARTIAL_TF), true);
  assert.equal(matchesReviewFilter({ group: 'partial_tf', isConfidentWrong: false }, REPAIR_GROUPS.WRONG), false);
  assert.equal(matchesReviewFilter({ group: 'unanswered', isConfidentWrong: false }, REPAIR_GROUPS.CONFIDENT_WRONG), false);
  assert.equal(formatPointValue(1.25), '1,25');
});

test('Render DOM giả lập: ẩn sạch khi bị khóa, hiện đủ UI tiếng Việt khi mở', () => {
  function createMockContainer() {
    return {
      hidden: false,
      innerHTML: 'old-leak',
      querySelectorAll() { return []; },
      querySelector() { return null; },
    };
  }

  // Khi bị khóa -> ẩn & xóa sạch HTML cũ (không rò rỉ dữ liệu)
  const lockedEl = createMockContainer();
  const lockedRes = buildResult('toan', [makeMcq('L1', 0)], { L1: 1 }, {
    assignmentId: 'LOCK1',
    answerVisibility: 'after_release',
    resultsReleased: false,
  });
  renderRepairRoomPanel(lockedEl, lockedRes);
  assert.equal(lockedEl.hidden, true);
  assert.equal(lockedEl.innerHTML, '');

  // Khi đạt trọn điểm 100% -> hiện thông báo đạt trọn điểm
  const perfectEl = createMockContainer();
  const perfectRes = buildResult('toan', [makeMcq('P1', 0)], { P1: 0 });
  renderRepairRoomPanel(perfectEl, perfectRes);
  assert.equal(perfectEl.hidden, false);
  assert.match(perfectEl.innerHTML, /Đạt trọn 0,25 điểm/);

  // Khi có câu sai/bỏ trống/ĐS chưa trọn + thiếu certainty -> thông báo không suy đoán
  const activeEl = createMockContainer();
  const mixedRes = buildResult(
    'toan',
    [makeMcq('M1', 0), makeTf('T1', [true, true, false, false]), makeShort('S1', ['5'])],
    { M1: 1, T1: { a: true, b: true, c: false, d: true } }
  );
  renderRepairRoomPanel(activeEl, mixedRes);
  assert.equal(activeEl.hidden, false);
  assert.match(activeEl.innerHTML, /Phòng chữa bài thông minh/);
  assert.match(activeEl.innerHTML, /không suy đoán ưu tiên/);
  assert.match(activeEl.innerHTML, /0,25 \+ 0,5 \+ 0,5 = 1,25 điểm/);
});

/* --------------------------------------------------------------------------
   6. Kiểm tra tĩnh tích hợp tệp nguồn (SW cache, CSS biến màu, bảo toàn luồng cũ)
   -------------------------------------------------------------------------- */
test('Kiểm tra tĩnh tích hợp: SW precache + bump cache, CSS không màu cứng, controller giữ nguyên luồng cũ', () => {
  const sw = fs.readFileSync(path.join(rootDir, 'service-worker.js'), 'utf8');
  assert.match(sw, /'\.\/js\/quiz\/repair-room\.js'/);
  assert.match(sw, /CACHE_VERSION\s*=\s*'thkc-quiz-v5\.12\.2'/);

  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  assert.match(html, /id="result-repair-room"/);
  assert.match(html, /id="result-review-filter-bar"/);

  const css = fs.readFileSync(path.join(rootDir, 'css/quiz.css'), 'utf8');
  const repairSection = css.slice(css.indexOf('PHÒNG CHỮA BÀI THÔNG MINH'));
  assert.ok(repairSection.length > 200, 'Thiếu CSS Phòng chữa bài thông minh');
  assert.equal(/#[0-9a-fA-F]{3,8}\b|rgba?\(/i.test(repairSection), false, 'CSS Phòng chữa bài không được hardcode màu');

  const ctrl = fs.readFileSync(path.join(rootDir, 'js/quiz/controller.js'), 'utf8');
  assert.match(ctrl, /renderRepairRoomPanel/);
  assert.match(ctrl, /startRepairPractice/);
  assert.match(ctrl, /allowSelectiveHarvest:\s*last\.allowSelectiveHarvest !== false/);
  assert.match(ctrl, /preserveQuestionOrder:\s*selection\.hasCertaintyPriority/);
  assert.match(ctrl, /renderCbtResultBanner/);
  assert.match(ctrl, /lt9-submit/);
  assert.match(ctrl, /saveDetailedAttempt/);
  assert.match(ctrl, /ingestQuizResultToSrs/);
});

if (!process.exitCode) {
  console.log(`\nALL PASS (${passed} tests)`);
}
