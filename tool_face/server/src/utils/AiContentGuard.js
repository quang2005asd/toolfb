/**
 * AiContentGuard.js
 * Chốt chặn chung cho mọi nội dung AI viết (khung chat AI Studio, Tạo hàng loạt, Viết blog, Viết lại bài):
 *
 * 1. GROUNDING_RULES — quy tắc đưa vào câu lệnh hệ thống: không bịa SĐT, website, mã giảm giá, giá, quà tặng,
 *    số lượng còn lại, hạn chót, lời kể khách hàng, cam kết hiệu quả; thiếu thông tin thì để chỗ trống [ ... ].
 * 2. guardAiText(text, sourceText) — chạy SAU khi AI trả lời, bằng code (không phụ thuộc AI có nghe lời hay không):
 *    - SĐT / website / mã giảm giá không có trong thông tin người dùng cung cấp → thay bằng chỗ trống để người dùng tự điền.
 *    - Đoạn viết HOA toàn bộ → chuyển về chữ thường (giữ hashtag).
 *    - Câu tạo khan hiếm giả, cam kết hiệu quả, lời kể / tên khách hàng, cam kết 100% → trả về cảnh báo
 *      (bản nháp có cảnh báo được chuyển sang Chờ duyệt).
 */

const GROUNDING_RULES = `QUY TẮC CHỐNG BỊA THÔNG TIN (BẮT BUỘC, ƯU TIÊN CAO NHẤT):
1. CHỈ dùng thông tin người dùng đã cung cấp. TUYỆT ĐỐI KHÔNG tự bịa: số điện thoại, website, địa chỉ, mã giảm giá, giá bán, % giảm giá, quà tặng, số lượng còn lại ("còn 15 lọ"), số đơn ("30 đơn đầu"), hạn chót ("chỉ còn 24 giờ"), tên / lời kể / đánh giá của khách hàng ("chị Lan chia sẻ..."), tên công nghệ hay thành phần độc quyền, chứng nhận, giải thưởng.
2. Thông tin nào cần mà người dùng chưa cho thì để CHỖ TRỐNG trong ngoặc vuông cho người dùng tự điền: [SĐT shop], [website], [địa chỉ shop], [giá], [ưu đãi], [mã giảm giá], [thời gian áp dụng], [thành phần chính].
3. KHÔNG cam kết hiệu quả hay thời gian có hiệu quả ("hết mụn sau 7 ngày", "trắng da sau 1 liệu trình"), KHÔNG nói "phù hợp mọi loại da / mọi người", KHÔNG cam kết 100%, KHÔNG chê đối thủ. Mỹ phẩm, thực phẩm chức năng, sức khỏe, làm đẹp: kết bài bằng câu "Hiệu quả có thể khác nhau tùy cơ địa mỗi người." Tài chính / đầu tư: không hứa lợi nhuận.
4. Nhiều bài về CÙNG một sản phẩm phải mô tả thống nhất (cùng thành phần, cùng công dụng theo thông tin người dùng đưa).
5. Viết đúng chính tả tiếng Việt, câu ngắn tự nhiên như người thật nói. KHÔNG viết HOA cả câu hay cả đoạn (chỉ được viết hoa tối đa 1–2 từ cần nhấn mạnh). Không dùng từ thô tục, không xưng "tao / mày".`;

// Thêm cho khung chat: thiếu thông tin sản phẩm thì vẫn viết bằng chỗ trống rồi hỏi lại
const CHAT_FOLLOW_UP_RULE = '6. Nếu người dùng chưa cho biết tên, đặc điểm, giá hoặc ưu đãi của sản phẩm: vẫn viết bài với chỗ trống [ ... ], rồi cuối câu trả lời hỏi lại 1–2 câu ngắn để người dùng bổ sung (tách khỏi bài viết bằng một dòng "---").';

const digitsOnly = (value) => String(value || '').replace(/\D/g, '');
const normalizeText = (value) => String(value || '').toLowerCase().normalize('NFC');

// SĐT Việt Nam: 0xxx xxx xxx / +84 xxx xxx xxx / 1900 xxxx, cho phép dấu cách, chấm, gạch
const PHONE_PATTERN = /(?<![\w\d])(?:\+?84[\s.-]?|0)(?:\d[\s.-]?){8,10}\d?(?![\w\d])|(?<![\w\d])1[89]00[\s.-]?\d{2,4}[\s.-]?\d{2,4}(?![\w\d])/g;
// Website / tên miền (có hoặc không có http, www)
const DOMAIN_PATTERN = /(?<![@\w])(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]{1,62}(?:\.[a-z0-9-]{2,63})*\.(?:vn|com|net|org|shop|store|info|biz|io|co|me|online|site|xyz)(?:\.vn)?(?:\/[^\s)\]]*)?/gi;
// Mã giảm giá đặt sau "mã / code / voucher": chữ in hoa + số, ví dụ ACNE20, GIAM50K
const CODE_PATTERN = /((?:nhập\s+)?(?:mã(?:\s+(?:giảm\s+giá|khuyến\s+mãi|ưu\s+đãi|voucher))?|code|voucher|coupon)\s*[:"“'‘]?\s*)([A-Z][A-Z0-9_-]{2,19}\d[A-Z0-9_-]*|[A-Z0-9_-]*\d[A-Z0-9_-]*[A-Z][A-Z0-9_-]*)/gu;

// Dấu hiệu cần người duyệt (cảnh báo, không tự sửa)
const RISK_RULES = [
  { key: 'scarcity', label: 'tạo khan hiếm (số lượng còn lại / số đơn đầu / hạn chót)', pattern: /(chỉ\s+còn|còn\s+(?:đúng\s+)?\d+\s*(?:suất|lọ|chai|hộp|sản\s+phẩm|bộ|chiếc|slot|phần|vé)|\d+\s+(?:đơn|khách|suất)\s+(?:hàng\s+)?đầu(?:\s+tiên)?|trong\s+(?:vòng\s+)?\d+\s*(?:giờ|h)\s+(?:tới|nữa|hôm\s+nay)|sắp\s+cháy\s+hàng|cháy\s+hàng)/iu },
  { key: 'efficacy', label: 'cam kết hiệu quả / thời gian có hiệu quả', pattern: /((?:hết|giảm|trị|sạch|khỏi|trắng|mờ)\s+[^.!?\n]{0,25}(?:sau|trong|chỉ)\s+(?:\d+|một|hai|ba|bảy|mười)\s*(?:-\s*\d+\s*)?(?:ngày|tuần|tháng|liệu\s+trình)|dứt\s+điểm|phù\s+hợp\s+(?:với\s+)?mọi\s+(?:loại\s+da|làn\s+da|người|cơ\s+địa)|không\s+(?:hề\s+)?(?:có\s+)?tác\s+dụng\s+phụ|an\s+toàn\s+tuyệt\s+đối|hiệu\s+quả\s+(?:ngay|tức\s+thì|100))/iu },
  { key: 'absolute', label: 'cam kết tuyệt đối (100%, số 1, tốt nhất)', pattern: /(100\s?%|số\s+1\s+(?:thị\s+trường|việt\s+nam)|tốt\s+nhất\s+(?:thị\s+trường|việt\s+nam|hiện\s+nay)|cam\s+kết\s+(?:hoàn\s+tiền|khỏi|hiệu\s+quả))/iu },
  { key: 'testimonial', label: 'lời kể / tên khách hàng có thể là bịa', pattern: /((?:[Cc]hị|[Aa]nh|[Cc]ô|[Cc]hú|[Bb]ạn|[Kk]hách(?:\s+hàng)?|[Mm]ẹ|[Bb]é)\s+[A-ZĐ][a-zà-ỹ]+(?:\s+[A-ZĐ][a-zà-ỹ]+)?\s*(?:\([^)]{0,30}\))?\s*(?:,|:)?\s*(?:chia\s+sẻ|kể|nói|review|phản\s+hồi|nhận\s+xét|tâm\s+sự|nhắn)|"[^"\n]{10,}"\s*[-–—]\s*(?:[Cc]hị|[Aa]nh|[Kk]hách)\s+[A-ZĐ])/u },
  { key: 'gift', label: 'quà tặng / trị giá không có trong thông tin người dùng đưa', pattern: /(tặng\s+(?:kèm\s+)?(?:ngay\s+)?[^.!?\n]{0,40}trị\s+giá|quà\s+tặng\s+trị\s+giá|trị\s+giá\s+\d)/iu }
];

function placeholderPhone(match, source) {
  const digits = digitsOnly(match);
  if (digits.length < 9 || digits.length > 12) return match;
  const sourceDigits = digitsOnly(source);
  const local = digits.startsWith('84') ? `0${digits.slice(2)}` : digits;
  if (sourceDigits.includes(digits) || sourceDigits.includes(local)) return match;
  return '[SĐT shop]';
}

function placeholderDomain(match, source) {
  const clean = match.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/[/.,;:]+$/, '');
  const host = clean.split('/')[0];
  // Tên miền của mạng xã hội lớn (vd. "facebook.com", "m.me") không phải thông tin bịa của shop
  if (/^(?:facebook\.com|fb\.com|m\.me|instagram\.com|tiktok\.com|youtube\.com|zalo\.me|shopee\.vn|lazada\.vn|tiki\.vn)$/.test(host) && clean === host) return match;
  if (normalizeText(source).includes(host)) return match;
  return '[website]';
}

// Đoạn viết HOA gần như toàn bộ (≥ 5 chữ, ≥ 80% chữ cái in hoa) → viết thường, viết hoa chữ đầu câu
function softenAllCaps(text) {
  let changed = 0;
  const out = String(text || '').split('\n').map((line) => {
    const words = line.replace(/#[^\s#]+/g, ' ').split(/\s+/).filter((word) => /\p{L}/u.test(word));
    const letters = line.replace(/#[^\s#]+/g, '').match(/\p{L}/gu) || [];
    const upper = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
    if (words.length < 5 || !letters.length || upper / letters.length < 0.8) return line;
    changed += 1;
    const lowered = line.replace(/(#[^\s#]+)|([^#]+)/g, (part, tag, rest) => tag || rest.toLowerCase());
    return lowered.replace(/(^|[.!?]\s+|^\W*)(\p{L})/gu, (all, lead, ch) => `${lead}${ch.toUpperCase()}`);
  }).join('\n');
  return { text: out, changed };
}

/**
 * Lọc nội dung AI.
 * @param {string} text  nội dung AI trả về
 * @param {string} sourceText  mọi thông tin người dùng đã cung cấp (yêu cầu, facts, thông tin sự kiện, lịch sử chat)
 * @returns {{ text: string, replaced: string[], warnings: {key:string,label:string,sample:string}[] }}
 */
function guardAiText(text, sourceText = '') {
  const source = String(sourceText || '');
  const replaced = [];
  let out = String(text || '');

  out = out.replace(PHONE_PATTERN, (match) => {
    const next = placeholderPhone(match, source);
    if (next !== match) replaced.push(`SĐT "${match.trim()}"`);
    return next;
  });
  out = out.replace(DOMAIN_PATTERN, (match) => {
    const next = placeholderDomain(match, source);
    if (next !== match) replaced.push(`website "${match}"`);
    return next;
  });
  out = out.replace(CODE_PATTERN, (match, lead, code) => {
    if (source.toUpperCase().includes(code.toUpperCase())) return match;
    replaced.push(`mã "${code}"`);
    return `${lead}[mã giảm giá]`;
  });

  const caps = softenAllCaps(out);
  out = caps.text;

  const sourceLower = normalizeText(source);
  const warnings = [];
  for (const rule of RISK_RULES) {
    const found = out.match(rule.pattern);
    // Người dùng tự đưa thông tin (vd. "còn 15 lọ") thì không cảnh báo
    if (found && !sourceLower.includes(normalizeText(found[0]).trim())) {
      warnings.push({ key: rule.key, label: rule.label, sample: found[0].trim().slice(0, 80) });
    }
  }
  return { text: out, replaced, warnings, capsFixed: caps.changed };
}

function describeGuard(result) {
  const parts = [];
  if (result.replaced.length) parts.push(`Đã thay thông tin AI tự đặt ra bằng chỗ trống: ${result.replaced.slice(0, 5).join(', ')}`);
  if (result.warnings.length) parts.push(`Cần kiểm tra: ${result.warnings.map((item) => `${item.label} ("${item.sample}")`).join('; ')}`);
  return parts.join('. ');
}

module.exports = {
  CHAT_FOLLOW_UP_RULE,
  GROUNDING_RULES,
  describeGuard,
  guardAiText,
  softenAllCaps
};
