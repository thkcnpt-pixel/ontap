#!/usr/bin/env node
/**
 * scripts/audit-bank-a00.self-test.mjs
 * Bộ kiểm thử tự động độc lập cho `scripts/audit-bank-a00.mjs` dùng hoàn toàn fixture giả
 * trong thư mục tạm của hệ điều hành (không đọc/sửa ngân hàng thật, không đọc bí mật).
 *
 * Chạy: node scripts/audit-bank-a00.self-test.mjs
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  auditBank,
  assertSafeOutputPath,
  assertSafeReadPath,
  FINDING_CODES,
  formatReportMarkdown,
  formatReportText,
  parseCliArgs,
  parseGeminiJsonl,
  runBuiltInSelfTest,
  STATUS,
} from './audit-bank-a00.mjs';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ✗ ${name}\n    -> ${err?.message || err}`);
  }
}

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function createFixtureWorkspace() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ontap-otqa-suite-'));
  const bankDir = path.join(tmpDir, 'data', 'bank');
  const imgDir = path.join(tmpDir, 'assets', 'images', 'fixture');
  fs.mkdirSync(path.join(bankDir, 'toan'), { recursive: true });
  fs.mkdirSync(path.join(bankDir, 'vatly'), { recursive: true });
  fs.mkdirSync(path.join(bankDir, 'tinhoc'), { recursive: true });
  fs.mkdirSync(path.join(bankDir, 'tienganh'), { recursive: true });
  fs.mkdirSync(imgDir, { recursive: true });

  // Ảnh hợp lệ (> 0 byte) và ảnh rỗng (0 byte)
  fs.writeFileSync(path.join(imgDir, 'graph-ok.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2]));
  fs.writeFileSync(path.join(imgDir, 'empty.png'), Buffer.alloc(0));

  const catalog = {
    version: 1,
    levelSource: 'heuristic-v1',
    total: 15,
    packs: {
      'TOAN-HSDH-NB': { n: 5, p: [3, 1, 1], v: 'fake0001' },
      'VATLY-NHIET-VD': { n: 5, p: [2, 1, 2], v: 'fake0002' },
      'TINHOC-CSDL-TH': { n: 4, p: [3, 1, 0], v: 'fake0003' },
      'TIENGANH-TUVUNG-NB': { n: 1, p: [1, 0, 0], v: 'fake0004' },
    },
  };
  fs.writeFileSync(path.join(tmpDir, 'data', 'catalog.json'), JSON.stringify(catalog), 'utf8');

  const toanPack = {
    packId: 'TOAN-HSDH-NB',
    subject: 'toan',
    topic: 'HSDH',
    level: 'NB',
    questions: [
      // 1. Sạch, sẽ được xác minh khi có JSONL Gemini đủ bằng chứng
      {
        id: 'TOAN-HSDH-NB-900001',
        part: 1,
        type: 'mcq',
        question: 'Tính đạo hàm của hàm số $y = x^3$ tại $x = 1$.',
        image: 'assets/images/fixture/graph-ok.png',
        options: [{ text: '3' }, { text: '1' }, { text: '0' }, { text: '6' }],
        answer: 0,
        explanation: 'Ta có $y\' = 3x^2 \\Rightarrow y\'(1) = 3$. Chọn A.',
      },
      // 2. Khóa MCQ ngoài phạm vi (index = 4 cho 4 phương án)
      {
        id: 'TOAN-HSDH-NB-900002',
        part: 1,
        type: 'mcq',
        question: 'Nghiệm của phương trình $x - 5 = 0$ là?',
        options: [{ text: '2' }, { text: '5' }, { text: '-5' }, { text: '0' }],
        answer: 4,
        explanation: 'Giải được $x = 5$. Chọn B.',
      },
      // 3. Khóa MCQ mâu thuẫn lời giải rõ ràng (answer=0 nhưng lời giải kết luận Chọn C)
      {
        id: 'TOAN-HSDH-NB-900003',
        part: 1,
        type: 'mcq',
        question: 'Giá trị của $\\log_2 8$ bằng bao nhiêu?',
        options: [{ text: '1' }, { text: '2' }, { text: '3' }, { text: '4' }],
        answer: 0,
        explanation: 'Ta có $2^3 = 8$ nên $\\log_2 8 = 3$. Chọn C.',
      },
      // 4. Trả lời ngắn mâu thuẫn khóa vs kết luận lời giải
      {
        id: 'TOAN-HSDH-NB-900004',
        part: 3,
        type: 'short',
        question: 'Một hình vuông cạnh $6\\text{ cm}$ có diện tích bao nhiêu $\\text{cm}^2$?',
        answer: ['24'],
        explanation: 'Diện tích hình vuông là $S = 6^2 = 36\\text{ cm}^2$. Vậy kết quả là 36.',
      },
      // 5. Đúng/Sai: khóa cấp câu answer[1] lệch statements[1].answer, và ý c lời giải ghi chú xung đột đề gốc
      {
        id: 'TOAN-HSDH-NB-900005',
        part: 2,
        type: 'truefalse',
        question: 'Xét hàm số $f(x) = x^2 - 4x + 3$.',
        statements: [
          { id: 'a', text: 'Đỉnh parabol có hoành độ bằng 2.', answer: true, explanation: 'Mệnh đề a đúng.' },
          { id: 'b', text: 'Hàm số đạt cực đại tại $x = 2$.', answer: false, explanation: 'Mệnh đề b sai.' },
          { id: 'c', text: 'Đồ thị cắt trục tung tại điểm $(0; 3)$.', answer: true, explanation: 'Theo bảng đáp án gốc của đề, bám sát bảng đáp án gốc nên chọn Đúng.' },
          { id: 'd', text: 'Phương trình $f(x) = 0$ có hai nghiệm phân biệt.', answer: true, explanation: 'Mệnh đề d đúng.' },
        ],
        answer: [true, true, true, true],
        explanation: 'a) Đúng.\nb) Sai.\nc) Đúng.\nd) Đúng.',
      },
    ],
  };

  const vatlyPack = {
    packId: 'VATLY-NHIET-VD',
    subject: 'vatly',
    topic: 'NHIET',
    level: 'VD',
    questions: [
      // 1. Thiếu hình do nhắc đồ thị trong đề nhưng không có field image
      {
        id: 'VATLY-NHIET-VD-900001',
        part: 1,
        type: 'mcq',
        question: 'Nhiệt độ trong bình biến đổi theo thời gian như đồ thị trong hình bên. Điểm sôi là bao nhiêu?',
        options: [{ text: '50' }, { text: '80' }, { text: '100' }, { text: '120' }],
        answer: 2,
        explanation: 'Nhiệt độ không đổi ở $100^\\circ\\text{C}$. Chọn C.',
      },
      // 2. Thiếu hình do tệp ảnh rỗng 0 byte
      {
        id: 'VATLY-NHIET-VD-900002',
        part: 1,
        type: 'mcq',
        question: 'Quan sát sơ đồ thí nghiệm đo nhiệt nóng chảy riêng.',
        image: 'assets/images/fixture/empty.png',
        options: [{ text: 'Oát kế' }, { text: 'Lực kế' }, { text: 'Tốc kế' }, { text: 'Áp kế' }],
        answer: 0,
        explanation: 'Dùng oát kế đo công suất. Chọn A.',
      },
      // 3 & 4. Cặp câu DÙNG CHUNG ĐOẠN DẪN (không được báo nhầm là trùng nội dung!)
      {
        id: 'VATLY-NHIET-VD-900003',
        part: 3,
        type: 'short',
        question: 'Sử dụng các thông tin sau cho câu 1 và câu 2: Đun $1\\text{ kg}$ nước có nhiệt dung riêng $4200\\text{ J/(kg.K)}$ từ $20^\\circ\\text{C}$ lên $100^\\circ\\text{C}$ bằng bếp có công suất $1000\\text{ W}$. Nhiệt lượng nước thu vào là bao nhiêu kJ?',
        answer: ['336'],
        explanation: 'Ta có $Q = 1 \\cdot 4200 \\cdot 80 = 336000\\text{ J} = 336\\text{ kJ}$. Kết quả là 336.',
      },
      {
        id: 'VATLY-NHIET-VD-900004',
        part: 3,
        type: 'short',
        question: 'Sử dụng các thông tin sau cho câu 1 và câu 2: Đun $1\\text{ kg}$ nước có nhiệt dung riêng $4200\\text{ J/(kg.K)}$ từ $20^\\circ\\text{C}$ lên $100^\\circ\\text{C}$ bằng bếp có công suất $1000\\text{ W}$. Thời gian đun sôi là bao nhiêu giây?',
        answer: ['336'],
        explanation: 'Thời gian đun là $t = Q/P = 336\\text{ s}$. Kết quả là 336.',
      },
      // 5. Đúng/Sai kiểm thử: thiếu khóa boolean ở ý d, và rPb < 0.15 ở ý c
      {
        id: 'VATLY-NHIET-VD-900005',
        part: 2,
        type: 'truefalse',
        question: 'Xét một khối khí lí tưởng biến đổi đẳng nhiệt.',
        statements: [
          { id: 'a', text: 'Nhiệt độ tuyệt đối không đổi.', answer: true },
          { id: 'b', text: 'Áp suất tỉ lệ nghịch với thể tích.', answer: true },
          { id: 'c', text: 'Tích pV phụ thuộc vào tốc độ nén tức thời.', answer: false, empiricalIrt: { a: 1.2, b: 0.4, c: 0.45, rPb: 0.08, sampleSize: 40, source: 'provisional_group' } },
          { id: 'd', text: 'Đường đẳng nhiệt trong hệ tọa độ p-V là hypebol.', answer: 'yes' },
        ],
        explanation: 'a) Đúng.\nb) Đúng.\nc) Sai.\nd) Đúng.',
      },
    ],
  };

  const tinhocPack = {
    packId: 'TINHOC-CSDL-TH',
    subject: 'tinhoc',
    topic: 'CSDL',
    level: 'TH',
    questions: [
      // 1 & 2. Trùng nội dung tuyệt đối NHƯNG KHÁC KHÓA -> DUPLICATE_CONFLICTING_KEY (tạm loại đánh giá)
      {
        id: 'TINHOC-CSDL-TH-900001',
        part: 1,
        type: 'mcq',
        question: 'Trong SQL, mệnh đề nào dùng để lọc bản ghi thỏa mãn điều kiện trước khi gom nhóm?',
        options: [{ text: 'WHERE' }, { text: 'ORDER BY' }, { text: 'GROUP BY' }, { text: 'LIMIT' }],
        answer: 0,
        explanation: 'Mệnh đề WHERE lọc bản ghi theo điều kiện. Chọn A.',
        empiricalIrt: { a: 1.35, b: 0.25, c: 0.25, p: 0.68, rPb: 0.41, sampleSize: 50, source: 'provisional_group' },
      },
      {
        id: 'TINHOC-CSDL-TH-900002',
        part: 1,
        type: 'mcq',
        question: 'Trong SQL, mệnh đề nào dùng để lọc bản ghi thỏa mãn điều kiện trước khi gom nhóm?',
        options: [{ text: 'WHERE' }, { text: 'ORDER BY' }, { text: 'GROUP BY' }, { text: 'LIMIT' }],
        answer: 2,
        explanation: 'Mệnh đề GROUP BY. Chọn C.',
        empiricalIrt: { a: 1.35, b: 0.25, c: 0.25, p: 0.68, rPb: 0.41, sampleSize: 50, source: 'provisional_group' },
      },
      // 3. Hệ số lặp giống hệt 2 câu trên (clusterSize = 3 -> REPEATED_ANOMALOUS_COEFFICIENTS)
      {
        id: 'TINHOC-CSDL-TH-900003',
        part: 1,
        type: 'mcq',
        question: 'Giao thức nào dùng để truyền tải siêu văn bản giữa trình duyệt và máy chủ web?',
        options: [{ text: 'HTTP' }, { text: 'SMTP' }, { text: 'ARP' }, { text: 'ICMP' }],
        answer: 0,
        explanation: 'HTTP là giao thức truyền tải siêu văn bản. Chọn A.',
        empiricalIrt: { a: 1.35, b: 0.25, c: 0.25, p: 0.68, rPb: 0.41, sampleSize: 50, source: 'provisional_group' },
      },
      // 4. Đúng/Sai sạch dùng kiểm tra phiếu tách riêng theo ý (`ID#a`..`ID#d`)
      {
        id: 'TINHOC-CSDL-TH-900004',
        part: 2,
        type: 'truefalse',
        question: 'Xét bảng HOCSINH(MaHS, HoTen, MaLop) trong hệ quản trị CSDL quan hệ.',
        statements: [
          { id: 'a', text: 'MaHS có thể chọn làm khóa chính.', answer: true },
          { id: 'b', text: 'MaLop có thể là khóa ngoài tham chiếu bảng LOP.', answer: true },
          { id: 'c', text: 'Mỗi hàng trong bảng là một bản ghi.', answer: true },
          { id: 'd', text: 'Hai học sinh khác nhau có thể trùng MaHS khi MaHS là khóa chính.', answer: false },
        ],
        answer: [true, true, true, false],
        explanation: 'a) Đúng.\nb) Đúng.\nc) Đúng.\nd) Sai.',
      },
    ],
  };

  // Môn ngoài phạm vi (Tiếng Anh) -> phải bị bỏ qua khi chạy mặc định Toán, Vật lí, Tin học
  const engPack = {
    packId: 'TIENGANH-TUVUNG-NB',
    subject: 'tienganh',
    topic: 'TUVUNG',
    level: 'NB',
    questions: [
      {
        id: 'TIENGANH-TUVUNG-NB-900001',
        part: 1,
        type: 'mcq',
        question: 'Choose the correct word.',
        options: [{ text: 'a' }, { text: 'b' }],
        answer: 99,
      },
    ],
  };

  const toanPath = path.join(bankDir, 'toan', 'HSDH-NB.json');
  const vatlyPath = path.join(bankDir, 'vatly', 'NHIET-VD.json');
  const tinhocPath = path.join(bankDir, 'tinhoc', 'CSDL-TH.json');
  const engPath = path.join(bankDir, 'tienganh', 'TUVUNG-NB.json');

  fs.writeFileSync(toanPath, JSON.stringify(toanPack), 'utf8');
  fs.writeFileSync(vatlyPath, JSON.stringify(vatlyPack), 'utf8');
  fs.writeFileSync(tinhocPath, JSON.stringify(tinhocPack), 'utf8');
  fs.writeFileSync(engPath, JSON.stringify(engPack), 'utf8');

  // Phiếu JSONL Gemini đa định dạng
  const geminiPath = path.join(tmpDir, 'gemini-cross-check.jsonl');
  const lines = [
    // Batch output hợp lệ có đủ bằng chứng -> VERIFIED
    JSON.stringify({
      key: 'TOAN-HSDH-NB-900001',
      response: {
        modelVersion: 'gemini-3.5-flash',
        candidates: [{
          content: { parts: [{ text: '```json\n{"ans":0,"cf":0.95,"tr":"y\'=3x^2 => y\'(1)=3 => A","verdict":"verified"}\n```' }] },
        }],
      },
    }),
    // Flat ticket hợp lệ cho cặp câu chung ngữ cảnh
    JSON.stringify({ id: 'VATLY-NHIET-VD-900003', aiAnswer: '336', confidence: 0.92, microTrace: 'Q=1*4200*80=336kJ' }),
    // Thiếu evidence dù verdict=verified & cf=0.95 -> KHÔNG được cấp VERIFIED (phải chờ duyệt)
    JSON.stringify({ id: 'VATLY-NHIET-VD-900004', aiAnswer: '336', confidence: 0.95, verdict: 'verified' }),
    // Batch error cho ý a của VATLY-NHIET-VD-900005 -> CROSS_CHECK_NOT_RUN
    JSON.stringify({ key: 'VATLY-NHIET-VD-900005#a', error: { code: 429, message: 'RESOURCE_EXHAUSTED' } }),
    // Batch request chưa chạy -> CROSS_CHECK_NOT_RUN
    JSON.stringify({ key: 'VATLY-NHIET-VD-900005#b', request: { contents: [{ parts: [{ text: 'pending' }] }] } }),
    // Phiếu tách riêng từng ý #a, #b, #c, #d cho TINHOC-CSDL-TH-900004 (ý d cố ý lệch khóa -> GEMINI_KEY_MISMATCH)
    JSON.stringify({ custom_id: 'TINHOC-CSDL-TH-900004#a', answer: true, cf: 0.91, evidence: 'MaHS duy nhất' }),
    JSON.stringify({ custom_id: 'TINHOC-CSDL-TH-900004#b', answer: true, cf: 0.90, evidence: 'MaLop tham chiếu LOP' }),
    JSON.stringify({ custom_id: 'TINHOC-CSDL-TH-900004#c', answer: true, cf: 0.93, evidence: 'Hàng là bản ghi' }),
    JSON.stringify({ custom_id: 'TINHOC-CSDL-TH-900004#d', answer: true, cf: 0.89, evidence: 'Giả lập lệch khóa để kiểm thử' }),
    // Phiếu mồ côi (ID không nằm trong ngân hàng)
    JSON.stringify({ id: 'TOAN-KHONGTONTAI-NB-000999', ans: 0, cf: 0.9, tr: 'orphan' }),
    // Dòng JSONL hỏng cú pháp (phải báo trong jsonlParseErrors, không crash)
    '{broken-json-line',
  ];
  fs.writeFileSync(geminiPath, lines.join('\n') + '\n', 'utf8');

  return {
    tmpDir,
    bankDir,
    geminiPath,
    sourceFiles: [toanPath, vatlyPath, tinhocPath, engPath],
  };
}

console.log('\n[OT-QA] Chạy bộ self-test độc lập với fixture giả...');

test('Built-in self-test trong scripts/audit-bank-a00.mjs đạt toàn bộ khẳng định', () => {
  const res = runBuiltInSelfTest();
  assert.equal(res.ok, true);
  assert.ok(res.checkedUnits >= 12);
});

const fx = createFixtureWorkspace();
try {
  const hashesBefore = fx.sourceFiles.map(sha256File);

  test('Chỉ quét 3 môn Toán, Vật lí, Tin học theo mặc định (bỏ qua Tiếng Anh)', () => {
    const rep = auditBank({ rootDir: fx.tmpDir, bankDir: fx.bankDir });
    assert.equal(rep.summary.packsScanned, 3);
    assert.ok(rep.units.every((u) => ['toan', 'vatly', 'tinhoc'].includes(u.subject)));
  });

  test('Không có JSONL Gemini -> 0 đơn vị được phép ở trạng thái đã xác minh', () => {
    const rep = auditBank({ rootDir: fx.tmpDir, bankDir: fx.bankDir });
    assert.equal(rep.summary.byStatus[STATUS.VERIFIED], 0);
    assert.ok((rep.summary.byFindingCode[FINDING_CODES.CROSS_CHECK_NOT_RUN] || 0) > 0);
  });

  test('Kiểm định đầy đủ cùng JSONL phiếu Gemini: phát hiện đúng đủ 6 nhóm lỗi & 4 trạng thái', () => {
    const rep = auditBank({
      rootDir: fx.tmpDir,
      bankDir: fx.bankDir,
      geminiJsonl: [fx.geminiPath],
    });
    const byTarget = new Map(rep.units.map((u) => [u.target, u]));

    // 1. Đã xác minh CHỈ khi có bằng chứng
    assert.equal(byTarget.get('TOAN-HSDH-NB-900001').status, STATUS.VERIFIED);
    assert.equal(byTarget.get('VATLY-NHIET-VD-900003').status, STATUS.VERIFIED);
    assert.equal(byTarget.get('TINHOC-CSDL-TH-900004#a').status, STATUS.VERIFIED);

    // Thiếu evidence -> không cấp verified dù cf=0.95
    assert.equal(byTarget.get('VATLY-NHIET-VD-900004').status, STATUS.PENDING_REVIEW);
    assert.ok(byTarget.get('VATLY-NHIET-VD-900004').findingCodes.includes(FINDING_CODES.CROSS_CHECK_LOW_CONFIDENCE));

    // Cặp câu chung đoạn dẫn KHÔNG bị báo nhầm là trùng nội dung
    assert.ok(!byTarget.get('VATLY-NHIET-VD-900004').findingCodes.includes(FINDING_CODES.DUPLICATE_CONTENT));

    // 2. Khóa ngoài phạm vi (MCQ + TF cấp câu lệch ý + TF non-boolean)
    assert.equal(byTarget.get('TOAN-HSDH-NB-900002').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('TOAN-HSDH-NB-900002').findingCodes.includes(FINDING_CODES.KEY_OUT_OF_RANGE));
    assert.equal(byTarget.get('TOAN-HSDH-NB-900005#b').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('TOAN-HSDH-NB-900005#b').findingCodes.includes(FINDING_CODES.KEY_OUT_OF_RANGE));
    assert.equal(byTarget.get('VATLY-NHIET-VD-900005#d').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('VATLY-NHIET-VD-900005#d').findingCodes.includes(FINDING_CODES.KEY_OUT_OF_RANGE));

    // 3. Khóa mâu thuẫn lời giải rõ ràng (MCQ + Short) & ghi chú xung đột đề gốc
    assert.equal(byTarget.get('TOAN-HSDH-NB-900003').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('TOAN-HSDH-NB-900003').findingCodes.includes(FINDING_CODES.KEY_SOLUTION_CONTRADICTION));
    assert.equal(byTarget.get('TOAN-HSDH-NB-900004').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('TOAN-HSDH-NB-900004').findingCodes.includes(FINDING_CODES.KEY_SOLUTION_CONTRADICTION));
    assert.equal(byTarget.get('TOAN-HSDH-NB-900005#c').status, STATUS.NEEDS_FIX);
    assert.ok(byTarget.get('TOAN-HSDH-NB-900005#c').findingCodes.includes(FINDING_CODES.KEY_SOLUTION_ERRATA_NOTE));

    // 4. Thiếu hình (thiếu trường image khi đề nhắc đồ thị + tệp rỗng 0 byte)
    assert.equal(byTarget.get('VATLY-NHIET-VD-900001').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('VATLY-NHIET-VD-900001').findingCodes.includes(FINDING_CODES.MISSING_IMAGE));
    assert.equal(byTarget.get('VATLY-NHIET-VD-900002').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('VATLY-NHIET-VD-900002').findingCodes.includes(FINDING_CODES.MISSING_IMAGE));

    // 5. Trùng nội dung khác khóa + hệ số lặp bất thường + rPb thấp
    assert.equal(byTarget.get('TINHOC-CSDL-TH-900001').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('TINHOC-CSDL-TH-900001').findingCodes.includes(FINDING_CODES.DUPLICATE_CONFLICTING_KEY));
    assert.equal(byTarget.get('TINHOC-CSDL-TH-900003').status, STATUS.PENDING_REVIEW);
    assert.ok(byTarget.get('TINHOC-CSDL-TH-900003').findingCodes.includes(FINDING_CODES.REPEATED_ANOMALOUS_COEFFICIENTS));
    assert.equal(byTarget.get('VATLY-NHIET-VD-900005#c').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('VATLY-NHIET-VD-900005#c').findingCodes.includes(FINDING_CODES.LOW_DISCRIMINATION_RPB));

    // 6. Kiểm chéo chưa chạy (batch error + request_only) & Gemini lệch khóa cấp ý
    assert.ok(byTarget.get('VATLY-NHIET-VD-900005#a').findingCodes.includes(FINDING_CODES.CROSS_CHECK_NOT_RUN));
    assert.ok(byTarget.get('VATLY-NHIET-VD-900005#b').findingCodes.includes(FINDING_CODES.CROSS_CHECK_NOT_RUN));
    assert.equal(byTarget.get('TINHOC-CSDL-TH-900004#d').status, STATUS.EXCLUDE_FROM_EVAL);
    assert.ok(byTarget.get('TINHOC-CSDL-TH-900004#d').findingCodes.includes(FINDING_CODES.GEMINI_KEY_MISMATCH));

    // Báo lỗi dòng JSONL hỏng và phiếu mồ côi
    assert.equal(rep.summary.jsonlParseErrors.length, 1);
    assert.equal(rep.summary.orphanTickets.length, 1);

    // Đủ cả 4 trạng thái đều > 0 trong báo cáo
    assert.ok(rep.summary.byStatus[STATUS.VERIFIED] > 0);
    assert.ok(rep.summary.byStatus[STATUS.NEEDS_FIX] > 0);
    assert.ok(rep.summary.byStatus[STATUS.PENDING_REVIEW] > 0);
    assert.ok(rep.summary.byStatus[STATUS.EXCLUDE_FROM_EVAL] > 0);

    // Kiểm định dạng text & markdown không lỗi
    const textOut = formatReportText(rep, { onlyIssues: true });
    const mdOut = formatReportMarkdown(rep, { onlyIssues: true });
    assert.ok(textOut.includes('OT-QA'));
    assert.ok(mdOut.includes('| ID / Ý |'));
  });

  test('Bảo toàn nguồn 100% (không tự sửa ngân hàng, không tự hiệu chỉnh hệ số)', () => {
    const hashesAfter = fx.sourceFiles.map(sha256File);
    assert.deepEqual(hashesAfter, hashesBefore);
  });

  test('Rào chắn an toàn: từ chối đọc bí mật và từ chối ghi đè vào thư mục nguồn data/', () => {
    assert.throws(() => assertSafeReadPath(path.join(fx.tmpDir, '.env')), /nhạy cảm|bí mật/i);
    assert.throws(() => assertSafeReadPath(path.join(fx.tmpDir, 'firebase-service-account.json')), /nhạy cảm|bí mật/i);
    assert.throws(() => assertSafeOutputPath(path.join(fx.tmpDir, 'data', 'report.json'), fx.tmpDir), /bảo vệ/i);
    const parsedArgs = parseCliArgs(['--subjects', 'toan,vatly,tinhoc', '--format', 'json', '--only-issues']);
    assert.equal(parsedArgs.format, 'json');
    assert.equal(parsedArgs.onlyIssues, true);
    const geminiParsed = parseGeminiJsonl([fx.geminiPath]);
    assert.equal(geminiParsed.loadedFiles, 1);
  });
} finally {
  fs.rmSync(fx.tmpDir, { recursive: true, force: true });
}

console.log(`\nKết quả OT-QA Self-Test: ${passed} đạt, ${failed} lỗi.`);
if (failed > 0) process.exitCode = 1;
