/**
 * Kiểm thử "chỉ tự trả lời bình luận mới": bình luận đăng trước lúc bật tự trả lời, hoặc tới tay tool quá muộn
 * (máy chủ tắt, token lỗi...) thì không bao giờ được tool tự trả lời — chỉ ghi vào Hoạt động để chủ Page tự trả lời.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-ai-new-only-'));
process.env.USE_SQLITE = 'true';
process.env.APP_DATA_DIR = dataDir;
process.env.SESSION_SECRET = 'comment-ai-new-only-test-secret-with-at-least-32-characters';
process.env.REPLY_MIN_GAP_MS = '0';

const axios = require('axios');
const service = require('../src/utils/CommentAiService');
const core = require('../src/utils/CommentAiCore');
const { encryptToken, ensureSchema } = require('../src/utils/FacebookPageConnections');
const { sql } = require('../config/db');

const ADMIN = { id: '1', name: 'Admin', role: 'admin' };
const MIN = 60 * 1000;
const ago = (minutes) => new Date(Date.now() - minutes * MIN);

async function preparePage(pageId, settings) {
  await ensureSchema();
  await core.exec(`
    INSERT INTO dbo.FacebookPages (facebook_user_id, page_id, page_name, page_access_token_encrypted, tasks_json, updated_at)
    VALUES (@userId, @pageId, @name, @token, @tasks, @now)
  `, [
    ['userId', sql.VarChar(64), 'new-only-user'],
    core.PAGE(pageId),
    ['name', sql.NVarChar(200), 'Shop Đèn'],
    ['token', sql.NVarChar(sql.MAX), encryptToken('new-only-page-token')],
    ['tasks', sql.NVarChar(sql.MAX), '[]'],
    ['now', sql.DateTime2, new Date()]
  ]);
  if (settings) await core.savePageSettings(pageId, settings, 'test');
  await service.createTemplate(pageId, ADMIN, { name: 'Chung', keywords: '', content: 'Cảm ơn {ten} nha', mode: 'exact' }, { requireApproval: false });
}

// Giả lập đã bật tự trả lời từ `minutes` phút trước
const setReplySince = (pageId, minutes) => core.exec('UPDATE dbo.CommentAiPageSettings SET reply_since=@at WHERE page_id=@pageId', [
  core.PAGE(pageId), ['at', sql.DateTime2, ago(minutes)]
]);

function useMocks(t, { get, post } = {}) {
  const original = { get: axios.get, post: axios.post, callAi: core.callAi };
  axios.get = get || (async (url) => { throw new Error(`GET không mong đợi: ${url}`); });
  axios.post = post || (async (url) => { throw new Error(`POST không mong đợi: ${url}`); });
  core.callAi = async () => { throw new Error('Không được gọi AI trong test này'); };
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
const comment = (id, createdTime, from = { id: 'u1', name: 'Lan' }) => ({ comment_id: id, post_id: 'post-1', message: 'đẹp quá shop', from, created_time: createdTime });

test('autoReplyBlock: trước mốc bật, quá muộn, không rõ thời điểm, định dạng thời gian của Facebook', () => {
  const now = Date.parse('2026-12-25T09:20:00.000Z');
  const settings = { replySince: '2026-12-25T09:00:00.700Z', replyDelayMinutes: 0 };
  assert.equal(service.autoReplyBlock('2026-12-25T08:59:59+0000', settings, now), 'before_enabled');
  assert.equal(service.autoReplyBlock('2026-12-25T09:00:00+0000', settings, now), null, 'Facebook làm tròn tới giây: cùng giây với lúc bật vẫn tính là mới');
  assert.equal(service.autoReplyBlock('2026-12-25T09:19:00+0000', settings, now), null);
  assert.equal(service.autoReplyBlock(String(Math.floor(Date.parse('2026-12-25T09:18:00Z') / 1000)), settings, now), null, 'Webhook gửi số giây');
  assert.equal(service.autoReplyBlock(Math.floor(Date.parse('2026-12-25T08:00:00Z') / 1000), settings, now), 'before_enabled');
  const tooOld = new Date(now - (service.MAX_LATE_MINUTES + 1) * MIN).toISOString();
  assert.equal(service.autoReplyBlock(tooOld, { ...settings, replySince: null }, now), 'too_old');
  assert.equal(service.autoReplyBlock(tooOld, { replySince: null, replyDelayMinutes: 15 }, now), null, 'Có thời gian chờ thì được trễ thêm đúng bằng thời gian chờ');
  assert.equal(service.autoReplyBlock(undefined, settings, now), null, 'Không rõ thời điểm đăng: coi như mới');
  assert.equal(service.autoReplyBlock('không phải ngày', settings, now), null);
});

test('Bật tự trả lời đặt mốc mới; tắt rồi bật lại đặt mốc mới; Page đang bật từ bản cũ được đặt mốc "bây giờ"', async () => {
  const pageId = 'new-only-page-1';
  await preparePage(pageId);
  assert.equal((await core.getPageSettings(pageId)).replySince, null, 'Chưa bật thì chưa có mốc');

  const before = Date.now();
  const on = await core.savePageSettings(pageId, { onlyTemplates: true }, 'test');
  assert.ok(on.replySince && Date.parse(on.replySince) >= before - 1000, 'Bật: mốc = lúc bật');
  await setReplySince(pageId, 60);
  const switched = await core.savePageSettings(pageId, { aiEnabled: true, onlyTemplates: false }, 'test');
  assert.ok(Date.parse(switched.replySince) < Date.now() - 59 * MIN, 'Đổi cách trả lời (vẫn bật) không đổi mốc');
  await core.savePageSettings(pageId, { aiEnabled: false }, 'test');
  const again = await core.savePageSettings(pageId, { onlyTemplates: true }, 'test');
  assert.ok(Date.parse(again.replySince) >= Date.now() - 5000, 'Tắt rồi bật lại: mốc mới, bình luận lúc tắt không bị trả lời bù');

  // Bản cũ: Page đang bật nhưng chưa có cột mốc
  const legacy = 'new-only-page-legacy';
  await core.exec(`INSERT INTO dbo.CommentAiPageSettings (page_id, ai_enabled, only_templates, updated_at) VALUES (@pageId, 1, 0, @now)`, [
    core.PAGE(legacy), ['now', sql.DateTime2, ago(600)]
  ]);
  const first = await core.getPageSettings(legacy);
  assert.ok(first.replySince && Date.parse(first.replySince) >= Date.now() - 5000, 'Lần đầu đọc sau khi cập nhật: lấy "bây giờ" làm mốc');
  const second = await core.getPageSettings(legacy);
  assert.equal(second.replySince, first.replySince, 'Mốc được lưu, không đổi ở lần đọc sau');
});

test('Bình luận đăng trước lúc bật hoặc quá muộn: chỉ ghi vào Hoạt động, không trả lời, không ẩn; bình luận mới vẫn trả lời', async (t) => {
  const pageId = 'new-only-page-2';
  await preparePage(pageId, { onlyTemplates: true, negativeAction: 'hide' });
  const posted = [];
  useMocks(t, { post: async (url, data) => { posted.push({ url, message: data.message }); return { data: { id: `r-${posted.length}` } }; } });

  await service.handleComment(pageId, comment('old-1', ago(3).toISOString()));
  const old = await logOf(pageId, 'old-1');
  assert.equal(old.status, 'skipped');
  assert.equal(old.error, 'before_enabled');
  assert.ok(old.comment_created_at, 'Lưu thời điểm khách đăng');
  assert.equal((await processedOf(pageId, 'old-1')).reason, 'before_enabled');

  // Bình luận tục tĩu cũ cũng không bị ẩn (không đụng tới bình luận cũ trên Facebook)
  await service.handleComment(pageId, { ...comment('old-2', ago(3).toISOString()), message: 'đm lừa đảo' });
  assert.equal((await logOf(pageId, 'old-2')).error, 'before_enabled');

  await service.handleComment(pageId, comment('new-1', new Date().toISOString(), { id: 'u2', name: 'Hà' }));
  assert.equal((await logOf(pageId, 'new-1')).status, 'done');
  assert.deepEqual(posted.map((p) => p.message), ['Cảm ơn Hà nha'], 'Chỉ bình luận mới được trả lời');

  // Bật từ lâu nhưng bình luận tới tay tool quá muộn (vd máy chủ tắt 2 tiếng)
  await setReplySince(pageId, 300);
  await service.handleComment(pageId, comment('late-1', ago(120).toISOString()));
  assert.equal((await logOf(pageId, 'late-1')).error, 'too_old');
  assert.equal(posted.length, 1);

  // Chủ Page vẫn tự trả lời được bình luận cũ trong tool
  await service.manualReply(pageId, old.id, 'Dạ em cảm ơn chị ạ', 'Mai');
  assert.equal((await logOf(pageId, 'old-1')).status, 'done');
});

test('Webhook gửi bình luận cũ (created_time dạng số giây): không trả lời', async (t) => {
  const pageId = 'new-only-page-3';
  await preparePage(pageId, { aiEnabled: true });
  useMocks(t, { post: async (url) => { throw new Error(`Không được trả lời: ${url}`); } });
  const webhook = (id, createdAt) => ({
    object: 'page',
    entry: [{ id: pageId, changes: [{ field: 'feed', value: {
      item: 'comment', verb: 'add', comment_id: id, post_id: 'post-1', message: 'shop ơi', from: { id: 'u5', name: 'Tú' },
      created_time: Math.floor(createdAt.getTime() / 1000)
    } }] }]
  });
  await service.handleWebhookBody(webhook('wh-old', ago(24 * 60)));
  const log = await logOf(pageId, 'wh-old');
  assert.equal(log.status, 'skipped');
  assert.equal(log.error, 'before_enabled');
});

test('Bình luận đang chờ hoặc đang chờ thử lại mà đã quá muộn: bỏ qua, không gọi Facebook', async (t) => {
  const pageId = 'new-only-page-4';
  await preparePage(pageId, { onlyTemplates: true, replyDelayMinutes: 5 });
  await setReplySince(pageId, 24 * 60);
  // GET/POST mặc định báo lỗi: nếu tool còn kiểm tra hay trả lời thì test hỏng
  useMocks(t);

  await service.handleComment(pageId, comment('wait-old', ago(1).toISOString()));
  assert.equal((await processedOf(pageId, 'wait-old')).status, 'waiting');
  // Máy chủ tắt 3 tiếng: lúc chạy lại đã quá 5 phút chờ + trễ tối đa
  const params = [core.PAGE(pageId), ['commentId', sql.VarChar(100), 'wait-old']];
  await core.exec('UPDATE dbo.CommentAiLogs SET comment_created_at=@at WHERE page_id=@pageId AND comment_id=@commentId', [...params, ['at', sql.DateTime2, ago(180)]]);
  await core.exec('UPDATE dbo.CommentAiProcessedComments SET processed_at=@at WHERE page_id=@pageId AND comment_id=@commentId', [...params, ['at', sql.DateTime2, ago(180)]]);
  await service.processWaitingComments(pageId, await core.getPageSettings(pageId));
  assert.equal((await processedOf(pageId, 'wait-old')).status, 'skipped');
  assert.equal((await logOf(pageId, 'wait-old')).error, 'too_old');

  // Lỗi tạm thời từ 2 tiếng trước, đang chờ tự thử lại
  await service.addLog(pageId, { kind: 'comment', postId: 'post-1', commentId: 'retry-old', actorId: 'u6', actorName: 'Minh', message: 'còn hàng không', status: 'failed', error: 'timeout', commentCreatedAt: ago(120) });
  await core.exec(`
    INSERT INTO dbo.CommentAiProcessedComments (page_id, comment_id, status, reason, source, attempts, retryable, processed_at)
    VALUES (@pageId, @commentId, 'failed', 'timeout', 'poll', 1, 1, @at)
  `, [core.PAGE(pageId), ['commentId', sql.VarChar(100), 'retry-old'], ['at', sql.DateTime2, ago(10)]]);
  await service.retryFailedComments(pageId, await core.getPageSettings(pageId));
  assert.equal((await processedOf(pageId, 'retry-old')).status, 'skipped');
  assert.equal((await logOf(pageId, 'retry-old')).error, 'too_old');
});

test('Quét định kỳ sau khi máy chủ tắt lâu: không đọc lại bình luận trước lúc bật', async (t) => {
  const pageId = 'new-only-page-5';
  await preparePage(pageId, { onlyTemplates: true });
  const settings = await core.getPageSettings(pageId);
  // Mốc quét cũ từ 1 tiếng trước (vd bật rồi máy chủ tắt / quét lỗi)
  await core.exec('UPDATE dbo.CommentAiPageSettings SET poll_since=@at WHERE page_id=@pageId', [core.PAGE(pageId), ['at', sql.DateTime2, ago(60)]]);
  const sinceParams = [];
  const posted = [];
  const fresh = new Date(Date.now() + 1000).toISOString();
  useMocks(t, {
    get: async (url, config) => {
      if (url.endsWith(`/${pageId}/posts`)) return { data: { data: [{ id: 'p1', updated_time: fresh }] } };
      sinceParams.push(config.params.since);
      return { data: { data: [
        { id: 'poll-new', message: 'đẹp', created_time: fresh, from: { id: 'u7', name: 'Hoa' } },
        { id: 'poll-old', message: 'giá sao', created_time: ago(30).toISOString(), from: { id: 'u8', name: 'Sơn' } }
      ] } };
    },
    post: async (url, data) => { posted.push({ url, message: data.message }); return { data: { id: `pr-${posted.length}` } }; }
  });
  await service.pollPage(pageId);
  assert.ok(sinceParams[0] >= Math.floor(Date.parse(settings.replySince) / 1000), 'Hỏi Facebook từ mốc bật, không phải mốc quét cũ');
  assert.equal(await logOf(pageId, 'poll-old'), undefined, 'Bình luận trước lúc bật không được xử lý');
  assert.deepEqual(posted.map((p) => p.message), ['Cảm ơn Hoa nha']);
});
