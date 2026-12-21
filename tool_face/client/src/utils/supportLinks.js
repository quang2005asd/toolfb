// Đường dẫn kênh hỗ trợ lấy từ /api/public/site-info (PUBLIC_SUPPORT_*): nhận cả link đầy đủ lẫn số / tên rút gọn
export function zaloLink(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (/^https?:\/\//i.test(text)) return text;
  const digits = text.replace(/[^\d]/g, '');
  return digits ? `https://zalo.me/${digits}` : null;
}

export function telegramLink(value) {
  if (!value) return null;
  const text = String(value).trim();
  if (/^https?:\/\//i.test(text)) {
    // "https://t.me" trống (lỗi cũ trên trang chủ) không phải là kênh thật
    return /^https?:\/\/t\.me\/?$/i.test(text) ? null : text;
  }
  const handle = text.replace(/^@/, '');
  return handle ? `https://t.me/${handle}` : null;
}

export function supportEmail(site) {
  return site?.supportEmail || site?.contactEmail || null;
}
