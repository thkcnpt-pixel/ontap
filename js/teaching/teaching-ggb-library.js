/* ==========================================================================
   js/teaching/teaching-ggb-library.js — Kho Mô Hình GeoGebra Tương Tác Thật (CH-03 PRO · GĐ2)
   - Mỗi mô hình gồm tập lệnh dựng hình GeoGebra thật (`evalCommand`), chạy trực
     tiếp trên runtime GeoGebra 2D/3D (online lẫn 100% offline sau khi tải bộ
     công cụ chung), KHÔNG dùng ảnh tĩnh giả.
   - Hỗ trợ lưu/nạp trạng thái từng bước (`defaultSteps`) cho bài giảng.
   Dev by Thkc
   ========================================================================== */

export const GGB_MODEL_CATEGORIES = [
  { id: 'all', label: 'Tất cả mô hình' },
  { id: 'ham-so', label: 'Hàm số · Tiếp tuyến · Cực trị' },
  { id: 'tich-phan', label: 'Tích phân · Diện tích · Thể tích' },
  { id: 'oxyz', label: 'Tọa độ không gian Oxyz' },
  { id: 'hinh-khong-gian', label: 'Hình học không gian 3D' },
  { id: 'luong-giac', label: 'Đường tròn & Hàm lượng giác' },
];

/**
 * Kho mô hình toán THPT tương tác thật bằng GeoGebra commands.
 * @type {Array<{
 *   id: string,
 *   category: string,
 *   title: string,
 *   description: string,
 *   app: 'classic'|'3d',
 *   commands: string[],
 *   stepCommands: Array<{ label: string, commands: string[] }>
 * }>}
 */
export const GGB_REAL_LIBRARY = [
  {
    id: 'ham-so-tiep-tuyen-cuc-tri',
    category: 'ham-so',
    title: 'Hàm bậc 3 · Tiếp tuyến & Cực trị',
    description: 'Khảo sát y = a·x³ - 3b·x + c, kéo điểm tiếp điểm M(x₀, f(x₀)) và xem tiếp tuyến + 2 điểm cực trị.',
    app: 'classic',
    commands: [
      'a = Slider(-2, 2, 0.1)',
      'SetValue(a, 1)',
      'b = Slider(0.2, 3, 0.1)',
      'SetValue(b, 1)',
      'c = Slider(-3, 3, 0.2)',
      'SetValue(c, 1)',
      'f(x) = a * x^3 - 3 * b * x + c',
      'x0 = Slider(-2.5, 2.5, 0.1)',
      'SetValue(x0, 0.8)',
      'M = (x0, f(x0))',
      't = Tangent(M, f)',
      'A = (-sqrt(b / abs(a)), f(-sqrt(b / abs(a))))',
      'B = (sqrt(b / abs(a)), f(sqrt(b / abs(a))))',
      'SetColor(f, 16, 185, 129)',
      'SetColor(t, 239, 68, 68)',
      'SetColor(M, 245, 158, 11)',
    ],
    stepCommands: [
      { label: 'Bước 0 · Đồ thị gốc', commands: ['SetVisibleInView(t, 1, false)', 'SetVisibleInView(A, 1, false)', 'SetVisibleInView(B, 1, false)'] },
      { label: 'Bước 1 · Hiện cực trị', commands: ['SetVisibleInView(A, 1, true)', 'SetVisibleInView(B, 1, true)', 'SetVisibleInView(t, 1, false)'] },
      { label: 'Bước 2 · Hiện tiếp tuyến M', commands: ['SetVisibleInView(A, 1, true)', 'SetVisibleInView(B, 1, true)', 'SetVisibleInView(t, 1, true)'] },
    ],
  },
  {
    id: 'tich-phan-dien-tich',
    category: 'tich-phan',
    title: 'Tích phân & Diện tích hình phẳng',
    description: 'Tô bóng miền giới hạn bởi y = f(x) và y = g(x) trên [a; b], kéo trực tiếp hai cận tích phân a, b.',
    app: 'classic',
    commands: [
      'f(x) = -0.5 * x^2 + 3',
      'g(x) = 0.5 * x',
      'a = Slider(-3, 1, 0.1)',
      'SetValue(a, -2)',
      'b = Slider(0, 3, 0.1)',
      'SetValue(b, 2)',
      'S = IntegralBetween(f, g, a, b)',
      'A = (a, 0)',
      'B = (b, 0)',
      'SetColor(f, 16, 185, 129)',
      'SetColor(g, 59, 130, 246)',
      'SetColor(S, 245, 158, 11)',
    ],
    stepCommands: [
      { label: 'Bước 0 · Hai đường cong', commands: ['SetVisibleInView(S, 1, false)'] },
      { label: 'Bước 1 · Tô miền tích phân', commands: ['SetVisibleInView(S, 1, true)', 'SetValue(a, -2)', 'SetValue(b, 2)'] },
      { label: 'Bước 2 · Đổi cận [0; 2]', commands: ['SetVisibleInView(S, 1, true)', 'SetValue(a, 0)', 'SetValue(b, 2)'] },
    ],
  },
  {
    id: 'the-tich-tron-xoay-3d',
    category: 'tich-phan',
    title: 'Thể tích khối tròn xoay 3D quanh Ox',
    description: 'Quay đường cong y = √(x + 1) quanh trục Ox trong không gian 3D theo góc quay α ∈ [0; 2π].',
    app: '3d',
    commands: [
      'a = Slider(0, 2, 0.1)',
      'SetValue(a, 0)',
      'b = Slider(1, 4, 0.1)',
      'SetValue(b, 3)',
      'alpha = Slider(0.2, 6.28, 0.1)',
      'SetValue(alpha, 6.28)',
      'c = Curve(u, sqrt(u + 1), 0, u, a, b)',
      'S = Surface(u, sqrt(u + 1) * cos(v), sqrt(u + 1) * sin(v), u, a, b, v, 0, alpha)',
      'V = pi * Integral(x + 1, a, b)',
      'SetColor(S, 16, 185, 129)',
      'SetColor(c, 239, 68, 68)',
    ],
    stepCommands: [
      { label: 'Bước 0 · Nửa mặt xoay (π)', commands: ['SetValue(alpha, 3.14)'] },
      { label: 'Bước 1 · Xoay kín 2π', commands: ['SetValue(alpha, 6.28)'] },
    ],
  },
  {
    id: 'oxyz-mat-cau-mat-phang',
    category: 'oxyz',
    title: 'Oxyz · Mặt cầu, Mặt phẳng & Thiết diện',
    description: 'Mặt cầu (S) tâm I bán kính R cắt mặt phẳng (P): z = d, kéo R và d để xem giao tuyến đường tròn.',
    app: '3d',
    commands: [
      'R = Slider(1.5, 4.5, 0.1)',
      'SetValue(R, 3)',
      'd = Slider(-2.5, 2.5, 0.1)',
      'SetValue(d, 1)',
      'I = (0, 0, 0)',
      'S = Sphere(I, R)',
      'P: z = d',
      'H = (0, 0, d)',
      'C = IntersectPath(P, S)',
      'n = Vector((0, 0, d), (0, 0, d + 1.5))',
      'SetColor(S, 59, 130, 246)',
      'SetColor(P, 16, 185, 129)',
      'SetColor(C, 239, 68, 68)',
    ],
    stepCommands: [
      { label: 'Bước 0 · Mặt cầu tâm I', commands: ['SetValue(d, 0)'] },
      { label: 'Bước 1 · Cắt tại z = 1.5', commands: ['SetValue(d, 1.5)'] },
      { label: 'Bước 2 · Tiếp xúc z = R', commands: ['SetValue(d, 3)'] },
    ],
  },
  {
    id: 'hinh-khong-gian-chop-3d',
    category: 'hinh-khong-gian',
    title: 'Hình chóp S.ABCD & Thiết diện 3D',
    description: 'Hình chóp tứ giác đều S.ABCD chiều cao h và thiết diện song song đáy theo tỉ số k ∈ (0,1).',
    app: '3d',
    commands: [
      'h = Slider(2, 6, 0.2)',
      'SetValue(h, 4)',
      'k = Slider(0.2, 0.85, 0.05)',
      'SetValue(k, 0.5)',
      'A = (-2, -2, 0)',
      'B = (2, -2, 0)',
      'C = (2, 2, 0)',
      'D = (-2, 2, 0)',
      'S = (0, 0, h)',
      'Base = Polygon(A, B, C, D)',
      'Pyr = Pyramid(Base, S)',
      'A1 = (1 - k) * S + k * A',
      'B1 = (1 - k) * S + k * B',
      'C1 = (1 - k) * S + k * C',
      'D1 = (1 - k) * S + k * D',
      'Sec = Polygon(A1, B1, C1, D1)',
      'SetColor(Sec, 245, 158, 11)',
    ],
    stepCommands: [
      { label: 'Bước 0 · Hình chóp gốc', commands: ['SetVisibleInView(Sec, -1, false)'] },
      { label: 'Bước 1 · Thiết diện k = 0.5', commands: ['SetVisibleInView(Sec, -1, true)', 'SetValue(k, 0.5)'] },
      { label: 'Bước 2 · Đẩy thiết diện k = 0.75', commands: ['SetVisibleInView(Sec, -1, true)', 'SetValue(k, 0.75)'] },
    ],
  },
  {
    id: 'luong-giac-duong-tron-song',
    category: 'luong-giac',
    title: 'Đường tròn lượng giác & Đồ thị sin(x), cos(x)',
    description: 'Kéo góc α để quan sát điểm M(cos α, sin α) trên đường tròn đơn vị đồng bộ với sóng sin(x).',
    app: 'classic',
    commands: [
      'alpha = Slider(0, 6.28, 0.05)',
      'SetValue(alpha, 0.785)',
      'O = (0, 0)',
      'Unit = Circle(O, 1)',
      'M = (cos(alpha), sin(alpha))',
      'H = (cos(alpha), 0)',
      'K = (0, sin(alpha))',
      's1 = Segment(O, M)',
      's2 = Segment(M, H)',
      's3 = Segment(M, K)',
      'f(x) = If(x >= 0 && x <= 6.28, sin(x))',
      'P = (alpha, sin(alpha))',
      's4 = Segment(M, P)',
      'SetColor(Unit, 59, 130, 246)',
      'SetColor(f, 16, 185, 129)',
      'SetColor(M, 239, 68, 68)',
      'SetColor(P, 245, 158, 11)',
    ],
    stepCommands: [
      { label: 'Bước 0 · Góc π/4', commands: ['SetValue(alpha, 0.785)'] },
      { label: 'Bước 1 · Góc π/2', commands: ['SetValue(alpha, 1.571)'] },
      { label: 'Bước 2 · Góc 3π/4', commands: ['SetValue(alpha, 2.356)'] },
    ],
  },
];

/**
 * Tìm mô hình theo ID trong kho.
 * @param {string} presetId
 */
export function getGeoGebraPresetById(presetId) {
  return GGB_REAL_LIBRARY.find((m) => m.id === presetId) || null;
}

/**
 * Lọc kho mô hình theo nhóm kiến thức.
 * @param {string} [category='all']
 */
export function listGeoGebraPresets(category = 'all') {
  if (!category || category === 'all') return [...GGB_REAL_LIBRARY];
  return GGB_REAL_LIBRARY.filter((m) => m.category === category);
}
