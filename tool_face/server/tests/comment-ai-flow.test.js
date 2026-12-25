/**
 * Kiểm thử trọn luồng AI Bình luận với Facebook / AI giả lập: nhận bình luận → soạn → đăng → ghi nhật ký,
 * tự thử lại, quét định kỳ, đề xuất 24 giờ, lấy thông tin Page, thử trả lời.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comment-ai-flow-'));
process.env.USE_SQLITE = 'true';
process.env.APP_DATA_DIR = dataDir;
process.env.SESSION_SECRET = 'comment-ai-flow-test-secret-with-at-least-32-characters';
process.env.REPLY_MIN_GAP_MS = '0';

const axios = require('axios');
const service = require('../src/utils/CommentAiService');
const core = require('../src/utils/CommentAiCore');
const { encryptToken, ensureSchema } = require('../src/utils/FacebookPageConnections');
const { sql } = require('../config/db');

const ADMIN = { id: '1', name: 'Admin', role: 'admin' };

async function preparePage(pageId, settings) {
  await ensureSchema();
  await core.exec(`
    INSERT INTO dbo.FacebookPages (facebook_user_id, page_id, page_name, page_access_token_encrypted, tasks_json, updated_at)
    VALUES (@userId, @pageId, @name, @token, @tasks, @now)
  `, [
    ['userId', sql.VarChar(64), 'flow-user'],
    core.PAGE(pageId),
    ['name', sql.NVarChar(200), 'Shop Thử'],
    ['token', sql.NVarChar(sql.MAX), encryptToken('flow-page-token')],
    ['tasks', sql.NVarChar(sql.MAX), '[]'],
    ['now', sql.DateTime2, new Date()]
  ]);
  if (settings) await core.savePageSettings(pageId, settings, 'test');
}

const addTemplate = (pageId, body) => service.createTemplate(pageId, ADMIN, body, { requireApproval: false });

// Thay axios / AI trong một test, tự khôi phục sau đó
function useMocks(t, { get, post, del, ai } = {}) {
  const original = { get: axios.get, post: axios.post, delete: axios.delete, callAi: core.callAi };
  axios.get = get || (async (url) => { throw new Error(`GET không mong đợi: ${url}`); });
  axios.post = post || (async (url) => { throw new Error(`POST không mong đợi: ${url}`); });
  axios.delete = del || (async (url) => { throw new Error(`DELETE không mong đợi: ${url}`); });
  core.callAi = ai || (async () => { throw new Error('Không được gọi AI trong test này'); });
  t.after(() => {
    axios.get = original.get;
    axios.post = original.post;
    axios.delete = original.delete;
    core.callAi = original.callAi;
  });
}

async function logOf(pageId, commentId) {
  return (await core.exec('SELECT * FROM dbo.CommentAiLogs WHERE page_id=@pageId AND comment_id=@commentId', [
    core.PAGE(pageId), ['commentId', sql.VarChar(100), commentId]
  ])).recordset[0];
}

async function processedOf(pageId, commentId) {
  return (await core.exec('SELECT * FROM dbo.CommentAiProcessedComments WHERE page_id=@pageId AND comment_id=@commentId', [
    core.PAGE(pageId), ['commentId', sql.VarChar(100), commentId]
  ])).recordset[0];
}

const comment = (id, message, from = { id: 'u1', name: 'Lan' }, postId = 'post-1') => ({ comment_id: id, post_id: postId, message, from });

test('Chế độ AI: bình luận khớp mẫu nguyên văn được đăng đúng mẫu, không gọi AI, lưu ID phản hồi để xóa được trên Facebook', async (t) => {
  const pageId = 'flow-page-1';
  await preparePage(pageId, { aiEnabled: true, vars: { sdt_shop: '0901234567' } });
  await addTemplate(pageId, { name: 'Báo giá', keywords: 'giá, bao nhiêu', content: 'Chào {ten}, áo giá 199k, gọi {sdt_shop} nhé', mode: 'exact' });
  const posted = [];
  useMocks(t, {
    post: async (url, data) => {
      posted.push({ url, data });
      return { data: { id: 'reply-1' } };
    },
    del: async (url, config) => {
      assert.match(url, /reply-1$/);
      assert.equal(config.params.access_token, 'flow-page-token');
      return { data: { success: true } };
    }
  });

  assert.equal(await service.handleComment(pageId, comment('c1', 'giá bao nhiêu shop'), 'webhook'), true);
  assert.equal(posted.length, 1);
  assert.match(posted[0].url, /\/c1\/comments$/);
  assert.equal(posted[0].data.message, 'Chào Lan, áo giá 199k, gọi 0901234567 nhé');
  const log = await logOf(pageId, 'c1');
  assert.equal(log.status, 'done');
  assert.equal(log.kind, 'template');
  assert.equal(log.reply_comment_id, 'reply-1');
  assert.equal((await processedOf(pageId, 'c1')).status, 'done');

  // Cùng bình luận đến lần nữa (webhook + quét): không trả lời lại
  assert.equal(await service.handleComment(pageId, comment('c1', 'giá bao nhiêu shop'), 'poll'), false);
  assert.equal(posted.length, 1);

  // Xóa phản hồi trên Facebook rồi xóa dòng nhật ký; bình luận vẫn được đánh dấu đã xử lý
  assert.equal(await service.deleteLog(pageId, log.id, 'reply', 'member'), true);
  assert.equal(await logOf(pageId, 'c1'), undefined);
  assert.equal(await service.handleComment(pageId, comment('c1', 'giá bao nhiêu shop'), 'poll'), false);
});

test('Chế độ "Chỉ theo mẫu" không bao giờ gọi AI: mẫu chung trả lời bình luận không khớp, mẫu "AI viết lại" gửi nguyên văn', async (t) => {
  const pageId = 'flow-page-2';
  await preparePage(pageId, { onlyTemplates: true });
  const posted = [];
  useMocks(t, { post: async (url, data) => { posted.push(data.message); return { data: { id: `r-${posted.length}` } }; } });

  const preview = await service.previewReply(pageId, 'shop ơi còn hàng không');
  assert.equal(preview.skipped, true);
  assert.match(preview.reason, /Không có mẫu phù hợp/);

  await addTemplate(pageId, { name: 'Ship', keywords: 'ship', content: 'Shop giao toàn quốc 2-3 ngày bạn nhé', mode: 'guided' });
  await addTemplate(pageId, { name: 'Chung', keywords: '', content: 'Cảm ơn {ten}, shop sẽ nhắn tin cho bạn ngay nhé', mode: 'exact' });

  await service.handleComment(pageId, comment('c2a', 'áo đẹp quá', { id: 'u2', name: 'Minh' }));
  await service.handleComment(pageId, comment('c2b', 'có ship tỉnh không', { id: 'u3', name: 'Hà' }));
  assert.deepEqual(posted, ['Cảm ơn Minh, shop sẽ nhắn tin cho bạn ngay nhé', 'Shop giao toàn quốc 2-3 ngày bạn nhé']);
});

test('Lỗi AI tạm thời được tự thử lại sau 2 phút; lỗi trong lúc gửi lên Facebook thì không thử lại để tránh trả lời hai lần', async (t) => {
  const pageId = 'flow-page-3';
  await preparePage(pageId, { aiEnabled: true });
  let aiCalls = 0;
  let failAi = true;
  let failPost = false;
  const posted = [];
  useMocks(t, {
    get: async () => ({ data: { message: '' } }), // nội dung bài đăng
    ai: async () => {
      aiCalls++;
      if (failAi) throw Object.assign(new Error('timeout of 30000ms exceeded'), { code: 'ECONNABORTED' });
      return JSON.stringify({ sentiment: 'neutral', template_id: null, reply: 'Dạ shop cảm ơn bạn, bạn nhắn tin cho Page để được tư vấn nhé' });
    },
    post: async (url, data) => {
      if (failPost) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
      posted.push({ url, message: data.message });
      return { data: { id: `reply-${posted.length}` } };
    }
  });
  const settings = await core.getPageSettings(pageId);

  await service.handleComment(pageId, comment('c3', 'shop ơi tư vấn giúp mình'));
  let state = await processedOf(pageId, 'c3');
  assert.equal(state.status, 'failed');
  assert.equal(Number(state.retryable), 1);
  assert.equal(Number(state.attempts), 1);
  assert.equal((await logOf(pageId, 'c3')).status, 'failed');

  assert.equal(await service.retryFailedComments(pageId, settings), 0, 'Chưa đủ 2 phút thì chưa thử lại');
  failAi = false;
  assert.equal(await service.retryFailedComments(pageId, settings, { now: Date.now() + 3 * 60 * 1000 }), 1);
  assert.equal(posted.length, 1);
  assert.match(posted[0].url, /\/c3\/comments$/);
  state = await processedOf(pageId, 'c3');
  assert.equal(state.status, 'done');
  assert.equal((await logOf(pageId, 'c3')).status, 'done');

  failPost = true;
  await service.handleComment(pageId, comment('c3b', 'shop ơi còn size M không'));
  state = await processedOf(pageId, 'c3b');
  assert.equal(state.status, 'failed');
  assert.equal(Number(state.retryable), 0);
  assert.equal(await service.retryFailedComments(pageId, settings, { now: Date.now() + 3 * 60 * 1000 }), 0);
  assert.ok(aiCalls >= 3);
});

test('Quét: chỉ đọc bình luận của bài có hoạt động mới; quét tay giới hạn 20 giây; trả về số bình luận mới', async (t) => {
  const pageId = 'flow-page-4';
  await preparePage(pageId, { aiEnabled: true });
  await core.exec('UPDATE dbo.CommentAiPageSettings SET poll_since=@since WHERE page_id=@pageId', [
    core.PAGE(pageId), ['since', sql.DateTime2, new Date(Date.now() - 10 * 60 * 1000)]
  ]);
  const now = new Date();
  const old = new Date(Date.now() - 2 * 24 * 3600 * 1000);
  const commentUrls = [];
  const posted = [];
  useMocks(t, {
    get: async (url) => {
      if (url.endsWith(`/${pageId}/posts`)) {
        return { data: { data: [
          { id: 'p-new', updated_time: now.toISOString() },
          { id: 'p-2', updated_time: old.toISOString() },
          { id: 'p-3', updated_time: old.toISOString() },
          { id: 'p-old', updated_time: old.toISOString() }
        ] } };
      }
      if (url.endsWith('/comments')) {
        commentUrls.push(url);
        const data = url.includes('/p-new/')
          ? [{ id: 'c4', message: 'mẫu này còn màu đen không shop', created_time: now.toISOString(), from: { id: 'u4', name: 'Tú' } }]
          : [];
        return { data: { data } };
      }
      if (url.endsWith('/p-new')) return { data: { message: 'Áo thun cotton, có màu đen và trắng' } };
      throw new Error(`GET không mong đợi: ${url}`);
    },
    ai: async () => JSON.stringify({ sentiment: 'purchase', template_id: null, reply: 'Dạ mẫu này còn màu đen bạn nhé, bạn nhắn tin cho Page để chọn size ạ' }),
    post: async (url, data) => { posted.push(data.message); return { data: { id: 'reply-4' } }; }
  });

  const result = await service.pollPage(pageId, { manual: true });
  assert.deepEqual(result, { count: 1 });
  assert.equal(posted.length, 1);
  assert.ok(!commentUrls.some((url) => url.includes('/p-old/')), 'Bài cũ không có hoạt động thì không đọc bình luận');
  assert.equal(commentUrls.length, 3);
  assert.equal(Boolean(Number((await logOf(pageId, 'c4')).post_context_available)), true);

  const again = await service.pollPage(pageId, { manual: true });
  assert.equal(again.skipped, true);
  assert.equal(again.reason, 'recent');
});

test('Đề xuất 24 giờ: AI gom nhóm, bỏ nhóm spam, đánh dấu nhóm đã có mẫu, đổi trạng thái được', async (t) => {
  const pageId = 'flow-page-5';
  await preparePage(pageId, { aiEnabled: true });
  await addTemplate(pageId, { name: 'Báo giá', keywords: 'giá', content: 'Bạn nhắn tin cho Page để nhận báo giá nhé', mode: 'exact' });
  for (const [i, message] of ['giá bao nhiêu', 'giá sao shop', 'áo đẹp quá', 'vay tiền nhanh'].entries()) {
    await service.addLog(pageId, { commentId: `s${i}`, message, status: 'done' });
  }
  useMocks(t, {
    ai: async () => JSON.stringify({ groups: [
      { nhom: 'tu_van_hoi_gia', ten_ngan: 'Hỏi giá', so_luong: 2, vi_du: ['giá bao nhiêu', 'giá sao shop'], tu_khoa: 'giá, bao nhiêu', cach_tra_loi: 'Dạ {ten} ơi, bạn nhắn tin cho Page nhé {bien_la}', kieu_goi_y: 'guided' },
      { nhom: 'spam_quang_cao', ten_ngan: 'Spam', so_luong: 1, vi_du: ['vay tiền nhanh'], tu_khoa: 'vay', cach_tra_loi: 'x', kieu_goi_y: 'exact' },
      { nhom: 'khen', ten_ngan: 'Khen', so_luong: 1, vi_du: ['áo đẹp quá'], tu_khoa: 'đẹp', cach_tra_loi: 'Cảm ơn {ten} nhiều ạ!', kieu_goi_y: 'exact' }
    ] })
  });

  const result = await service.runSuggestions(pageId);
  assert.equal(result.analyzed, 4);
  assert.deepEqual(result.suggestions.map((s) => s.tenNgan), ['Hỏi giá', 'Khen']);
  const price = result.suggestions[0];
  assert.equal(price.daCoMauPhu, true);
  assert.equal(price.cachTraLoi, 'Dạ {ten} ơi, bạn nhắn tin cho Page nhé');
  assert.deepEqual(price.viDu, ['giá bao nhiêu', 'giá sao shop']);
  assert.ok(result.lastSuggestAt);

  const praise = result.suggestions[1];
  assert.equal(praise.daCoMauPhu, false);
  await service.updateSuggestionStatus(pageId, praise.id, 'bo_qua');
  assert.deepEqual((await service.listSuggestions(pageId)).suggestions.map((s) => s.tenNgan), ['Hỏi giá']);
  await assert.rejects(service.updateSuggestionStatus(pageId, praise.id, 'linh_tinh'), /không hợp lệ/);

  await preparePage('flow-page-5b', { aiEnabled: true });
  await assert.rejects(service.runSuggestions('flow-page-5b'), /ít nhất 3 bình luận/);
});

test('Lấy thông tin Page từ Facebook: thử lại trường cơ bản khi bị từ chối, chỉ điền ô trống, giọng văn vẫn tính là chưa tùy chỉnh', async (t) => {
  const pageId = 'flow-page-6';
  await preparePage(pageId);
  const fieldsAsked = [];
  useMocks(t, {
    get: async (url, config) => {
      fieldsAsked.push(config.params.fields);
      if (config.params.fields.includes('hours')) {
        throw Object.assign(new Error('Bad request'), { response: { status: 400, data: { error: { code: 100, message: 'Tried accessing nonexisting field (hours)' } } } });
      }
      return { data: { name: 'Shop Sáu', phone: '0912345678', about: 'Chuyên áo thun cotton', category: 'Quần áo' } };
    }
  });
  const result = await service.refreshFacebookPageInfo(pageId);
  assert.equal(fieldsAsked.length, 2);
  assert.equal(result.settings.vars.sdt_shop, '0912345678');
  assert.equal(result.settings.vars.ten_page, 'Shop Sáu');
  assert.match(result.settings.shop, /Giới thiệu: Chuyên áo thun cotton/);
  assert.equal(result.settings.facebookSources.vars.sdt_shop, 'facebook');
  assert.deepEqual(result.availableFields.sort(), ['about', 'category', 'name', 'phone']);
  assert.equal(result.settings.toneConfigured, false);
});

test('Giờ mở cửa từ Facebook được gom theo ngày liền nhau', () => {
  const hours = {};
  for (const day of ['mon', 'tue', 'wed', 'thu', 'fri']) Object.assign(hours, { [`${day}_1_open`]: '08:00', [`${day}_1_close`]: '17:30' });
  Object.assign(hours, { sat_1_open: '08:00', sat_1_close: '12:00' });
  assert.equal(service.formatFacebookHours(hours), 'T2-T6: 8:00-17:30; T7: 8:00-12:00');
  assert.equal(service.formatFacebookHours(null), '');
});

test('Thử trả lời chạy đúng logic thật: khớp mẫu nguyên văn không gọi AI; Page đang tắt thì có ghi chú', async (t) => {
  const pageId = 'flow-page-7';
  await preparePage(pageId);
  await addTemplate(pageId, { name: 'Ship', keywords: 'ship', content: 'Shop giao hàng toàn quốc bạn nhé', mode: 'exact' });
  useMocks(t);
  const result = await service.previewReply(pageId, 'ship mấy ngày vậy');
  assert.equal(result.skipped, false);
  assert.equal(result.reply, 'Shop giao hàng toàn quốc bạn nhé');
  assert.deepEqual(result.template, { id: result.template.id, name: 'Ship' });
  assert.match(result.note, /Đang tắt tự trả lời/);
});

test('Bình luận AI nhận định tiêu cực: không trả lời; chọn "Ẩn" thì ẩn bình luận trên Facebook', async (t) => {
  const pageId = 'flow-page-8';
  await preparePage(pageId, { aiEnabled: true, negativeAction: 'hide' });
  const calls = [];
  useMocks(t, {
    get: async () => ({ data: { message: '' } }),
    ai: async () => JSON.stringify({ sentiment: 'negative', template_id: null, reply: 'Shop xin lỗi bạn' }),
    post: async (url, data) => { calls.push({ url, data }); return { data: { success: true } }; }
  });
  await service.handleComment(pageId, comment('c8', 'giao hàng chậm quá, thất vọng'));
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/c8$/);
  assert.equal(calls[0].data.is_hidden, true);
  const log = await logOf(pageId, 'c8');
  assert.equal(log.status, 'skipped');
  assert.equal(log.error, 'negative_hidden');
});

test('Mẫu "AI viết lại" mà AI làm mất số điện thoại thì gửi nguyên văn mẫu', async (t) => {
  const pageId = 'flow-page-9';
  await preparePage(pageId, { aiEnabled: true, vars: { sdt_shop: '0907654321' } });
  await addTemplate(pageId, { name: 'Liên hệ', keywords: 'sđt, số điện thoại', content: 'Bạn gọi {sdt_shop} để shop tư vấn nhé', mode: 'guided' });
  const posted = [];
  useMocks(t, {
    ai: async () => 'Dạ bạn liên hệ shop qua tin nhắn nhé',
    post: async (url, data) => { posted.push(data.message); return { data: { id: 'reply-9' } }; }
  });
  await service.handleComment(pageId, comment('c9', 'cho xin sđt shop'));
  assert.deepEqual(posted, ['Bạn gọi 0907654321 để shop tư vấn nhé']);
});

test.after(() => {
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {}
});
