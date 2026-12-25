/**
 * Nạp một bộ mẫu trả lời bình luận (file JSON) vào Fanpage của một tài khoản Tool Social.
 *
 * Chạy trên VPS (thêm --dry-run để xem trước, không ghi gì):
 *   cd /opt/toolsocial && docker compose -f docker-compose.shared.yml exec -T server \
 *     node scripts/import-comment-templates.js --user <tên đăng nhập hoặc email> [--page "<tên hoặc ID Page>"] [--dry-run]
 *
 * Tùy chọn:
 *   --file <đường dẫn>  file bộ mẫu (mặc định scripts/comment-templates/den-nang-luong-mat-troi.json)
 *   --update            ghi đè nội dung mẫu đã có cùng tên (mặc định: bỏ qua mẫu trùng tên)
 *   --tone              luôn áp dụng giọng văn trong file (mặc định: chỉ khi Page chưa tùy chỉnh giọng văn)
 *
 * Script không bật / tắt chế độ trả lời: chủ Page tự chọn "Chỉ theo mẫu" hoặc "AI tự trả lời" trên giao diện.
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const fs = require('fs');
const path = require('path');

const DEFAULT_FILE = path.join(__dirname, 'comment-templates', 'den-nang-luong-mat-troi.json');
const MAX_KEYWORDS = 500;
const MAX_CONTENT = 1500;

const norm = (text) => String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').trim();

function parseArgs(argv) {
  const args = { file: DEFAULT_FILE, dryRun: false, update: false, tone: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--user') args.user = argv[++i];
    else if (arg === '--page') args.page = argv[++i];
    else if (arg === '--file') args.file = path.resolve(argv[++i] || '');
    else if (arg === '--dry-run') args.dryRun = true;
    else if (arg === '--update') args.update = true;
    else if (arg === '--tone') args.tone = true;
    else if (arg === '--help' || arg === '-h') args.help = true;
    else throw new Error(`Tham số không hợp lệ: ${arg}`);
  }
  return args;
}

// Kiểm tra file bộ mẫu trước khi ghi: không để máy chủ tự cắt bớt từ khóa / nội dung
function validatePack(pack) {
  if (!pack || !Array.isArray(pack.templates) || !pack.templates.length) throw new Error('File bộ mẫu phải có mảng "templates" (ít nhất 1 mẫu).');
  const names = new Set();
  pack.templates.forEach((t, index) => {
    const label = `Mẫu #${index + 1}${t?.name ? ` "${t.name}"` : ''}`;
    if (!String(t?.name || '').trim()) throw new Error(`${label}: thiếu tên.`);
    if (!String(t.content || '').trim()) throw new Error(`${label}: thiếu nội dung.`);
    if (String(t.keywords || '').length > MAX_KEYWORDS) throw new Error(`${label}: từ khóa dài ${String(t.keywords).length} ký tự, tối đa ${MAX_KEYWORDS}.`);
    if (String(t.content).length > MAX_CONTENT) throw new Error(`${label}: nội dung dài quá ${MAX_CONTENT} ký tự.`);
    if (names.has(norm(t.name))) throw new Error(`${label}: trùng tên với mẫu khác trong file.`);
    names.add(norm(t.name));
  });
}

async function findAppUser(identifier) {
  const core = require('../src/utils/CommentAiCore');
  const { sql } = require('../config/db');
  const value = String(identifier || '').trim().toLowerCase();
  const found = await core.exec(`
    SELECT TOP 1 id, username, display_name FROM dbo.AppUsers
     WHERE LOWER(username) = @value OR LOWER(email) = @value
  `, [['value', sql.NVarChar(255), value]]);
  if (found.recordset[0]) return { user: found.recordset[0], suggestions: [] };
  // Gõ thiếu / thừa một chữ: gợi ý tài khoản có tên gần giống
  const similar = await core.exec(`
    SELECT TOP 5 username FROM dbo.AppUsers WHERE LOWER(username) LIKE @like ORDER BY username
  `, [['like', sql.NVarChar(255), `%${core.escapeLike(value.slice(0, 6))}%`]]).catch(() => ({ recordset: [] }));
  return { user: null, suggestions: similar.recordset.map((row) => row.username) };
}

/**
 * Nạp bộ mẫu vào một Fanpage của tài khoản. Trả về { page, added, updated, skipped, toneApplied, mode }.
 * Mẫu được tạo ở trạng thái đã duyệt và đang bật.
 */
async function importTemplatePack({ username, pageQuery, pack, dryRun = false, update = false, forceTone = false }) {
  validatePack(pack);
  const core = require('../src/utils/CommentAiCore');
  const service = require('../src/utils/CommentAiService');
  const { getConnectedPages } = require('../src/utils/FacebookPageConnections');

  const { user, suggestions } = await findAppUser(username);
  if (!user) {
    throw new Error(`Không tìm thấy tài khoản "${username}".${suggestions.length ? ` Có phải: ${suggestions.join(', ')}?` : ''}`);
  }
  const pages = await getConnectedPages(String(user.id));
  if (!pages.length) throw new Error(`Tài khoản ${user.username} chưa kết nối Fanpage nào.`);
  const list = (items) => items.map((p) => `  - ${p.name} (ID ${p.id})`).join('\n');
  let page;
  if (pageQuery) {
    const query = norm(pageQuery);
    const matches = pages.filter((p) => String(p.id) === String(pageQuery).trim() || norm(p.name).includes(query));
    if (matches.length !== 1) {
      throw new Error(`${matches.length ? 'Có nhiều' : 'Không có'} Fanpage khớp "${pageQuery}". Fanpage của ${user.username}:\n${list(matches.length ? matches : pages)}`);
    }
    [page] = matches;
  } else if (pages.length === 1) {
    [page] = pages;
  } else {
    throw new Error(`Tài khoản ${user.username} có ${pages.length} Fanpage, hãy chọn bằng --page "<tên hoặc ID>":\n${list(pages)}`);
  }

  const pageId = String(page.id);
  const settings = await core.getPageSettings(pageId);
  const existing = new Map((await service.listTemplates(pageId)).map((t) => [norm(t.name), t]));
  const actor = { id: 'import-script', name: 'Tool Social (nạp mẫu)', role: 'admin' };
  const result = { user: user.username, page: { id: pageId, name: page.name }, added: [], updated: [], skipped: [], toneApplied: false };

  for (const template of pack.templates) {
    const body = {
      name: template.name,
      keywords: template.keywords || '',
      content: template.content,
      mode: template.mode === 'exact' ? 'exact' : 'guided',
      aiInstruction: template.aiInstruction || ''
    };
    const found = existing.get(norm(template.name));
    if (found && !update) { result.skipped.push(template.name); continue; }
    if (!dryRun) {
      if (found) await service.updateTemplate(pageId, actor, found.id, { ...body, active: true }, { requireApproval: false });
      else await service.createTemplate(pageId, actor, body, { requireApproval: false });
    }
    (found ? result.updated : result.added).push(template.name);
  }

  if (pack.tone && (forceTone || !settings.toneConfigured)) {
    if (!dryRun) await core.savePageSettings(pageId, { tone: String(pack.tone) }, actor.name);
    result.toneApplied = true;
  }
  result.mode = settings.aiEnabled ? 'AI tự trả lời' : settings.onlyTemplates ? 'Chỉ theo mẫu' : 'Tắt';
  result.replyDelayMinutes = settings.replyDelayMinutes;
  return result;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.user) {
    console.log('Cách dùng: node scripts/import-comment-templates.js --user <tên đăng nhập> [--page "<tên hoặc ID Page>"] [--file <bộ mẫu.json>] [--dry-run] [--update] [--tone]');
    process.exit(args.help ? 0 : 1);
  }
  const pack = JSON.parse(fs.readFileSync(args.file, 'utf8'));
  const result = await importTemplatePack({
    username: args.user, pageQuery: args.page, pack, dryRun: args.dryRun, update: args.update, forceTone: args.tone
  });
  const prefix = args.dryRun ? '[CHẠY THỬ — chưa ghi gì] ' : '';
  console.log(`${prefix}Tài khoản: ${result.user} · Fanpage: ${result.page.name} (ID ${result.page.id})`);
  console.log(`${prefix}Thêm mới ${result.added.length} mẫu${result.added.length ? `: ${result.added.join(' | ')}` : ''}`);
  if (result.updated.length) console.log(`${prefix}Cập nhật ${result.updated.length} mẫu: ${result.updated.join(' | ')}`);
  if (result.skipped.length) console.log(`Bỏ qua ${result.skipped.length} mẫu đã có cùng tên (thêm --update để ghi đè): ${result.skipped.join(' | ')}`);
  console.log(result.toneApplied
    ? `${prefix}Đã đặt giọng văn trò chuyện cho Page.`
    : 'Giữ nguyên giọng văn Page đã tùy chỉnh (thêm --tone để thay bằng giọng văn trong bộ mẫu).');
  console.log(`Cách trả lời hiện tại của Page: ${result.mode}${result.replyDelayMinutes ? ` · chờ chủ Page ${result.replyDelayMinutes} phút` : ''}. Đổi ở mục AI bình luận trên giao diện.`);
}

if (require.main === module) {
  main().then(() => process.exit(0)).catch((error) => {
    console.error(`Lỗi: ${error.message}`);
    process.exit(1);
  });
}

module.exports = { importTemplatePack, parseArgs, validatePack };
