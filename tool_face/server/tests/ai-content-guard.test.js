const assert = require('node:assert/strict');
const test = require('node:test');
const { guardAiText, describeGuard, softenAllCaps, GROUNDING_RULES } = require('../src/utils/AiContentGuard');

// Ví dụ thật trong báo cáo đánh giá (L35): AI tự đặt SĐT, website, mã giảm giá, lời khen và cam kết hiệu quả
const FABRICATED = [
  'Serum trị mụn giúp giảm mụn nhanh trong 7-10 ngày, phù hợp mọi loại da!',
  'Chị Lan chia sẻ: "Dùng 1 tuần là da sạch mụn".',
  'Nhập mã ACNE20 để được giảm 20%. Chỉ còn 15 lọ!',
  'Tặng kèm bông tẩy trang trị giá 250k.',
  'Gọi ngay 0901 234 567 hoặc vào www.myphamshop.vn'
].join('\n');

test('replaces phone, website and discount code that the user never provided', () => {
  const result = guardAiText(FABRICATED, 'Viết bài Facebook bán serum trị mụn');
  assert.doesNotMatch(result.text, /0901 234 567|myphamshop|ACNE20/);
  assert.match(result.text, /\[SĐT shop\]/);
  assert.match(result.text, /\[website\]/);
  assert.match(result.text, /\[mã giảm giá\]/);
  assert.equal(result.replaced.length, 3);
});

test('flags scarcity, efficacy, testimonial and gift claims for review', () => {
  const keys = guardAiText(FABRICATED, 'Viết bài bán serum').warnings.map((item) => item.key);
  for (const key of ['scarcity', 'efficacy', 'testimonial', 'gift']) assert.ok(keys.includes(key), `missing ${key}`);
});

test('keeps facts the user supplied and does not warn about them', () => {
  const source = 'Shop: 0912 345 678, web shopxinh.vn, mã XINH50, còn 15 lọ';
  const text = 'Liên hệ 0912 345 678, xem tại shopxinh.vn, nhập mã XINH50. Còn 15 lọ thôi nhé.';
  const result = guardAiText(text, source);
  assert.equal(result.text, text);
  assert.deepEqual(result.replaced, []);
  assert.ok(!result.warnings.some((item) => item.key === 'scarcity'));
});

test('ordinary wording is not mistaken for a testimonial', () => {
  const result = guardAiText('Anh em công sở bận rộn vẫn có thể chăm da mỗi ngày.', '');
  assert.deepEqual(result.warnings, []);
});

test('softens whole lines written in capitals but keeps hashtags', () => {
  const { text, changed } = softenAllCaps('VỪA TIN VÀO, VỪA THỬ NGAY HÔM NAY\n#SERUM #DEP');
  assert.equal(changed, 1);
  assert.doesNotMatch(text.split('\n')[0], /^[^a-zà-ỹ]+$/);
  assert.match(text, /#SERUM #DEP/);
});

test('describeGuard explains what was changed in plain Vietnamese', () => {
  const note = describeGuard(guardAiText(FABRICATED, ''));
  assert.match(note, /chỗ trống/);
  assert.match(note, /Cần kiểm tra/);
});

test('grounding rules forbid inventing contact details, scarcity and testimonials', () => {
  assert.match(GROUNDING_RULES, /số điện thoại/);
  assert.match(GROUNDING_RULES, /số lượng còn lại/);
  assert.match(GROUNDING_RULES, /lời kể/);
  assert.match(GROUNDING_RULES, /\[SĐT shop\]/);
});
