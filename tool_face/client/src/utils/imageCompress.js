// (L18) Ảnh chụp điện thoại thường 2–5MB: thay vì từ chối ảnh trên 1MB, tự nén ngay trên trình duyệt
// trước khi tải lên. Ảnh nhỏ giữ nguyên; GIF (ảnh động) không nén được nên chỉ kiểm tra dung lượng.

export const MAX_IMAGE_INPUT_BYTES = 25 * 1024 * 1024; // ảnh gốc lớn hơn mức này thì báo lỗi
const TARGET_BYTES = 3.5 * 1024 * 1024; // Facebook nhận ảnh dưới ~4MB ổn định nhất
const ATTEMPTS = [
  { maxSide: 2560, quality: 0.86 },
  { maxSide: 2048, quality: 0.8 },
  { maxSide: 1600, quality: 0.72 }
];

const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Không đọc được ảnh "${file.name}".`)); };
    img.src = url;
  });
}

function canvasToBlob(canvas, quality) {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

/**
 * Trả về File sẵn sàng tải lên (đã nén nếu cần). Ném lỗi với câu dễ hiểu khi ảnh quá lớn hoặc không đọc được.
 */
export async function prepareImageForUpload(file) {
  if (!file || !file.type?.startsWith('image/')) return file;
  if (file.size > MAX_IMAGE_INPUT_BYTES) {
    throw new Error(`Ảnh "${file.name}" quá lớn (${mb(file.size)}MB). Hãy chọn ảnh dưới ${mb(MAX_IMAGE_INPUT_BYTES)}MB.`);
  }
  if (file.size <= TARGET_BYTES) return file;
  if (file.type === 'image/gif') {
    throw new Error(`Ảnh động GIF "${file.name}" (${mb(file.size)}MB) vượt quá ${mb(TARGET_BYTES)}MB và không nén được.`);
  }

  const img = await loadImage(file);
  for (const { maxSide, quality } of ATTEMPTS) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // ảnh PNG trong suốt chuyển sang JPEG: nền trắng thay vì đen
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, quality);
    if (blob && blob.size <= TARGET_BYTES) {
      const name = file.name.replace(/\.[^.]+$/, '') || 'anh';
      return new File([blob], `${name}.jpg`, { type: 'image/jpeg', lastModified: Date.now() });
    }
  }
  throw new Error(`Không nén được ảnh "${file.name}" xuống dưới ${mb(TARGET_BYTES)}MB. Hãy chọn ảnh khác.`);
}
