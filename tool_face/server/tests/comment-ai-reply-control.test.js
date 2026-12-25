/**
 * Kiểm thử phần "AI trả lời hoặc chủ Page tự trả lời": khớp từ khóa theo dấu / nguyên từ, chờ chủ Page trả lời trước,
 * tự trả lời trong tool, AI soạn giúp, quét nhanh 10 giây, và script nạp bộ mẫu trò chuyện.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-ai-control-'));
process.env.USE_SQLITE = 'true';
process.env.APP_DATA_DIR = dataDir;
process.env.SESSION_SECRET = 'comment-ai-control-test-secret-with-at-least-32-characters';
process.env.REPLY_MIN_GAP_MS = '0';

const axios = require('axios');
const service = require('../src/utils/CommentAiService');
const core = require('../src/utils/CommentAiCore');
const { encryptToken, ensureSchema } = require('../src/utils/FacebookPageConnections');
const { importTemplatePack, validatePack } = require('../scripts/import-comment-templates');
const { sql } = require('../config/db');

const PACK = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'scripts', 'comment-templates', 'den-nang-luong-mat-troi.json'), 'utf8'));
const ADMIN = { id: '1', name: 'Admin', role: 'admin' };

async function preparePage(pageId, settings, { userId = 'control-user', name = 'Shop Đèn' } = {}) {
  await ensureSchema();
  await core.exec(`
    INSERT INTO dbo.FacebookPages (facebook_user_id, page_id, page_name, page_access_token_encrypted, tasks_json, updated_at)
    VALUES (@userId, @pageId, @name, @token, @tasks, @now)
  `, [
    ['userId', sql.VarChar(64), userId],
    core.PAGE(pageId),
    ['name', sql.NVarChar(200), name],
    ['token', sql.NVarChar(sql.MAX), encryptToken('control-page-token')],
    ['tasks', sql.NVarChar(sql.MAX), '[]'],
    ['now', sql.DateTime2, new Date()]
  ]);
  if (settings) await core.savePageSettings(pageId, settings, 'test');
}

function useMocks(t, { get, post, ai } = {}) {
  const original = { get: axios.get, post: axios.post, callAi: core.callAi };
  axios.get = get || (async (url) => { throw new Error(`GET không mong đợi: ${url}`); });
  axios.post = post || (async (url) => { throw new Error(`POST không mong đợi: ${url}`); });
  core.callAi = ai || (async () => { throw new Error('Không được gọi AI trong test này'); });
  t.after(() => {
    axios.get = original.get;
    axios.post = original.post;
    core.callAi = original.callAi;
  });
}

const rowOf = async (table, pageId, commentId) => (await core.exec(`SELECT * FROM dbo.${table} WHERE page_id=@pageId AND comment_id=@commentId`, [
  core.PAGE(pageId), ['commentId', sql.VarChar(100), commentId]
])).recordset[0];
const logOf = (pageId, commentId) => rowOf('CommentAiLogs', pageId, commentId);
const processedOf = (pageId, commentId) => rowOf('CommentAiProcessedComments', pageId, commentId);
const comment = (id, message, from = { id: 'u1', name: 'Lan' }) => ({ comment_id: id, post_id: 'post-1', message, from });

// Lùi mốc bắt đầu chờ để giả lập đã hết thời gian chờ
const ageWaiting = (pageId, commentId, minutes) => core.exec(`
  UPDATE dbo.CommentAiProcessedComments SET processed_at=@at WHERE page_id=@pageId AND comment_id=@commentId
`, [core.PAGE(pageId), ['commentId', sql.VarChar(100), commentId], ['at', sql.DateTime2, new Date(Date.now() - minutes * 60 * 1000)]]);

const packTemplates = PACK.templates.map((t, index) => ({ ...t, id: index + 1, uses: 0 }));
const pick = (text, opts) => service.selectMatchingTemplate(text, packTemplates, opts)?.name || null;

test('Từ khóa có dấu khớp đúng dấu, từ khóa ngắn khớp nguyên từ, emoji / dấu chấm chỉ khớp cả câu', () => {
  const templates = [
    { id: 1, name: 'Giá', keywords: 'giá', uses: 0 },
    { id: 2, name: 'Inbox', keywords: 'ib', uses: 0 },
    { id: 3, name: 'Chấm', keywords: '., 👍', uses: 0 },
    { id: 4, name: 'Ship', keywords: 'ship', uses: 0 }
  ];
  const name = (text) => service.selectMatchingTemplate(text, templates)?.name || null;
  assert.equal(name('Giá?'), 'Giá');
  assert.equal(name('cho xin giá với'), 'Giá');
  assert.equal(name('gia bn shop'), 'Giá', 'Khách gõ không dấu vẫn khớp');
  assert.equal(name('gia đình mình dùng rồi, sáng lắm'), null, '"gia đình" không phải hỏi giá');
  assert.equal(name('giao hàng nhanh không'), null, '"gia" không khớp giữa chữ "giao"');
  assert.equal(name('già rồi mắt kém'), null);
  assert.equal(name('check ib'), 'Inbox');
  assert.equal(name('ibuprofen'), null);
  assert.equal(name('.'), 'Chấm');
  assert.equal(name('ok.'), null, 'Dấu chấm trong câu không tính');
  assert.equal(name('👍'), 'Chấm');
  assert.equal(name('freeship không shop'), 'Ship', 'Từ khóa dài vẫn khớp một phần như trước');
});

test('Bộ mẫu trò chuyện: bình luận thật trong báo cáo vào đúng nhóm', () => {
  validatePack(PACK);
  const expect = {
    'Xin giá': 'Hỏi giá',
    'Bao tiền 1 đèn vậy shop ơi': 'Hỏi giá',
    'Giá cả bao nhiêu mà không báo thì làm sao mà tình được': 'Hỏi giá',
    'gia bn': 'Hỏi giá',
    'Quá tuyệt vời': 'Khen',
    'Ngon': 'Khen',
    '👍': 'Khen',
    '.': 'Bình luận chấm',
    'check ib': 'Bình luận chấm',
    'Có chính sách cho Đại lý ko Sốp': 'Hỏi đại lý',
    'Mắc quá': 'Chê đắt',
    'Kích thước đèn với tấm pin bao nhiêu vậy': 'Hỏi thông số',
    'Bảo hành bao lâu vậy shop': 'Hỏi bảo hành',
    'Đèn bị hỏng rồi shop ơi': 'Phản ánh lỗi',
    'đặt hàng thế nào ạ': 'Muốn mua',
    'giao hàng tận nơi không': 'Muốn mua',
    'Tết có giảm giá không shop': 'Hỏi khuyến mãi',
    'shop ở đâu vậy': 'Hỏi khu vực'
  };
  for (const [text, prefix] of Object.entries(expect)) {
    const name = pick(text);
    assert.ok(name && name.startsWith(prefix), `"${text}" → ${name}, mong đợi nhóm "${prefix}"`);
  }
  // Ở chế độ AI không có mẫu khớp thì để AI trả lời; "Chỉ theo mẫu" thì dùng mẫu chung
  assert.equal(pick('gia đình mình lắp rồi sáng lắm'), null);
  assert.equal(pick('Có'), null);
  assert.match(pick('Có', { allowGeneric: true }), /^Mẫu chung/);
});

test('Hai mẫu cùng nhóm được dùng luân phiên (mẫu ít dùng hơn được chọn trước)', () => {
  const variants = packTemplates.filter((t) => t.name.startsWith('Khen'));
  assert.equal(variants.length, 2);
  variants[0].uses = 5;
  try {
    assert.equal(pick('đẹp quá'), variants[1].name);
  } finally {
    variants[0].uses = 0;
  }
});

test('Chờ chủ Page trả lời trước: chưa hết giờ thì chờ, chủ Page đã trả lời trên Facebook thì bỏ qua, chưa thì tool trả lời', async (t) => {
  const pageId = 'control-page-1';
  await preparePage(pageId, { onlyTemplates: true, replyDelayMinutes: 5 });
  await service.createTemplate(pageId, ADMIN, { name: 'Giá', keywords: 'giá', content: 'Dạ {ten} nhắn Page giúp em nha', mode: 'exact' }, { requireApproval: false });
  const posted = [];
  const ownerReplied = new Set(['c-owner']);
  useMocks(t, {
    get: async (url, config) => {
      const match = url.match(/\/([^/]+)\/comments$/);
      assert.ok(match, `GET không mong đợi: ${url}`);
      assert.equal(config.params.fields, 'id,from{id}');
      if (match[1] === 'c-gone') throw Object.assign(new Error('gone'), { response: { status: 400, data: { error: { code: 100, error_subcode: 33, message: 'Object does not exist' } } } });
      if (match[1] === 'c-flaky') throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      return { data: { data: ownerReplied.has(match[1]) ? [{ id: 'r-own', from: { id: pageId } }] : [{ id: 'r-x', from: { id: 'u9' } }] } };
    },
    post: async (url, data) => { posted.push({ url, message: data.message }); return { data: { id: `reply-${posted.length}` } }; }
  });

  for (const id of ['c-wait', 'c-owner', 'c-gone', 'c-flaky']) await service.handleComment(pageId, comment(id, 'giá sao shop'));
  assert.equal(posted.length, 0, 'Có thời gian chờ thì không trả lời ngay');
  assert.equal((await logOf(pageId, 'c-wait')).status, 'waiting');
  assert.equal((await processedOf(pageId, 'c-wait')).status, 'waiting');
  const listed = (await service.listLogs(pageId)).find((row) => row.comment_id === 'c-wait');
  assert.ok(listed.auto_reply_at, 'Danh sách báo giờ tool sẽ tự trả lời');
  assert.ok(new Date(listed.auto_reply_at) > new Date(listed.created_at));

  const settings = await core.getPageSettings(pageId);
  assert.equal(await service.processWaitingComments(pageId, settings), 0, 'Chưa đủ 5 phút');

  for (const id of ['c-wait', 'c-owner', 'c-gone', 'c-flaky']) await ageWaiting(pageId, id, 6);
  await service.processWaitingComments(pageId, settings);
  assert.deepEqual(posted.map((p) => p.url.match(/\/([^/]+)\/comments$/)[1]), ['c-wait']);
  assert.equal(posted[0].message, 'Dạ Lan nhắn Page giúp em nha');
  assert.equal((await logOf(pageId, 'c-wait')).status, 'done');
  assert.equal((await logOf(pageId, 'c-owner')).error, 'owner_replied');
  assert.equal((await processedOf(pageId, 'c-owner')).status, 'skipped');
  assert.equal((await logOf(pageId, 'c-gone')).error, 'comment_deleted');
  assert.equal((await processedOf(pageId, 'c-flaky')).status, 'waiting', 'Không kiểm tra được thì để lần quét sau');
  assert.equal((await logOf(pageId, 'c-flaky')).status, 'waiting');
});

test('Chủ Page tự trả lời trong tool: đăng dưới tên Page, ghi người trả lời, tool không tự trả lời nữa', async (t) => {
  const pageId = 'control-page-2';
  await preparePage(pageId, { aiEnabled: true, replyDelayMinutes: 10 });
  const posted = [];
  useMocks(t, {
    post: async (url, data) => { posted.push({ url, message: data.message }); return { data: { id: `manual-reply-${posted.length}` } }; }
  });
  await service.handleComment(pageId, comment('m1', 'đèn này lắp chung cư được không', { id: 'u2', name: 'Hà' }));
  const log = await logOf(pageId, 'm1');
  assert.equal(log.status, 'waiting');

  await assert.rejects(service.manualReply(pageId, log.id, '   ', 'Mai'), /nhập nội dung/);
  const updated = await service.manualReply(pageId, log.id, 'Dạ được ạ, chị nhắn Page để em tư vấn nha', 'Mai Phương');
  assert.equal(posted.length, 1);
  assert.match(posted[0].url, /\/m1\/comments$/);
  assert.equal(updated.status, 'done');
  assert.equal(updated.replied_by, 'Mai Phương');
  assert.equal(updated.reply_comment_id, 'manual-reply-1');
  assert.equal((await processedOf(pageId, 'm1')).status, 'done');

  await assert.rejects(service.manualReply(pageId, log.id, 'Trả lời lần hai', 'Mai'), (error) => error.status === 409);
  await ageWaiting(pageId, 'm1', 30);
  assert.equal(await service.processWaitingComments(pageId, await core.getPageSettings(pageId)), 0);
  assert.equal(posted.length, 1, 'Không trả lời lần nữa');

  // Bình luận đã bỏ qua (vd đang tắt) vẫn tự trả lời được
  await core.savePageSettings(pageId, { aiEnabled: false, onlyTemplates: false }, 'test');
  await service.handleComment(pageId, comment('m2', 'shop ơi', { id: 'u3', name: 'Tú' }));
  const skipped = await logOf(pageId, 'm2');
  assert.equal(skipped.error, 'reply_disabled');
  await service.manualReply(pageId, skipped.id, 'Dạ em đây ạ', 'Mai');
  assert.equal((await logOf(pageId, 'm2')).status, 'done');
});

test('Lỗi Facebook khi tự trả lời: báo lỗi, giữ trạng thái cũ để thử lại được', async (t) => {
  const pageId = 'control-page-3';
  await preparePage(pageId, { aiEnabled: true, replyDelayMinutes: 5 });
  let fail = true;
  useMocks(t, {
    post: async () => {
      if (fail) throw Object.assign(new Error('Bad'), { response: { status: 400, data: { error: { code: 200, message: 'Permissions error' } } } });
      return { data: { id: 'ok-1' } };
    }
  });
  await service.handleComment(pageId, comment('f1', 'còn hàng không'));
  const log = await logOf(pageId, 'f1');
  await assert.rejects(service.manualReply(pageId, log.id, 'Dạ còn ạ', 'Mai'), /Permissions error/);
  assert.equal((await processedOf(pageId, 'f1')).status, 'waiting');
  assert.equal((await logOf(pageId, 'f1')).status, 'waiting');
  fail = false;
  await service.manualReply(pageId, log.id, 'Dạ còn ạ', 'Mai');
  assert.equal((await logOf(pageId, 'f1')).status, 'done');
});

test('AI soạn giúp: soạn như chế độ AI kể cả khi Page tắt; AI lỗi thì dùng mẫu', async (t) => {
  const pageId = 'control-page-4';
  await preparePage(pageId, {});
  await service.createTemplate(pageId, ADMIN, { name: 'Giá', keywords: 'giá', content: 'Dạ {ten} ơi, mình định lắp ở đâu ạ?', mode: 'exact' }, { requireApproval: false });
  let aiFails = false;
  useMocks(t, {
    get: async () => ({ data: { message: 'Đèn năng lượng mặt trời 200W' } }),
    ai: async () => {
      if (aiFails) throw new Error('AI chưa được cấu hình. Hãy vào Cài đặt để thêm AI API Key.');
      return JSON.stringify({ sentiment: 'purchase', template_id: null, reply: 'Dạ đèn lắp chung cư được ạ, mình nhắn Page để em tư vấn nha' });
    }
  });
  await service.handleComment(pageId, comment('d1', 'lắp chung cư được không', { id: 'u5', name: 'Minh' }));
  await service.handleComment(pageId, comment('d2', 'giá sao', { id: 'u6', name: 'Lan' }));
  const draft = await service.draftReplyForLog(pageId, (await logOf(pageId, 'd1')).id);
  assert.equal(draft.reply, 'Dạ đèn lắp chung cư được ạ, mình nhắn Page để em tư vấn nha');

  aiFails = true;
  const fallback = await service.draftReplyForLog(pageId, (await logOf(pageId, 'd2')).id);
  assert.equal(fallback.reply, 'Dạ Lan ơi, mình định lắp ở đâu ạ?');
  const none = await service.draftReplyForLog(pageId, (await logOf(pageId, 'd1')).id);
  assert.equal(none.reply, '');
  assert.match(none.note, /AI chưa soạn được/);
});

test('Bình luận đang chờ: "Không tự trả lời" và "Để tool trả lời ngay"', async (t) => {
  const pageId = 'control-page-5';
  await preparePage(pageId, { onlyTemplates: true, replyDelayMinutes: 15 });
  await service.createTemplate(pageId, ADMIN, { name: 'Chung', keywords: '', content: 'Cảm ơn {ten} nha', mode: 'exact' }, { requireApproval: false });
  const posted = [];
  useMocks(t, { post: async (url, data) => { posted.push(data.message); return { data: { id: `w-${posted.length}` } }; } });
  await service.handleComment(pageId, comment('w1', 'hay quá', { id: 'u7', name: 'Hoa' }));
  await service.handleComment(pageId, comment('w2', 'đẹp', { id: 'u8', name: 'Sơn' }));

  const cancelled = await service.resolveWaiting(pageId, (await logOf(pageId, 'w1')).id, 'cancel');
  assert.equal(cancelled.status, 'skipped');
  assert.equal(cancelled.error, 'owner_skipped');
  await assert.rejects(service.resolveWaiting(pageId, cancelled.id, 'now'), (error) => error.status === 409);

  const now = await service.resolveWaiting(pageId, (await logOf(pageId, 'w2')).id, 'now');
  assert.equal(now.status, 'done');
  assert.deepEqual(posted, ['Cảm ơn Sơn nha']);
});

test('Quét nhanh khi trang Hoạt động mở: chỉ đọc bài vừa có bình luận; Facebook giới hạn thì tạm dừng 5 phút', async (t) => {
  const pageId = 'control-page-6';
  await preparePage(pageId, { aiEnabled: true });
  const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
  const commentUrls = [];
  let limited = false;
  useMocks(t, {
    get: async (url) => {
      if (url.endsWith(`/${pageId}/posts`)) {
        if (limited) throw Object.assign(new Error('limit'), { response: { status: 400, data: { error: { code: 32, message: 'Page request limit reached' } } } });
        return { data: { data: [{ id: 'p1', updated_time: oneHourAgo }, { id: 'p2', updated_time: oneHourAgo }] } };
      }
      commentUrls.push(url);
      return { data: { data: [] } };
    }
  });
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });

  await service.pollPage(pageId, { manual: true });
  assert.equal(commentUrls.length, 2, 'Lần đầu quét đầy đủ: xem 3 bài mới nhất');
  Date.now = () => realNow() + 10 * 1000;
  await service.pollPage(pageId, { manual: true });
  assert.equal(commentUrls.length, 2, 'Quét nhanh: bài không có hoạt động mới thì không đọc bình luận');

  limited = true;
  Date.now = () => realNow() + 70 * 1000;
  assert.equal((await service.pollPage(pageId, { manual: true })).reason, 'rate_limited');
  Date.now = () => realNow() + 90 * 1000;
  assert.equal((await service.pollPage(pageId)).reason, 'rate_limited', 'Trong 5 phút không gọi Facebook nữa');
});

test('Thời gian chờ được giới hạn 0–120 phút', async () => {
  const pageId = 'control-page-7';
  await preparePage(pageId);
  assert.equal((await core.savePageSettings(pageId, { replyDelayMinutes: 999 }, 'test')).replyDelayMinutes, 120);
  assert.equal((await core.savePageSettings(pageId, { replyDelayMinutes: -3 }, 'test')).replyDelayMinutes, 0);
  assert.equal((await core.savePageSettings(pageId, { replyDelayMinutes: 'abc' }, 'test')).replyDelayMinutes, 0);
  assert.equal((await core.savePageSettings(pageId, { tone: 'x' }, 'test')).replyDelayMinutes, 0, 'Lưu phần khác không đổi thời gian chờ');
});

test('Script nạp bộ mẫu: đúng tài khoản và Fanpage, không nạp trùng, chạy thử không ghi, đặt giọng văn khi chưa tùy chỉnh', async () => {
  await core.exec(`
    INSERT INTO dbo.AppUsers (username, email, password_hash, display_name, role, status)
    VALUES ('maiphuongdayyy', 'mai@example.com', 'x', 'Mai Phương', 'user', 'active')
  `);
  const user = (await core.exec("SELECT id FROM dbo.AppUsers WHERE username='maiphuongdayyy'")).recordset[0];
  await preparePage('solar-1', null, { userId: String(user.id), name: 'GB Solar' });
  await preparePage('solar-2', null, { userId: String(user.id), name: 'Shop Phụ Kiện' });

  await assert.rejects(importTemplatePack({ username: 'maiphuongdayy', pack: PACK }), /Có phải: maiphuongdayyy/);
  await assert.rejects(importTemplatePack({ username: 'maiphuongdayyy', pack: PACK }), /có 2 Fanpage/);

  const dry = await importTemplatePack({ username: 'maiphuongdayyy', pageQuery: 'gb solar', pack: PACK, dryRun: true });
  assert.equal(dry.added.length, PACK.templates.length);
  assert.equal((await service.listTemplates('solar-1')).length, 0, 'Chạy thử không ghi gì');

  const first = await importTemplatePack({ username: 'maiphuongdayyy', pageQuery: 'GB Solar', pack: PACK });
  assert.equal(first.page.id, 'solar-1');
  assert.equal(first.added.length, PACK.templates.length);
  assert.equal(first.toneApplied, true);
  const saved = await service.listTemplates('solar-1');
  assert.equal(saved.length, PACK.templates.length);
  assert.ok(saved.every((tpl) => tpl.status === 'approved' && tpl.active));
  assert.equal(saved.find((tpl) => tpl.name.startsWith('Phản ánh lỗi')).mode, 'exact');
  const settings = await core.getPageSettings('solar-1');
  assert.equal(settings.tone, PACK.tone);
  assert.equal(settings.aiEnabled || settings.onlyTemplates, false, 'Script không tự bật trả lời');

  const second = await importTemplatePack({ username: 'maiphuongdayyy', pageQuery: 'solar-1', pack: PACK });
  assert.equal(second.added.length, 0);
  assert.equal(second.skipped.length, PACK.templates.length);
  assert.equal(second.toneApplied, false, 'Giọng văn đã tùy chỉnh thì giữ nguyên');
  assert.equal((await service.listTemplates('solar-1')).length, PACK.templates.length);
  assert.equal((await service.listTemplates('solar-2')).length, 0, 'Page khác không bị đụng tới');
});

test.after(() => {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {}
});
