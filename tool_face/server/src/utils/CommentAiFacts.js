/**
 * CommentAiFacts.js
 * Kiểm tra câu trả lời do AI soạn trước khi đăng công khai: số điện thoại, email, đường link, địa chỉ và giá
 * chỉ được xuất hiện khi chúng có trong dữ liệu được duyệt (thông tin cửa hàng, thông tin liên hệ, mẫu, bài đăng).
 * Toàn bộ là hàm thuần (không gọi DB / mạng) để dễ kiểm thử.
 */
const normVi = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'()]+/gi;
const BARE_DOMAIN_RE = /\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:vn|com|net|org|shop|store|info|io|me|co|biz|xyz|online|site|asia|link|ly|gl|be|to|app)\b(?:\/[^\s<>"'()]*)?/gi;
// Chuỗi số có thể là số điện thoại: 9-12 chữ số, cho phép dấu cách / chấm / gạch ngang, có thể bắt đầu bằng +
const PHONE_CANDIDATE_RE = /\+?\d(?:[\s.-]?\d){8,13}/g;
// Định dạng số tiền có dấu phân cách hàng nghìn: 150.000 / 1,500,000
const THOUSANDS_RE = /^\d{1,3}(?:[.,]\d{3})+$/;

function stripEmails(text) {
  return String(text || '').replace(EMAIL_RE, ' ');
}

function cleanUrl(raw) {
  return String(raw || '')
    .toLowerCase()
    .replace(/[.,;:!?)\]]+$/, '')
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/\/+$/, '');
}

function extractEmails(text) {
  return [...new Set((String(text || '').match(EMAIL_RE) || []).map((e) => e.toLowerCase()))];
}

function extractUrls(text) {
  const withoutEmails = stripEmails(text);
  const found = new Set();
  for (const m of withoutEmails.match(URL_RE) || []) found.add(cleanUrl(m));
  const withoutFullUrls = withoutEmails.replace(URL_RE, ' ');
  for (const m of withoutFullUrls.match(BARE_DOMAIN_RE) || []) found.add(cleanUrl(m));
  return [...found].filter(Boolean);
}

const urlHost = (url) => url.split('/')[0];

function normalizePhone(raw) {
  let digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('84') && digits.length === 11) digits = `0${digits.slice(2)}`;
  return digits;
}

function extractPhones(text) {
  const source = stripEmails(text).replace(URL_RE, ' ');
  const phones = new Set();
  for (const m of source.match(PHONE_CANDIDATE_RE) || []) {
    const raw = m.trim();
    const digits = normalizePhone(raw);
    if (digits.length < 9 || digits.length > 12) continue;
    const looksLikeMoney = !raw.startsWith('0') && !raw.startsWith('+') && THOUSANDS_RE.test(raw.replace(/\s/g, ''));
    if (looksLikeMoney) continue;
    phones.add(digits);
  }
  return [...phones];
}

// Số giả / số mẫu: toàn một chữ số (0000000000) hoặc dãy tăng/giảm liên tiếp (1234567890, 0987654321)
function isPlaceholderPhone(digits) {
  if (/^(\d)\1+$/.test(digits)) return true;
  const body = digits.replace(/^0/, '');
  if (/^(\d)\1+$/.test(body)) return true;
  return '01234567890123'.includes(digits) || '98765432109876'.includes(digits);
}

// ═══ GIÁ ═══
const UNIT_MULTIPLIER = { k: 1e3, nghin: 1e3, ngan: 1e3, tr: 1e6, trieu: 1e6, cu: 1e6, d: 1, vnd: 1, dong: 1 };
const PRICE_RE = /(\d+(?:[.,]\d+)*)\s*(trieu|tr|cu|nghin|ngan|k|vnd|dong|d)(?![a-z])(\d{1,3}(?!\d))?/g;
const BARE_THOUSANDS_RE = /(?<![\d.,])\d{1,3}(?:[.,]\d{3})+(?![\d.,])/g;

function parseNumber(numText, unit) {
  const text = String(numText);
  if (THOUSANDS_RE.test(text)) return Number(text.replace(/[.,]/g, ''));
  if (unit === 'd' || unit === 'vnd' || unit === 'dong') return Number(text.replace(/[.,]/g, ''));
  return Number(text.replace(',', '.'));
}

function extractPrices(text) {
  // Bỏ số điện thoại, email, link trước để không nhầm với giá
  let source = normVi(stripEmails(text).replace(URL_RE, ' '));
  for (const m of source.match(PHONE_CANDIDATE_RE) || []) {
    if (extractPhones(m).length) source = source.replace(m, ' ');
  }
  const values = new Set();
  let match;
  PRICE_RE.lastIndex = 0;
  while ((match = PRICE_RE.exec(source))) {
    const [, numText, unit, tail] = match;
    const multiplier = UNIT_MULTIPLIER[unit];
    if (!multiplier) continue;
    // "2 d" có dấu cách thường không phải giá (dễ nhầm), chỉ nhận đơn vị đồng khi số đủ lớn
    if (multiplier === 1 && parseNumber(numText, unit) < 1000) continue;
    let value = parseNumber(numText, unit) * multiplier;
    // "1tr5" = 1.500.000, "2k5" = 2.500
    if (tail && multiplier >= 1e3 && !String(numText).includes('.') && !String(numText).includes(',')) {
      value += Number(tail) * (multiplier / 10 ** tail.length);
    }
    if (Number.isFinite(value) && value > 0) values.add(Math.round(value));
  }
  const withoutUnits = source.replace(PRICE_RE, ' ');
  for (const m of withoutUnits.match(BARE_THOUSANDS_RE) || []) {
    const value = Number(m.replace(/[.,]/g, ''));
    if (value >= 1000) values.add(value);
  }
  return [...values];
}

// ═══ ĐỊA CHỈ ═══
const ADMIN_UNIT = '(?:quan|phuong|huyen|thanh pho|tp|tinh|xa|thi tran|thi xa)';
const STREET_RE = new RegExp(`(?:so\\s+)?\\d{1,4}[a-z]?(?:\\/\\d{1,4}[a-z]?)*\\s+(?:duong\\s+|pho\\s+|ngo\\s+|hem\\s+)?[a-z]+(?:\\s+[a-z]+){0,4}\\s*,\\s*(?:${ADMIN_UNIT}\\s*[a-z0-9]+(?:\\s+[a-z0-9]+){0,2})`, 'g');
const ADDRESS_LEAD_RE = /(?:dia chi|d\/c)\s*(?:cua\s+)?(?:shop|cua hang|ben minh|ben em|minh|page)?\s*(?:la|o|tai)?\s*[:-]?\s*([^\n;!?]+)/g;
// Từ nói thêm sau địa chỉ; tránh các từ hay nằm trong tên địa danh (Chí Minh, Đề Thám...)
const ADDRESS_STOP_RE = /\s(?:ban|nhe|nha|a|khi|roi|luon|neu|va|hoac|lien he|goi|inbox|nhan tin|ghe|duoc|shop)(?:\s|$)/;

function normalizeAddress(text) {
  return normVi(text)
    .replace(/\bq\.?\s*(\d+)/g, 'quan $1')
    .replace(/\bp\.?\s*(\d+)/g, 'phuong $1')
    .replace(/\btp\.?\s+/g, 'thanh pho ')
    .replace(/[^a-z0-9/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Cắt phần lời nói thêm sau địa chỉ ("..., Quận 1 bạn ghé nhé" → "..., Quận 1")
function trimAddressTail(segment) {
  const stop = ` ${segment} `.slice(1).match(ADDRESS_STOP_RE);
  return stop ? segment.slice(0, stop.index) : segment;
}

function extractAddresses(text) {
  const source = normVi(text).replace(/\.(?=\s|$)/g, '. ');
  const found = new Set();
  for (const m of source.match(STREET_RE) || []) found.add(normalizeAddress(trimAddressTail(m)));
  ADDRESS_LEAD_RE.lastIndex = 0;
  let match;
  while ((match = ADDRESS_LEAD_RE.exec(source))) {
    const normalized = normalizeAddress(trimAddressTail(match[1].split(/\.\s/)[0]));
    // Chỉ coi là địa chỉ khi có số nhà / số đơn vị (tránh "địa chỉ shop bạn xem ở phần giới thiệu")
    if (/\d/.test(normalized) && normalized.length >= 4) found.add(normalized);
  }
  return [...found];
}

// ═══ KIỂM TRA ═══
function collectFacts(sources) {
  const text = (Array.isArray(sources) ? sources : [sources]).map((s) => String(s || '')).join('\n');
  return {
    phones: new Set(extractPhones(text)),
    emails: new Set(extractEmails(text)),
    urls: new Set(extractUrls(text)),
    hosts: new Set(extractUrls(text).map(urlHost)),
    prices: new Set(extractPrices(text)),
    addressText: ` ${normalizeAddress(text)} `
  };
}

/**
 * Câu trả lời chỉ được chứa số điện thoại / email / link / địa chỉ / giá có trong nguồn được duyệt.
 * Trả về { valid, violations: [mô tả ngắn từng vi phạm] }.
 */
function validateReplyFacts(reply, allowedSources = []) {
  const text = String(reply || '');
  const allowed = collectFacts(allowedSources);
  const violations = [];

  for (const left of new Set(text.match(/\{\w+\}/g) || [])) violations.push(`biến chưa điền ${left}`);
  for (const phone of extractPhones(text)) {
    if (isPlaceholderPhone(phone) || !allowed.phones.has(phone)) violations.push(`số điện thoại ${phone}`);
  }
  for (const email of extractEmails(text)) {
    if (!allowed.emails.has(email)) violations.push(`email ${email}`);
  }
  for (const url of extractUrls(text)) {
    const ok = allowed.urls.has(url) || (!url.includes('/') && allowed.hosts.has(url));
    if (!ok) violations.push(`đường link ${url}`);
  }
  for (const address of extractAddresses(text)) {
    if (!allowed.addressText.includes(` ${address} `)) violations.push(`địa chỉ "${address}"`);
  }
  for (const price of extractPrices(text)) {
    if (!allowed.prices.has(price)) violations.push(`giá ${price.toLocaleString('vi-VN')}đ`);
  }
  return { valid: violations.length === 0, violations };
}

/**
 * Mẫu kiểu "AI viết lại": câu viết lại phải giữ đủ số điện thoại, email, link, giá của mẫu
 * và không thêm thông tin nào ngoài mẫu (cùng các nguồn được duyệt khác nếu có).
 */
function validateGuidedFacts(templateText, reply, extraSources = []) {
  const required = collectFacts([templateText]);
  const kept = collectFacts([reply]);
  for (const phone of required.phones) if (!kept.phones.has(phone)) return false;
  for (const email of required.emails) if (!kept.emails.has(email)) return false;
  for (const url of required.urls) if (!kept.urls.has(url)) return false;
  for (const price of required.prices) if (!kept.prices.has(price)) return false;
  return validateReplyFacts(reply, [templateText, ...extraSources]).valid;
}

module.exports = {
  extractAddresses,
  extractEmails,
  extractPhones,
  extractPrices,
  extractUrls,
  isPlaceholderPhone,
  validateGuidedFacts,
  validateReplyFacts
};
