require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
// Reloaded config with new Business App credentials: 1397216959190868
const express = require('express');
const cors = require('cors');
const multer = require('multer');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const XLSX = require('xlsx');
const { sql, getPool } = require('../config/db');
const { parseBulkExcel } = require('./modules/excel-parser/excelService');
const { addPostToQueue, removePostFromQueue } = require('../queues/post.queue');
const standaloneScheduler = require('./utils/StandaloneScheduler');
const { getFacebookPageAccessToken } = require('./utils/FacebookPageAccessToken');
const {
  canScheduleOnFacebook,
  schedulePostOnFacebook,
  cancelFacebookScheduledPost
} = require('./utils/FacebookScheduleService');
const {
  saveFacebookUser,
  syncFacebookPages,
  getStoredUserAccessToken,
  getStoredUserAvatar,
  saveUserAvatar,
  getConnectedPages,
  saveManualFacebookPage,
  disconnectFacebookPage,
  getConnectedFbAccounts,
  disconnectFbAccount,
  pageAllows,
  syncAllConnectedFbAccounts
} = require('./utils/FacebookPageConnections');
const { getSettings, saveMultipleSettings } = require('./utils/SettingsService');
const telegramAlertService = require('./utils/TelegramAlertService');
const tokenHealthCheckService = require('./utils/TokenHealthCheckService');
const aiConversationService = require('./utils/AiConversationService');
const channelGroupService = require('./utils/ChannelGroupService');
const messengerService = require('./utils/MessengerService');
const autoReplyService = require('./utils/MessengerAutoReplyService');
const iceBreakerService = require('./utils/MessengerIceBreakerService');
const instagramService = require('./utils/InstagramService');
const tiktokService = require('./utils/TikTokService');
const { cleanupTempUploads } = require('./utils/TikTokPuppeteerService');
const commentAiService = require('./utils/CommentAiService');
const { commentAiRouter, facebookWebhookRouter } = require('./modules/comment-ai/comment-ai.routes');

const tokenService = require('./utils/FacebookTokenService');
const reportService = require('./utils/ReportService');
const facebookLoginStatus = require('./utils/FacebookLoginStatusService');

// Sau mỗi lần đồng bộ tin của một hội thoại: kiểm tra và gửi trả lời tự động nếu đang bật
messengerService.onConversationSynced(autoReplyService.processConversation);
// Token Fanpage hỏng → tự lấy lại từ token tài khoản; lấy lại xong → bỏ token cũ trong bộ nhớ đệm
messengerService.onTokenExpired((pageId) => tokenService.requestRenewForPage(pageId));
tokenService.onTokensRenewed(() => messengerService.clearTokenCache());
const {
  AppUserError,
  accountExists,
  changeOwnPassword,
  createUserByActor,
  deleteOwnAccount,
  deleteUserByActor,
  ensureAppUserSchema,
  exportOwnAccount,
  getUserDisplayMap,
  listUsersForActor,
  loginAppUser,
  registerAppUser,
  resetUserPasswordByActor,
  updateOwnProfile,
  updateUserByActor
} = require('./utils/AppUserService');
const { PERMISSIONS, assignableRoles, hasPermission, isTopRole, publicRoles, rolesAtOrAbove, rolesBelow } = require('./utils/Roles');
const aiContentGenerator = require('./utils/AiContentGenerator');
const { POST_STATES, evaluateContentSafety } = require('./utils/PostStateMachine');
const { GROUNDING_RULES, CHAT_FOLLOW_UP_RULE, guardAiText } = require('./utils/AiContentGuard');
// Phần riêng KB-facts (AI Studio): module độc lập — thiếu file hoặc lỗi thì chỉ tắt /api/kb, máy chủ vẫn chạy
let kbModule = null;
try {
  kbModule = require('./modules/kb/kb.routes');
} catch (error) {
  console.warn('[KB-facts] Tạm tắt module KB-facts:', error.message);
}
const { cleanFacebookContent } = aiContentGenerator;
const { callAiChat } = require('./utils/AiClientService');
const aiImageService = require('./utils/AiImageService');
const webSearchService = require('./utils/WebSearchService');
const {
  OAUTH_STATE_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  authConfiguration,
  clearCookie,
  clientOrigin,
  facebookRedirectUri,
  handleWebhookVerification,
  loadSession,
  parseCookies,
  requireAuth,
  requirePermission,
  setCookie,
  signSession,
  webhookVerifyToken,
  webhookVerifyTokenSource
} = require('./middlewares/auth');

const app = express();
// Chỉ domain của tool (CLIENT_ORIGIN, có thể nhiều domain cách nhau dấu phẩy) và localhost được gọi API kèm cookie.
// Trình duyệt gọi cùng domain qua /api nên không cần CORS; website lạ bị chặn đọc dữ liệu đăng nhập.
const allowedOrigins = new Set((process.env.CLIENT_ORIGIN || 'http://localhost:3000')
  .split(',').map((item) => item.trim().replace(/\/$/, '')).filter(Boolean));
app.use(cors({
  origin: (origin, callback) => {
    if (!origin) return callback(null, true);
    const clean = origin.replace(/\/$/, '');
    callback(null, allowedOrigins.has(clean) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(clean));
  },
  credentials: true
}));
app.use(express.json({
  limit: '2mb',
  // Webhook Facebook cần body gốc để xác thực chữ ký X-Hub-Signature-256
  verify: (req, _res, buffer) => {
    if (req.originalUrl.startsWith('/api/webhooks/')) req.rawBody = buffer;
  }
}));
app.use('/api', loadSession);
app.use('/api/comment-ai', commentAiRouter);
if (kbModule) app.use('/api/kb', kbModule.kbRouter);
// Đường Webhook thứ hai dùng chung bộ xử lý của /api/webhooks/messenger (chữ ký theo Meta App của người dùng)
app.post('/api/webhooks/facebook', handleMetaWebhook);
app.use('/api/webhooks/facebook', facebookWebhookRouter);

const mediaDirectory = process.env.APP_DATA_DIR
  ? path.join(process.env.APP_DATA_DIR, 'uploads')
  : path.resolve(__dirname, '../uploads');
fs.mkdirSync(mediaDirectory, { recursive: true });
const memoryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const mediaUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, mediaDirectory),
    filename: (_req, file, callback) => callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!file.mimetype.startsWith('image/') && !file.mimetype.startsWith('video/')) {
      return callback(new Error('Chỉ hỗ trợ tệp hình ảnh hoặc video.'));
    }
    return callback(null, true);
  }
});

function handleMediaUpload(req, res, next) {
  mediaUpload.single('file')(req, res, (error) => {
    if (!error) return next();
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      success: false,
      message: error.code === 'LIMIT_FILE_SIZE' ? 'Tệp vượt quá giới hạn 100 MB.' : error.message
    });
  });
}

function sendApiError(res, label, error, fallback) {
  const message = error.response?.data?.error?.message || error.message || fallback;
  console.error(`[${label}]`, message);
  return res.status(error.response ? 502 : 500).json({ success: false, message: fallback });
}

function localMediaFilename(link) {
  if (typeof link !== 'string' || !link.startsWith('local://')) return null;
  const fileName = link.slice('local://'.length);
  return path.basename(fileName) === fileName && /^[a-f0-9-]+\.[a-z0-9]+$/i.test(fileName) ? fileName : null;
}

let postOwnershipSchema;
async function ensurePostOwnershipSchema() {
  if (!postOwnershipSchema) {
    postOwnershipSchema = getPool().then((pool) => pool.request().query(`
      IF COL_LENGTH('dbo.Posts', 'created_by_user_id') IS NULL
        ALTER TABLE dbo.Posts ADD created_by_user_id varchar(64) NULL;
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name='IX_Posts_created_by_user_id' AND object_id=OBJECT_ID('dbo.Posts'))
        CREATE INDEX IX_Posts_created_by_user_id ON dbo.Posts(created_by_user_id, scheduled_at DESC);
      IF COL_LENGTH('dbo.Posts', 'review_note') IS NULL
        ALTER TABLE dbo.Posts ADD review_note nvarchar(1000) NULL;
      IF COL_LENGTH('dbo.Posts', 'topic_key') IS NULL
        ALTER TABLE dbo.Posts ADD topic_key varchar(100) NULL;
      IF COL_LENGTH('dbo.Posts', 'force_review') IS NULL
        ALTER TABLE dbo.Posts ADD force_review BIT NOT NULL CONSTRAINT DF_Posts_force_review DEFAULT 0;
    `)).catch((error) => {
      postOwnershipSchema = null;
      throw error;
    });
  }
  await postOwnershipSchema;
}

async function userOwnsPage(userId, pageId) {
  const pages = await getConnectedPages(userId);
  return pages.some((page) => String(page.id) === String(pageId));
}

function sendAppUserError(res, label, error) {
  if (error instanceof AppUserError) {
    return res.status(error.status).json({ success: false, code: error.code, message: error.message });
  }
  console.error(`[${label}]`, error.message);
  return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xử lý tài khoản.' });
}

// Phạm vi bài đăng theo role: bài của chính mình + bài của tài khoản cấp thấp hơn.
// Role cao nhất (Admin) xem được cả bài không gắn tài khoản, trừ bài của Admin khác.
function applyPostScope(req, request, column = 'created_by_user_id') {
  request.input('scopeUserId', sql.VarChar(64), String(req.user.sub));
  if (!hasPermission(req.user.role, PERMISSIONS.POSTS_TEAM)) {
    return `${column} = @scopeUserId`;
  }
  if (isTopRole(req.user.role)) {
    const peerRoles = rolesAtOrAbove(req.user.role).map((role) => `'${role}'`).join(', ');
    return `(${column} = @scopeUserId OR ${column} IS NULL OR ${column} NOT IN (SELECT CAST(id AS varchar(64)) FROM AppUsers WHERE role IN (${peerRoles})))`;
  }
  const lowerRoles = rolesBelow(req.user.role).map((role) => `'${role}'`).join(', ');
  if (!lowerRoles) return `${column} = @scopeUserId`;
  return `(${column} = @scopeUserId OR ${column} IN (SELECT CAST(id AS varchar(64)) FROM AppUsers WHERE role IN (${lowerRoles})))`;
}

app.get('/api/auth/status', (_req, res) => {
  const config = authConfiguration();
  return res.json({
    success: true,
    configured: config.configured,
    missing: config.missing
  });
});

// Kiểm tra tài khoản (tên đăng nhập hoặc Gmail) đã tồn tại chưa — dùng cho form đăng nhập / đăng ký
// Giới hạn số lần dò tài khoản (tên đăng nhập / Gmail) cho mỗi IP: 30 lần / phút
const accountCheckHits = new Map();
function accountCheckLimited(ip) {
  const now = Date.now();
  const entry = accountCheckHits.get(ip) || { start: now, count: 0 };
  if (now - entry.start > 60 * 1000) { entry.start = now; entry.count = 0; }
  entry.count += 1;
  accountCheckHits.set(ip, entry);
  if (accountCheckHits.size > 5000) accountCheckHits.clear();
  return entry.count > 30;
}

app.get('/api/auth/check-account', async (req, res) => {
  if (accountCheckLimited(req.ip)) return res.status(429).json({ success: false, message: 'Bạn thử quá nhiều lần. Vui lòng đợi một phút.' });
  const identifier = typeof req.query.identifier === 'string' ? req.query.identifier.trim() : '';
  if (!identifier) return res.status(400).json({ success: false, message: 'Thiếu tên đăng nhập hoặc Gmail.' });
  try {
    return res.json({ success: true, exists: await accountExists(identifier) });
  } catch (error) {
    return sendAppUserError(res, 'Check Account Error', error);
  }
});

app.get('/api/auth/me', async (req, res) => {
  if (!req.user) return res.status(401).json({ authenticated: false });
  let avatar = null;
  if (req.user.sub) {
    try {
      avatar = await getStoredUserAvatar(req.user.sub);
      if (!avatar) {
        const token = await getStoredUserAccessToken(req.user.sub);
        if (token) {
          const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';
          const fbRes = await axios.get(`https://graph.facebook.com/${graphVersion}/me`, {
            params: { fields: 'picture.width(150).height(150)', access_token: token },
            timeout: 5000
          });
          avatar = fbRes.data.picture?.data?.url || null;
          if (avatar) {
            await saveUserAvatar(req.user.sub, avatar);
          }
        }
      }
    } catch (avatarError) {
      console.warn('[Avatar Fetch Warning]', avatarError.message);
    }
  }
  return res.json({
    authenticated: true,
    user: {
      ...req.user.account,
      avatar: avatar || null,
      assignableRoles: assignableRoles(req.user.role)
    }
  });
});

// Đăng nhập Facebook mở trong cửa sổ phụ (?popup=1): kết quả trả về trang /facebook-login-done để báo lại cho tab Tool Face
const FB_POPUP_STATE_SUFFIX = '.popup';
function facebookLoginReturn(popup, query) {
  return `${clientOrigin()}${popup ? '/facebook-login-done' : '/channels'}?${query}`;
}

// Facebook Login: liên kết / đăng nhập lại Facebook cho tài khoản đang đăng nhập (1 chạm lấy lại token)
app.get('/api/auth/facebook', async (req, res) => {
  if (!req.user) {
    return res.redirect(302, `${clientOrigin()}/login?error=session_required`);
  }
  const popup = req.query.popup === '1';
  // Mặc định dùng app chung của tool; ?app=<App ID> để đăng nhập bằng Meta App riêng (mục Nâng cao)
  const requestedApp = typeof req.query.app === 'string' && /^\d{5,20}$/.test(req.query.app) ? req.query.app : null;
  // Mức quyền: full (đầy đủ) | minimal (tối giản: chỉ đăng bài + báo cáo)
  const level = tokenService.normalizeLevel(req.query.level);
  const creds = await tokenService.getMetaAppCredentials(req.user.sub, { appId: requestedApp });
  if (!creds.configured) {
    return res.redirect(302, facebookLoginReturn(popup, 'error=app_not_configured'));
  }

  // state = chuỗi ngẫu nhiên ~ App ID ~ mức quyền (+ .popup): callback đổi mã đăng nhập bằng đúng app đã mở hộp thoại
  const state = `${crypto.randomBytes(32).toString('base64url')}~${creds.appId}~${level}${popup ? FB_POPUP_STATE_SUFFIX : ''}`;
  setCookie(req, res, OAUTH_STATE_COOKIE, state, 10 * 60);
  const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';
  const authorizationUrl = new URL(`https://www.facebook.com/${graphVersion}/dialog/oauth`);
  authorizationUrl.searchParams.set('client_id', creds.appId);
  authorizationUrl.searchParams.set('redirect_uri', facebookRedirectUri());
  authorizationUrl.searchParams.set('response_type', 'code');
  // App chung có Configuration ID (Facebook Login for Business): Facebook hiện hộp cấp quyền gọn theo cấu hình đã duyệt
  const configId = creds.source === 'system' ? (level === 'minimal' ? creds.configMinimal || creds.configFull : creds.configFull) : '';
  if (configId) {
    authorizationUrl.searchParams.set('config_id', configId);
    authorizationUrl.searchParams.set('override_default_response_type', 'true');
  } else {
    authorizationUrl.searchParams.set('scope', tokenService.loginScopes(level));
  }
  authorizationUrl.searchParams.set('auth_type', 'rerequest');
  authorizationUrl.searchParams.set('state', state);
  return res.redirect(302, authorizationUrl.toString());
});

app.get('/api/auth/facebook/callback', async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const requestState = typeof req.query.state === 'string' ? Buffer.from(req.query.state) : Buffer.alloc(0);
  const cookieState = cookies[OAUTH_STATE_COOKIE] ? Buffer.from(cookies[OAUTH_STATE_COOKIE]) : Buffer.alloc(0);
  const stateMatches = requestState.length > 0
    && requestState.length === cookieState.length
    && crypto.timingSafeEqual(requestState, cookieState);
  clearCookie(req, res, OAUTH_STATE_COOKIE);
  const popup = (typeof req.query.state === 'string' && req.query.state.endsWith(FB_POPUP_STATE_SUFFIX))
    || String(cookies[OAUTH_STATE_COOKIE] || '').endsWith(FB_POPUP_STATE_SUFFIX);
  if (!req.user) {
    return res.redirect(`${clientOrigin()}/login?error=session_required`);
  }
  if (req.query.error) {
    return res.redirect(facebookLoginReturn(popup, 'error=oauth_denied'));
  }
  if (!stateMatches || typeof req.query.code !== 'string') {
    return res.redirect(facebookLoginReturn(popup, 'error=oauth_state_invalid'));
  }

  const stateParts = String(req.query.state).replace(FB_POPUP_STATE_SUFFIX, '').split('~');
  const stateAppId = stateParts[1] || null;
  const stateLevel = tokenService.normalizeLevel(stateParts[2]);
  const creds = await tokenService.getMetaAppCredentials(req.user.sub, { appId: stateAppId });
  if (!creds.configured) {
    return res.redirect(facebookLoginReturn(popup, 'error=app_not_configured'));
  }

  try {
    const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';
    const codeResponse = await axios.get(`https://graph.facebook.com/${graphVersion}/oauth/access_token`, {
      params: {
        client_id: creds.appId,
        client_secret: creds.appSecret,
        redirect_uri: facebookRedirectUri(),
        code: req.query.code
      },
      timeout: 15000
    });
    // Đổi sang token dài hạn, lưu nick Facebook và lấy lại toàn bộ token Fanpage
    const result = await tokenService.connectUserToken(req.user.sub, codeResponse.data.access_token, { appId: creds.appId, level: stateLevel });
    console.log(`[Facebook OAuth] Kết nối lại ${result.pages.length} Fanpage cho ${req.user.username} (FB: ${result.fbAccount.id}, app ${creds.appId}, token ${result.tokenType}).`);
    // Đăng nhập được nhưng chưa có Fanpage → tool hiện hướng dẫn tạo Fanpage; thiếu quyền một số tính năng → báo kèm
    // nick / nickId: nick Facebook vừa đăng nhập — tool hiện tên để người dùng biết Facebook có vào nhầm nick không
    const query = new URLSearchParams({ connected: String(result.pages.length), token: result.tokenType, nick: String(result.fbAccount.name || '').slice(0, 80), nickId: result.fbAccount.id });
    if (!result.pages.length) query.set('reason', 'no_pages');
    if (result.missingScopes.length) query.set('missing', result.missingScopes.join(','));
    return res.redirect(facebookLoginReturn(popup, query.toString()));
  } catch (error) {
    if (error.code === 'no_permission') {
      // Facebook không cấp quyền Fanpage (bỏ tích, hoặc app chưa được Meta duyệt quyền nâng cao) → tool hướng dẫn tự tạo token
      console.log(`[Facebook OAuth] ${req.user.username}: đăng nhập được nhưng thiếu quyền ${error.missingScopes.join(',')}.`);
      const query = new URLSearchParams({ connected: '0', reason: 'no_permission', missing: error.missingScopes.join(',') });
      if (error.fbName) query.set('nick', String(error.fbName).slice(0, 80));
      return res.redirect(facebookLoginReturn(popup, query.toString()));
    }
    console.error('[Facebook OAuth Error]', error.response?.data?.error?.message || error.message);
    return res.redirect(facebookLoginReturn(popup, 'error=oauth_failed'));
  }
});

// Giới hạn đăng nhập sai: 8 lần / 15 phút cho mỗi cặp (IP, tài khoản), 30 lần / 15 phút cho mỗi IP.
// Đăng ký: 10 tài khoản / giờ / IP. Lưu trong bộ nhớ (một tiến trình server), đủ chặn dò mật khẩu tự động.
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const loginFailures = new Map();
const registerHits = new Map();
function rateEntry(store, key, windowMs) {
  const now = Date.now();
  let entry = store.get(key);
  if (!entry || now - entry.start > windowMs) {
    entry = { start: now, count: 0 };
    store.set(key, entry);
  }
  if (store.size > 20000) {
    for (const [storedKey, value] of store) if (now - value.start > windowMs) store.delete(storedKey);
  }
  return entry;
}
function loginBlockedFor(ip, identifier) {
  const pair = rateEntry(loginFailures, `p:${ip}|${identifier}`, LOGIN_WINDOW_MS);
  const perIp = rateEntry(loginFailures, `i:${ip}`, LOGIN_WINDOW_MS);
  if (pair.count >= 8 || perIp.count >= 30) {
    return Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (Date.now() - Math.min(pair.start, perIp.start))) / 60000));
  }
  return 0;
}
function recordLoginFailure(ip, identifier) {
  rateEntry(loginFailures, `p:${ip}|${identifier}`, LOGIN_WINDOW_MS).count += 1;
  rateEntry(loginFailures, `i:${ip}`, LOGIN_WINDOW_MS).count += 1;
}
function clearLoginFailures(ip, identifier) {
  loginFailures.delete(`p:${ip}|${identifier}`);
}

// PUBLIC_REGISTRATION=closed: tắt tự đăng ký (Admin / Quản lý vẫn tạo tài khoản ở trang Thành viên)
function publicRegistrationOpen() {
  return String(process.env.PUBLIC_REGISTRATION || 'open').trim().toLowerCase() !== 'closed';
}

// Đăng ký: tài khoản mới luôn là Thành viên; đăng ký xong người dùng tự đăng nhập
app.post('/api/auth/register', async (req, res) => {
  if (!publicRegistrationOpen()) {
    return res.status(403).json({ success: false, code: 'registration_closed', message: 'Tool đang tạm dừng đăng ký tài khoản mới. Vui lòng liên hệ quản trị viên để được cấp tài khoản.' });
  }
  const registerEntry = rateEntry(registerHits, req.ip, 60 * 60 * 1000);
  if (registerEntry.count >= 10) {
    return res.status(429).json({ success: false, message: 'Bạn đã tạo quá nhiều tài khoản từ mạng này. Vui lòng thử lại sau.' });
  }
  try {
    const { username, email, password, confirmPassword } = req.body || {};
    const user = await registerAppUser({ username, email, password, confirmPassword });
    registerEntry.count += 1;
    return res.status(201).json({
      success: true,
      user: { username: user.username, email: user.email },
      message: 'Đăng ký tài khoản thành công! Hãy đăng nhập để bắt đầu.'
    });
  } catch (error) {
    return sendAppUserError(res, 'Register Error', error);
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { identifier, username, password } = req.body || {};
  const loginKey = String(identifier || username || '').trim().toLowerCase().slice(0, 255);
  const waitMinutes = loginBlockedFor(req.ip, loginKey);
  if (waitMinutes) {
    return res.status(429).json({ success: false, code: 'too_many_attempts', message: `Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau khoảng ${waitMinutes} phút.` });
  }
  try {
    const user = await loginAppUser({ identifier: identifier || username, password });
    clearLoginFailures(req.ip, loginKey);
    setCookie(req, res, SESSION_COOKIE, signSession(user), SESSION_TTL_SECONDS);
    return res.json({
      success: true,
      user: { ...user, avatar: null, assignableRoles: assignableRoles(user.role) },
      message: `Đăng nhập thành công! Xin chào ${user.name}.`
    });
  } catch (error) {
    if (error instanceof AppUserError && ['wrong_password', 'account_not_found'].includes(error.code)) {
      recordLoginFailure(req.ip, loginKey);
    }
    return sendAppUserError(res, 'Login Error', error);
  }
});

app.post('/api/auth/logout', (_req, res) => {
  clearCookie(_req, res, SESSION_COOKIE);
  clearCookie(_req, res, OAUTH_STATE_COOKIE);
  return res.json({ success: true });
});

// ═══ HỒ SƠ CÁ NHÂN ═══
app.patch('/api/profile', requireAuth, async (req, res) => {
  try {
    const { displayName, email } = req.body || {};
    const user = await updateOwnProfile(req.user.sub, { displayName, email });
    return res.json({ success: true, user, message: 'Đã cập nhật thông tin cá nhân.' });
  } catch (error) {
    return sendAppUserError(res, 'Update Profile Error', error);
  }
});

app.post('/api/profile/password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body || {};
    await changeOwnPassword(req.user.sub, { currentPassword, newPassword, confirmPassword });
    return res.json({ success: true, message: 'Đã đổi mật khẩu thành công.' });
  } catch (error) {
    return sendAppUserError(res, 'Change Password Error', error);
  }
});

// ═══ XUẤT / XÓA DỮ LIỆU CỦA TÔI (Chính sách quyền riêng tư: người dùng được xem, xuất, xóa dữ liệu) ═══
// Bảng có cột chủ sở hữu là tài khoản tool. Token / cookie không bao giờ được xuất ra.
async function selectOwned(pool, query, userId) {
  try {
    const result = await pool.request().input('userId', sql.VarChar(64), String(userId)).query(query);
    return result.recordset;
  } catch (error) {
    // Bảng chưa được tạo (tính năng chưa dùng lần nào) → coi như không có dữ liệu
    if (/no such table|Invalid object name/i.test(error.message)) return [];
    throw error;
  }
}

app.get('/api/profile/export', requireAuth, async (req, res) => {
  try {
    const userId = String(req.user.sub);
    const pool = await getPool();
    const [account, facebookAccounts, pages, posts, channelGroups, aiConversations, aiDrafts, tiktokAccounts] = await Promise.all([
      exportOwnAccount(userId),
      selectOwned(pool, 'SELECT fb_user_id, fb_name, updated_at FROM dbo.ConnectedFbAccounts WHERE app_user_id=@userId', userId),
      selectOwned(pool, 'SELECT page_id, page_name, category, page_link, fb_account_name, updated_at FROM dbo.FacebookPages WHERE facebook_user_id=@userId', userId),
      selectOwned(pool, 'SELECT id, page_id, platform, content, media_type, media_links, scheduled_at, status, facebook_post_id, created_at, published_at FROM dbo.Posts WHERE created_by_user_id=@userId ORDER BY id DESC', userId),
      selectOwned(pool, 'SELECT id, name, color, page_ids, created_at FROM dbo.ChannelGroups WHERE user_id=@userId', userId),
      selectOwned(pool, 'SELECT id, title, messages_json, created_at, updated_at FROM dbo.AiConversations WHERE user_id=@userId', userId),
      selectOwned(pool, 'SELECT id, batch_id, title, content, hashtags, status, created_at FROM dbo.AiGeneratedDrafts WHERE user_id=@userId', userId),
      selectOwned(pool, 'SELECT id, username, nickname, status, created_at FROM dbo.TikTokAccounts WHERE user_id=@userId', userId)
    ]);
    res.setHeader('Content-Disposition', `attachment; filename="tool-social-du-lieu-${account.username}.json"`);
    return res.json({
      exportedAt: new Date().toISOString(),
      note: 'Dữ liệu tài khoản của bạn trong Tool Social. Token Facebook và cookie TikTok không được xuất vì lý do bảo mật.',
      account,
      facebookAccounts,
      pages,
      posts,
      channelGroups,
      aiConversations: aiConversations.map((row) => ({ ...row, messages: (() => { try { return JSON.parse(row.messages_json || '[]'); } catch { return []; } })(), messages_json: undefined })),
      aiDrafts,
      tiktokAccounts
    });
  } catch (error) {
    return sendAppUserError(res, 'Export Profile Error', error);
  }
});

app.delete('/api/profile', requireAuth, async (req, res) => {
  try {
    const userId = String(req.user.sub);
    // Kiểm tra mật khẩu + điều kiện Admin cuối cùng trước, rồi mới dọn dữ liệu
    const user = await deleteOwnAccount(userId, req.body?.password);
    const pool = await getPool();
    const cleanup = [
      // Bài chưa đăng phải xóa để bộ hẹn giờ không đăng tiếp bằng token của người khác cùng quản lý Page
      'DELETE FROM dbo.PostComments WHERE post_id IN (SELECT id FROM dbo.Posts WHERE created_by_user_id=@userId)',
      'DELETE FROM dbo.Posts WHERE created_by_user_id=@userId',
      'DELETE FROM dbo.FacebookPages WHERE facebook_user_id=@userId',
      'DELETE FROM dbo.ConnectedFbAccounts WHERE app_user_id=@userId',
      'DELETE FROM dbo.FacebookUsers WHERE facebook_user_id=@userId',
      'DELETE FROM dbo.ChannelGroups WHERE user_id=@userId',
      'DELETE FROM dbo.AiConversations WHERE user_id=@userId',
      'DELETE FROM dbo.AiGeneratedDrafts WHERE user_id=@userId',
      'DELETE FROM dbo.TikTokAccounts WHERE user_id=@userId'
    ];
    for (const query of cleanup) {
      await selectOwned(pool, query, userId);
    }
    await tokenService.removeAllUserMetaApps(userId).catch((error) => console.warn('[Delete Account] Meta App:', error.message));
    await messengerService.purgeDisconnectedPageData().catch((error) => console.warn('[Delete Account] Purge:', error.message));
    clearCookie(req, res, SESSION_COOKIE);
    console.log(`[Delete Account] Tài khoản ${user.username} đã tự xóa tài khoản và dữ liệu.`);
    return res.json({ success: true, message: 'Đã xóa tài khoản và toàn bộ dữ liệu của bạn.' });
  } catch (error) {
    return sendAppUserError(res, 'Delete Profile Error', error);
  }
});

// ═══ PHÂN QUYỀN & QUẢN LÝ THÀNH VIÊN (Admin quản lý Quản lý + Thành viên, Quản lý quản lý Thành viên) ═══
app.get('/api/roles', requireAuth, (req, res) => {
  return res.json({ success: true, roles: publicRoles(), assignable: assignableRoles(req.user.role) });
});

app.get('/api/users', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const users = await listUsersForActor(req.user);
    return res.json({ success: true, users, assignable: assignableRoles(req.user.role) });
  } catch (error) {
    return sendAppUserError(res, 'List Users Error', error);
  }
});

app.post('/api/users', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const { username, email, displayName, password, confirmPassword, role } = req.body || {};
    const user = await createUserByActor(req.user, { username, email, displayName, password, confirmPassword, role });
    return res.status(201).json({ success: true, user, message: `Đã tạo tài khoản "${user.username}".` });
  } catch (error) {
    return sendAppUserError(res, 'Create User Error', error);
  }
});

app.patch('/api/users/:id', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const { displayName, email, role, status, password, confirmPassword } = req.body || {};
    const { passwordChanged, ...user } = await updateUserByActor(req.user, req.params.id, { displayName, email, role, status, password, confirmPassword });
    const message = passwordChanged
      ? `Đã cập nhật tài khoản "${user.username}" và đặt mật khẩu mới. Hãy gửi mật khẩu mới cho người dùng.`
      : `Đã cập nhật tài khoản "${user.username}".`;
    return res.json({ success: true, user, message });
  } catch (error) {
    return sendAppUserError(res, 'Update User Error', error);
  }
});

app.post('/api/users/:id/reset-password', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const { password, confirmPassword } = req.body || {};
    await resetUserPasswordByActor(req.user, req.params.id, { password, confirmPassword });
    return res.json({ success: true, message: 'Đã đặt lại mật khẩu.' });
  } catch (error) {
    return sendAppUserError(res, 'Reset Password Error', error);
  }
});

app.delete('/api/users/:id', requirePermission(PERMISSIONS.USERS_MANAGE), async (req, res) => {
  try {
    const user = await deleteUserByActor(req.user, req.params.id);
    return res.json({ success: true, message: `Đã xóa tài khoản "${user.username}".` });
  } catch (error) {
    return sendAppUserError(res, 'Delete User Error', error);
  }
});

const legacyMediaDir = path.resolve(__dirname, '../uploads');
if (legacyMediaDir !== mediaDirectory && fs.existsSync(legacyMediaDir)) {
  app.use('/uploads', express.static(legacyMediaDir));
}
app.use('/uploads', express.static(mediaDirectory));

app.post('/api/media', requireAuth, handleMediaUpload, (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, message: 'Vui lòng chọn ảnh hoặc video.' });
  const isVideo = req.file.mimetype.startsWith('video/') || /\.(mp4|mov|avi|wmv|flv|webm|mkv)$/i.test(req.file.originalname);
  return res.status(201).json({
    success: true,
    mediaLink: `local://${req.file.filename}`,
    previewUrl: `/api/media/${req.file.filename}`,
    fileName: req.file.originalname,
    mediaType: isVideo ? 'video' : 'image',
    size: req.file.size
  });
});

app.get('/api/media/:filename', (req, res) => {
  const fileName = path.basename(req.params.filename);
  let filePath = path.resolve(mediaDirectory, fileName);
  if (!fs.existsSync(filePath)) {
    const legacyPath = path.resolve(__dirname, '../uploads', fileName);
    if (fs.existsSync(legacyPath)) filePath = legacyPath;
  }
  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }
  return res.status(404).json({ success: false, message: 'Tệp tin media không tồn tại.' });
});

app.get('/api/ai/status', requireAuth, async (_req, res) => {
  const settings = await getSettings().catch(() => ({}));
  let effectiveModel = settings.ai_model || process.env.AI_MODEL || 'openai/gpt-oss-120b';
  if (effectiveModel === 'llama-3.3-70b-versatile' || effectiveModel === 'gpt-4o-mini' || effectiveModel.includes('gpt-4') || effectiveModel.includes('gpt-3')) {
    effectiveModel = 'openai/gpt-oss-120b';
  }
  return res.json({
    success: true,
    configured: true,
    model: effectiveModel
  });
});

app.get('/api/ai/conversations', requireAuth, async (req, res) => {
  try {
    const conversations = await aiConversationService.listConversations(req.user.sub);
    return res.json({ success: true, conversations });
  } catch (err) {
    console.error('[AI Conversations List Error]', err);
    return res.status(500).json({ success: false, message: 'Không thể tải danh sách cuộc trò chuyện.' });
  }
});

app.get('/api/ai/conversations/:id', requireAuth, async (req, res) => {
  try {
    const conversation = await aiConversationService.getConversation(req.user.sub, req.params.id);
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Cuộc trò chuyện không tồn tại.' });
    }
    return res.json({ success: true, conversation });
  } catch (err) {
    console.error('[AI Conversation Detail Error]', err);
    return res.status(500).json({ success: false, message: 'Không thể tải chi tiết cuộc trò chuyện.' });
  }
});

app.post('/api/ai/conversations', requireAuth, async (req, res) => {
  try {
    const title = typeof req.body.title === 'string' && req.body.title.trim()
      ? req.body.title.trim()
      : 'Cuộc trò chuyện mới';
    const conversation = await aiConversationService.saveConversation(req.user.sub, {
      title,
      messages: []
    });
    return res.json({ success: true, conversation });
  } catch (err) {
    console.error('[AI Conversation Create Error]', err);
    return res.status(500).json({ success: false, message: 'Không thể tạo cuộc trò chuyện mới.' });
  }
});

app.patch('/api/ai/conversations/:id', requireAuth, async (req, res) => {
  try {
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    if (!title) return res.status(400).json({ success: false, message: 'Tiêu đề không được để trống.' });
    const ok = await aiConversationService.renameConversation(req.user.sub, req.params.id, title);
    if (!ok) return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện để đổi tên.' });
    return res.json({ success: true, message: 'Đã đổi tên thành công.' });
  } catch (err) {
    console.error('[AI Conversation Rename Error]', err);
    return res.status(500).json({ success: false, message: 'Không thể đổi tên cuộc trò chuyện.' });
  }
});

app.delete('/api/ai/conversations/:id', requireAuth, async (req, res) => {
  try {
    const ok = await aiConversationService.deleteConversation(req.user.sub, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: 'Không tìm thấy cuộc trò chuyện để xoá.' });
    return res.json({ success: true, message: 'Đã xoá cuộc trò chuyện thành công.' });
  } catch (err) {
    console.error('[AI Conversation Delete Error]', err);
    return res.status(500).json({ success: false, message: 'Không thể xoá cuộc trò chuyện.' });
  }
});

app.post('/api/ai/chat', requireAuth, async (req, res) => {
  const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
  const conversationId = typeof req.body.conversation_id === 'string' && req.body.conversation_id.trim()
    ? req.body.conversation_id.trim()
    : null;
  const settings = await getSettings().catch(() => ({}));
  const systemPrompt = settings.ai_system_prompt || 'Bạn là trợ lý AI chuyên nghiệp hỗ trợ viết bài đăng Facebook.';

  if (!message) return res.status(400).json({ success: false, message: 'Tin nhắn không được để trống.' });

  // Load existing conversation if id provided
  let conv = null;
  if (conversationId) {
    conv = await aiConversationService.getConversation(req.user.sub, conversationId).catch(() => null);
  }

  // Build history from either DB conversation or request body
  let history = [];
  if (conv && Array.isArray(conv.messages) && conv.messages.length > 0) {
    history = conv.messages
      .filter((item) => ['user', 'assistant'].includes(item.role) && typeof (item.content || item.text) === 'string')
      .slice(-12)
      .map((item) => ({ role: item.role, content: (item.content || item.text).slice(0, 4000) }));
  } else if (Array.isArray(req.body.history)) {
    history = req.body.history
      .filter((item) => ['user', 'assistant'].includes(item.role) && typeof (item.content || item.text) === 'string')
      .slice(-12)
      .map((item) => ({ role: item.role, content: (item.content || item.text).slice(0, 4000) }));
  }

  // Live Web Search & Anti-Hallucination Guardrail
  const enableWebSearch = req.body.enableWebSearch !== false;
  const eventDetails = typeof req.body.eventDetails === 'string' ? req.body.eventDetails.trim() : '';

  let newsContext = '';
  if (eventDetails) {
    newsContext = `\n\n📌 THÔNG TIN SỰ KIỆN DO NGƯỜI DÙNG CUNG CẤP:\n${eventDetails}\n(BẮT BUỘC BÁM SÁT THÔNG TIN NÀY)\n`;
  } else if (enableWebSearch && webSearchService.shouldSearchNews(message)) {
    try {
      newsContext = await webSearchService.getNewsContext(message, 5);
      if (newsContext) {
        console.log('[WebSearchService] Đã tra cứu tin tức thời sự nạp vào AI prompt thành công.');
      }
    } catch (searchErr) {
      console.warn('[WebSearchService Warning]', searchErr.message);
    }
  }

  const antiHallucinationRules = `\n\nQUY TẮC BẮT BUỘC KHI VIẾT BÀI ĐĂNG FACEBOOK:
- TUYỆT ĐỐI KHÔNG dùng ký hiệu Markdown như **in đậm**, *in nghiêng*, hoặc bất kỳ dấu sao (*) nào. Facebook không hỗ trợ định dạng này. Khi cần nhấn mạnh hãy thêm emoji nhẹ hoặc đặt cụm từ trong ngoặc vuông.
- TUYỆT ĐỐI KHÔNG tự bịa đặt các chi tiết sai thực tế (như tỷ số, bàn thắng, sự việc chưa từng xảy ra).
- Nếu có thông tin báo chí hoặc sự kiện người dùng cung cấp ở dưới, BẮT BUỘC phải dựa theo các dữ kiện đó để viết.
- Nếu không có dữ kiện cụ thể, hãy tập trung vào chiều sâu cảm xúc, tri ân và hành trình thay vì bịa tình tiết giả định.

${GROUNDING_RULES}
${CHAT_FOLLOW_UP_RULE}`;
  const finalSystemPrompt = `${systemPrompt}${antiHallucinationRules}`;
  const userMessageToSend = newsContext ? `${message}\n${newsContext}` : message;

  try {
    const { content: rawReply } = await callAiChat({
      messages: [
        { role: 'system', content: finalSystemPrompt },
        ...history,
        { role: 'user', content: userMessageToSend }
      ],
      temperature: 0.7,
      max_tokens: 3000
    });

    if (!rawReply) throw new Error('AI provider returned an empty response.');

    // Làm sạch toàn bộ dấu ** và * không để sót lại cho bài viết Facebook, rồi chặn thông tin AI tự đặt ra
    // (SĐT / website / mã giảm giá không có trong những gì người dùng đã nhắn)
    const guardSource = [message, eventDetails, newsContext, ...history.filter((item) => item.role === 'user').map((item) => item.content)]
      .filter(Boolean)
      .join('\n');
    const guard = guardAiText(cleanFacebookContent(rawReply), guardSource);
    const reply = guard.text;

    // Save both messages into conversation history in DB
    const existingMessages = conv?.messages || [];
    const updatedMessages = [
      ...existingMessages,
      { role: 'user', content: message, createdAt: new Date().toISOString() },
      { role: 'assistant', content: reply, createdAt: new Date().toISOString() }
    ];
    const defaultTitle = message.length > 36 ? message.slice(0, 36) + '...' : message;
    const title = conv?.title || req.body.title || defaultTitle;
    const saved = await aiConversationService.saveConversation(req.user.sub, {
      id: conv?.id || conversationId || undefined,
      title,
      messages: updatedMessages
    });

    return res.json({
      success: true,
      reply,
      conversation_id: saved.id,
      conversation_title: saved.title,
      // Cảnh báo nghi bịa thông tin: giao diện nhắc người dùng kiểm tra trước khi đăng
      warnings: guard.warnings,
      replaced: guard.replaced,
      needsReview: guard.warnings.length > 0
    });
  } catch (error) {
    const errMsg = error.response?.data?.error?.message || error.message;
    console.error('[AI Chat Error]', error.response?.status, errMsg);
    return res.status(502).json({
      success: false,
      message: errMsg || 'Không thể nhận phản hồi từ AI provider. Kiểm tra AI API Key hoặc endpoint trong Cài đặt.'
    });
  }
});

// ═══ AI VIẾT BLOG (bài dài đăng Fanpage) ═══
// mode: 'outline' (chỉ dàn ý: tiêu đề + các mục) | 'full' (viết cả bài, có thể theo dàn ý người dùng đã sửa)
function parseAiJson(text) {
  const raw = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI không trả về đúng định dạng — hãy thử lại.');
  return JSON.parse(raw.slice(start, end + 1));
}

app.post('/api/ai/blog', requireAuth, async (req, res) => {
  const body = req.body || {};
  const topic = String(body.topic || '').trim().slice(0, 500);
  const mode = body.mode === 'outline' ? 'outline' : 'full';
  if (!topic) return res.status(400).json({ success: false, message: 'Hãy nhập chủ đề bài blog.' });
  const audience = String(body.audience || '').trim().slice(0, 200);
  const tone = String(body.tone || 'Chuyên nghiệp, gần gũi').trim().slice(0, 80);
  const length = ['short', 'medium', 'long'].includes(body.length) ? body.length : 'medium';
  const sectionCount = { short: 3, medium: 4, long: 6 }[length];
  const wordsPerSection = { short: 70, medium: 110, long: 150 }[length];
  const outline = Array.isArray(body.outline)
    ? body.outline.map((item) => String(item || '').trim().slice(0, 160)).filter(Boolean).slice(0, 10)
    : [];
  const title = String(body.title || '').trim().slice(0, 200);

  const rules = [
    'Viết bằng tiếng Việt, đăng lên Fanpage Facebook dạng bài dài (blog).',
    'TUYỆT ĐỐI KHÔNG dùng Markdown (**, *, #, gạch đầu dòng bằng *). Facebook không hiển thị định dạng này.',
    'Không bịa số liệu, giá, tên người, sự kiện cụ thể nếu người dùng không cung cấp.',
    GROUNDING_RULES,
    'Chỉ trả về MỘT đối tượng JSON hợp lệ, không thêm chữ nào ngoài JSON.'
  ].join('\n');
  const request = mode === 'outline'
    ? `Lập dàn ý cho bài blog về: "${topic}".${audience ? ` Đối tượng đọc: ${audience}.` : ''} Giọng văn: ${tone}.
Trả về JSON: {"title": "tiêu đề hấp dẫn (dưới 100 ký tự)", "sections": [{"heading": "tên mục"}]} với đúng ${sectionCount} mục.`
    : `Viết bài blog về: "${topic}".${audience ? ` Đối tượng đọc: ${audience}.` : ''} Giọng văn: ${tone}.
${title ? `Tiêu đề đã chọn: "${title}".` : 'Tự đặt tiêu đề hấp dẫn (dưới 100 ký tự).'}
${outline.length ? `Viết đúng theo các mục sau, giữ nguyên thứ tự và tên mục:\n${outline.map((item, index) => `${index + 1}. ${item}`).join('\n')}` : `Chia thành ${sectionCount} mục.`}
Mỗi mục khoảng ${wordsPerSection} chữ, có thể xuống dòng; được dùng emoji vừa phải.
Trả về JSON: {"title": "...", "intro": "đoạn mở bài 2-3 câu", "sections": [{"heading": "...", "body": "..."}], "outro": "kết bài + lời kêu gọi hành động", "hashtags": ["#..."]}`;

  try {
    const { content } = await callAiChat({
      messages: [
        { role: 'system', content: rules },
        { role: 'user', content: request }
      ],
      temperature: 0.7,
      max_tokens: mode === 'outline' ? 800 : 3500
    });
    const data = parseAiJson(content);
    const guardSource = [topic, audience, title, ...outline].filter(Boolean).join('\n');
    const blogReplaced = [];
    const blogWarnings = [];
    const clean = (value, max = 4000) => {
      const guarded = guardAiText(cleanFacebookContent(String(value || '')), guardSource);
      blogReplaced.push(...guarded.replaced);
      for (const warning of guarded.warnings) {
        if (!blogWarnings.some((item) => item.key === warning.key)) blogWarnings.push(warning);
      }
      return guarded.text.trim().slice(0, max);
    };
    const sections = (Array.isArray(data.sections) ? data.sections : [])
      .map((section) => ({ heading: clean(section?.heading, 160), body: mode === 'full' ? clean(section?.body) : '' }))
      .filter((section) => section.heading)
      .slice(0, 10);
    if (!sections.length) throw new Error('AI không trả về mục nào — hãy thử lại.');
    const blogTitle = clean(data.title, 200);
    const blogIntro = mode === 'full' ? clean(data.intro, 2000) : '';
    const blogOutro = mode === 'full' ? clean(data.outro, 2000) : '';
    return res.json({
      success: true,
      mode,
      warnings: blogWarnings,
      replaced: blogReplaced,
      blog: {
        title: blogTitle,
        intro: blogIntro,
        sections,
        outro: blogOutro,
        hashtags: mode === 'full' && Array.isArray(data.hashtags)
          ? data.hashtags.map((tag) => `#${String(tag || '').replace(/^#+/, '').replace(/\s+/g, '')}`).filter((tag) => tag.length > 1).slice(0, 10)
          : []
      }
    });
  } catch (error) {
    const message = error.response?.data?.error?.message || error.message;
    console.error('[AI Blog Error]', message);
    return res.status(502).json({ success: false, message: message || 'AI chưa viết được bài — kiểm tra AI API Key ở Cài đặt.' });
  }
});

// ═══ AI CONTENT GENERATOR API ═══
// /api/ai/generate-draft: tên route trên nhánh AI Studio (KB-facts) — dùng chung một xử lý
app.post(['/api/ai/generate-posts', '/api/ai/generate-draft'], requireAuth, async (req, res) => {
  try {
    const { prompt, tone, includeHashtags, includeEmoji, facts, eventDetails } = req.body;
    // Khách hàng KB chỉ dùng khi module KB-facts đang chạy
    const customerId = kbModule && req.body?.customerId ? String(req.body.customerId).trim() : '';

    // Kiểm tra cách ly dữ liệu: User chỉ được sinh bài bằng facts của khách mình quản lý
    if (customerId && req.user?.role !== 'admin') {
      const hasAccess = await kbModule.kbFactsService.checkUserHasCustomerAccess(req.user.sub, customerId, req.user.role);
      if (!hasAccess) {
        return res.status(403).json({
          success: false,
          message: `Quyền truy cập bị từ chối: Tài khoản không có quyền sử dụng facts của khách hàng '${customerId}'.`
        });
      }
    }

    const result = await aiContentGenerator.generatePosts(req.user.sub, {
      prompt,
      tone: tone || '',
      includeHashtags: includeHashtags !== false,
      includeEmoji: includeEmoji !== false,
      customerId,
      facts: facts || '',
      eventDetails: eventDetails || ''
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error('[AI Generate Posts Error]', error.message, error.response?.data || '');
    const status = error.response?.status === 429 ? 429 : 500;
    let message = error.message;
    if (error.response?.status === 401) {
      message = 'API Key AI (Groq/Gemini) trên server không hợp lệ hoặc đã hết hạn (401). Vui lòng cập nhật key AI mới.';
    }
    return res.status(status).json({ success: false, message });
  }
});

app.post('/api/ai/generate-seeding-comments', requireAuth, async (req, res) => {
  try {
    const { postContent, count = 3, tone } = req.body || {};
    if (!postContent || !postContent.trim()) {
      return res.status(400).json({ success: false, message: 'Vui lòng cung cấp nội dung bài viết.' });
    }
    const comments = await aiContentGenerator.generateSeedingComments({
      postContent: postContent.trim(),
      count: Number(count) || 3,
      tone: tone || 'tự nhiên, thân thiện'
    });
    return res.json({ success: true, comments });
  } catch (error) {
    console.error('[AI Generate Seeding Error]', error.message);
    const status = error.response?.status === 429 ? 429 : 500;
    return res.status(status).json({ success: false, message: error.message });
  }
});

app.get('/api/ai/drafts', requireAuth, async (req, res) => {
  try {
    const status = req.query.status || 'draft';
    const batchId = req.query.batch_id;
    let drafts;
    if (batchId) {
      drafts = await aiContentGenerator.getDraftsByBatch(req.user.sub, batchId);
    } else {
      drafts = await aiContentGenerator.getDrafts(req.user.sub, status);
    }
    return res.json({ success: true, drafts });
  } catch (error) {
    console.error('[AI Drafts Error]', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/api/ai/drafts/:id/regenerate', requireAuth, async (req, res) => {
  try {
    const draft = await aiContentGenerator.regenerateDraft(req.user.sub, parseInt(req.params.id, 10));
    return res.json({ success: true, draft });
  } catch (error) {
    console.error('[AI Regenerate Error]', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.put('/api/ai/drafts/:id', requireAuth, async (req, res) => {
  try {
    const draft = await aiContentGenerator.updateDraft(req.user.sub, parseInt(req.params.id, 10), req.body);
    return res.json({ success: true, draft });
  } catch (error) {
    console.error('[AI Update Draft Error]', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.delete('/api/ai/drafts/:id', requireAuth, async (req, res) => {
  try {
    const deleted = await aiContentGenerator.deleteDraft(req.user.sub, parseInt(req.params.id, 10));
    return res.json({ success: true, deleted });
  } catch (error) {
    console.error('[AI Delete Draft Error]', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ═══ AI IMAGE GENERATOR API ═══
app.post('/api/ai/generate-image', requireAuth, async (req, res) => {
  try {
    let { prompt, title, topic, content, style = 'photorealistic', ratio = '1:1' } = req.body || {};
    if (!prompt || !prompt.trim()) {
      prompt = await aiImageService.generateVisualPrompt({ title, topic, content, style });
    }
    const result = await aiImageService.generateImage({ prompt, style, ratio });
    return res.json({ success: true, ...result });
  } catch (error) {
    console.error('[AI Generate Image Error]', error.message);
    return res.status(500).json({ success: false, message: error.message || 'Không thể tạo ảnh AI.' });
  }
});

app.post('/api/ai/batch-generate-images', requireAuth, async (req, res) => {
  try {
    const { drafts = [], style = 'photorealistic', ratio = '1:1' } = req.body || {};
    if (!Array.isArray(drafts) || drafts.length === 0) {
      return res.status(400).json({ success: false, message: 'Danh sách bài đăng trống.' });
    }

    const results = [];
    for (const draft of drafts) {
      try {
        const visualPrompt = await aiImageService.generateVisualPrompt({
          title: draft.title,
          topic: draft.topic,
          content: draft.content,
          style
        });
        const img = await aiImageService.generateImage({
          prompt: visualPrompt,
          style,
          ratio
        });
        results.push({
          draftId: draft.id || draft.draftId,
          success: true,
          ...img
        });
      } catch (itemErr) {
        results.push({
          draftId: draft.id || draft.draftId,
          success: false,
          message: itemErr.message
        });
      }
    }

    return res.json({
      success: true,
      results,
      count: results.filter(r => r.success).length,
      message: `Đã tạo thành công ${results.filter(r => r.success).length}/${drafts.length} ảnh minh họa AI.`
    });
  } catch (error) {
    console.error('[Batch AI Generate Images Error]', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

app.post('/api/ai/drafts/publish', requireAuth, async (req, res) => {
  try {
    const { drafts: draftItems } = req.body;
    if (!Array.isArray(draftItems) || draftItems.length === 0) {
      return res.status(400).json({ success: false, message: 'Danh sách bài đăng trống.' });
    }

    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const results = [];
    // Chỉ được đăng lên Fanpage đã kết nối với tài khoản đang đăng nhập
    const ownedPageIds = new Set((await getConnectedPages(req.user.sub)).map((page) => String(page.id)));
    // Quản lý / Quản trị viên là người duyệt: bài của họ không phải chờ duyệt
    const isReviewer = hasPermission(req.user.role, PERMISSIONS.POSTS_TEAM);
    let heldForReview = 0;

    for (const item of draftItems) {
      const { draftId, content, scheduledAt, hashtags, mediaType, mediaLinks } = item;
      const pageIds = Array.isArray(item.pageIds) ? item.pageIds.filter((id) => ownedPageIds.has(String(id).trim())) : [];
      if (!content?.trim() || pageIds.length === 0) {
        results.push({ draftId, success: false, message: 'Thiếu nội dung hoặc Fanpage chưa được kết nối với tài khoản của bạn.' });
        continue;
      }

      // Kiểm tra an toàn phía máy chủ (không tin trạng thái do trình duyệt gửi lên):
      // bản nháp BLOCKED không được đăng; PENDING_REVIEW / ngành nhạy cảm phải qua người duyệt;
      // nội dung đã sửa so với bản nháp được quét lại.
      let draftRow = null;
      if (draftId) {
        draftRow = (await pool.request()
          .input('id', sql.Int, Number(draftId) || 0)
          .input('userId', sql.VarChar(64), String(req.user.sub))
          .query('SELECT id, content, status, force_review, safety_notes, topic_key FROM dbo.AiGeneratedDrafts WHERE id = @id AND user_id = @userId')).recordset[0] || null;
        if (!draftRow) {
          results.push({ draftId, success: false, message: 'Không tìm thấy bản nháp AI của bạn.' });
          continue;
        }
      }
      const finalCheck = evaluateContentSafety('', content.trim(), draftRow?.topic_key || '');
      const draftState = String(draftRow?.status || '').toUpperCase();
      if (draftState === POST_STATES.BLOCKED || finalCheck.state === POST_STATES.BLOCKED) {
        results.push({ draftId, success: false, blocked: true, message: 'Bài bị chặn vì có nội dung dễ vi phạm chính sách quảng cáo / tiêu chuẩn cộng đồng. Hãy sửa nội dung rồi tạo lại.' });
        continue;
      }
      const reviewReasons = [];
      if (draftState === POST_STATES.PENDING_REVIEW || Number(draftRow?.force_review) === 1) reviewReasons.push(draftRow?.safety_notes || 'Ngành nhạy cảm cần người duyệt');
      if (finalCheck.state === POST_STATES.PENDING_REVIEW) reviewReasons.push(`Nội dung cần kiểm tra: ${(finalCheck.reasons || []).join('; ') || finalCheck.notes || ''}`);
      const needsReview = reviewReasons.length > 0 && !isReviewer;
      const reviewNote = reviewReasons.length ? reviewReasons.join(' | ').slice(0, 1000) : null;

      // Append hashtags to content
      let finalContent = content.trim();
      if (Array.isArray(hashtags) && hashtags.length > 0) {
        finalContent += '\n\n' + hashtags.join(' ');
      }

      const finalMediaType = ['image', 'video', 'reel', 'story'].includes(mediaType) ? mediaType : 'text';
      const finalMediaLinks = Array.isArray(mediaLinks) ? mediaLinks.filter(Boolean) : [];

      const targetPageIds = [...new Set(pageIds.map(id => String(id).trim()))].filter(id => /^\d+$/.test(id));
      const schedule = scheduledAt ? new Date(scheduledAt) : new Date();
      // Bài chờ duyệt không được hẹn giờ lên Facebook, không vào bộ hẹn giờ — chỉ lên lịch khi được duyệt
      const isFbScheduledCandidate = !needsReview && canScheduleOnFacebook({ mediaType: finalMediaType, scheduledAt: schedule });

      const createdPostIds = [];
      let fbScheduledCount = 0;
      for (const pageId of targetPageIds) {
        try {
          const result = await pool.request()
            .input('pageId_' + pageId, sql.VarChar, pageId)
            .input('ownerId_' + pageId, sql.VarChar(64), req.user.sub)
            .input('content_' + pageId, sql.NVarChar, finalContent)
            .input('mediaType_' + pageId, sql.VarChar, finalMediaType)
            .input('mediaLinks_' + pageId, sql.NVarChar, JSON.stringify(finalMediaLinks))
            .input('scheduledAt_' + pageId, sql.DateTime2, schedule)
            .input('status_' + pageId, sql.VarChar, needsReview ? 'pending_review' : 'pending')
            .input('forceReview_' + pageId, sql.Bit, reviewReasons.length ? 1 : 0)
            .input('reviewNote_' + pageId, sql.NVarChar(1000), reviewNote)
            .input('topicKey_' + pageId, sql.VarChar(100), draftRow?.topic_key || null)
            .query(`INSERT INTO Posts (page_id, content, media_type, media_links, scheduled_at, status, created_by_user_id, force_review, review_note, topic_key) OUTPUT INSERTED.id VALUES (@pageId_${pageId}, @content_${pageId}, @mediaType_${pageId}, @mediaLinks_${pageId}, @scheduledAt_${pageId}, @status_${pageId}, @ownerId_${pageId}, @forceReview_${pageId}, @reviewNote_${pageId}, @topicKey_${pageId});`);
          const postId = result.recordset[0].id;
          createdPostIds.push(postId);
          if (needsReview) continue;

          if (isFbScheduledCandidate) {
            try {
              console.log(`[Publish Draft] Hẹn giờ bài ${postId} trực tiếp qua Facebook Cloud API cho page ${pageId}...`);
              const fbPostId = await schedulePostOnFacebook({
                pageId,
                content: finalContent,
                mediaType: finalMediaType,
                mediaLinks: finalMediaLinks,
                scheduledAt: schedule
              });
              await pool.request()
                .input('id', sql.Int, postId)
                .input('fbId', sql.NVarChar, fbPostId)
                .query("UPDATE Posts SET facebook_post_id = @fbId, status = 'scheduled' WHERE id = @id");
              fbScheduledCount++;
              console.log(`[Publish Draft] Đã hẹn giờ trực tiếp lên Facebook thành công! ID: ${fbPostId}`);
            } catch (fbErr) {
              console.warn(`[Publish Draft] Hẹn giờ Facebook Cloud thất bại cho bài ${postId}, dùng BullMQ fallback:`, fbErr.response?.data?.error?.message || fbErr.message);
            }
          }

          await standaloneScheduler.schedulePost(postId, schedule);
        } catch (err) {
          console.error(`[Publish Draft] Failed for page ${pageId}:`, err.message);
        }
      }

      if (createdPostIds.length === 0) {
        results.push({ draftId, success: false, message: 'Không lưu được bài đăng cho Fanpage đã chọn.' });
        continue;
      }

      // Mark draft as scheduled and save media
      if (draftId) {
        await aiContentGenerator.updateDraft(req.user.sub, draftId, {
          status: needsReview ? POST_STATES.PENDING_REVIEW : 'scheduled',
          scheduled_at: schedule,
          media_type: finalMediaType,
          media_links: finalMediaLinks
        });
      }
      if (needsReview) heldForReview += 1;

      results.push({
        draftId,
        success: true,
        pendingReview: needsReview,
        reviewNote: needsReview ? reviewNote : null,
        postIds: createdPostIds,
        scheduledAt: schedule.toISOString(),
        isFbCloud: fbScheduledCount > 0,
        fbScheduledCount
      });
    }

    const succeeded = results.filter(r => r.success).length;
    const totalCloud = results.filter(r => r.isFbCloud).length;
    let summaryMsg = `Đã xử lý thành công ${succeeded}/${results.length} bài.`;
    if (heldForReview > 0) {
      summaryMsg += ` ${heldForReview} bài thuộc ngành nhạy cảm / cần kiểm tra đã được chuyển sang "Chờ duyệt" — bài chỉ được đăng sau khi Quản lý hoặc Quản trị viên duyệt.`;
    }
    if (totalCloud > 0) {
      summaryMsg += ` Trong đó có ${totalCloud} bài đã đồng bộ trực tiếp lên lịch Facebook Meta (tắt app vẫn tự động đăng đúng giờ)!`;
    }

    return res.json({ success: succeeded > 0, results, message: summaryMsg });
  } catch (error) {
    console.error('[AI Publish Drafts Error]', error.message);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// ═══ SETTINGS API ═══
app.get('/api/settings', requireAuth, async (req, res) => {
  try {
    const settings = await getSettings();
    const userToken = await getStoredUserAccessToken(req.user.sub);
    const pages = await getConnectedPages(req.user.sub);
    const effectiveApiKey = settings.ai_api_key || process.env.AI_API_KEY || '';
    const maskedApiKey = effectiveApiKey && effectiveApiKey.length > 8
      ? `${effectiveApiKey.slice(0, 7)}••••••••${effectiveApiKey.slice(-4)}`
      : (effectiveApiKey ? '••••••••' : '');
    const canManageSystem = hasPermission(req.user.role, PERMISSIONS.SETTINGS_SYSTEM);

    const publicSettings = {
      ai_provider: settings.ai_provider || 'openai',
      ai_model: settings.ai_model || process.env.AI_MODEL || 'gpt-4o-mini',
      ai_api_key_masked: maskedApiKey,
      ai_has_key: Boolean(effectiveApiKey),
      ai_base_url: settings.ai_base_url || process.env.AI_API_BASE_URL || 'https://api.openai.com/v1',
      ai_system_prompt: settings.ai_system_prompt || 'Bạn là trợ lý sáng tạo nội dung chuyên nghiệp cho Fanpage Facebook. Giọng văn tự nhiên, lôi cuốn, chuẩn phong cách viral mạng xã hội.',
      post_interval_minutes: Number(settings.post_interval_minutes) || 15,
      default_hashtags: settings.default_hashtags || '#facebook #marketing #viral #contentcreator',
      default_signature: settings.default_signature || '📌 Hãy bấm Theo dõi Fanpage để không bỏ lỡ những bài viết thú vị tiếp theo!',
      auto_retry_count: Number(settings.auto_retry_count) || 2,
      enable_rgb_effects: settings.enable_rgb_effects !== false,
      telegram_bot_token_masked: (settings.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN || '') ? '••••••••' + (settings.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN || '').slice(-5) : '',
      telegram_has_token: Boolean(settings.telegram_bot_token || process.env.TELEGRAM_BOT_TOKEN),
      telegram_chat_id: settings.telegram_chat_id || process.env.TELEGRAM_CHAT_ID || '',
      telegram_alert_enabled: settings.telegram_alert_enabled !== false && settings.telegram_alert_enabled !== 'false',
      telegram_alert_on_expired: settings.telegram_alert_on_expired !== false && settings.telegram_alert_on_expired !== 'false',
      telegram_alert_on_failed: settings.telegram_alert_on_failed !== false && settings.telegram_alert_on_failed !== 'false'
    };
    // Tài khoản không có quyền cấu hình hệ thống không được thấy thông tin bí mật (dù đã che bớt)
    // (L22/L31) Tên nhà cung cấp, model và endpoint AI cũng là cấu hình nội bộ: chỉ người cấu hình hệ thống thấy
    if (!canManageSystem) {
      delete publicSettings.ai_api_key_masked;
      delete publicSettings.telegram_bot_token_masked;
      delete publicSettings.telegram_chat_id;
      delete publicSettings.ai_provider;
      delete publicSettings.ai_model;
      delete publicSettings.ai_base_url;
    }

    return res.json({
      success: true,
      canManageSystem,
      settings: publicSettings,
      account: {
        ...req.user.account,
        hasAccessToken: Boolean(userToken),
        connectedPagesCount: pages.length
      },
      // Thông tin hạ tầng (phiên bản, loại CSDL, hàng đợi) chỉ dành cho Quản trị viên
      system: canManageSystem ? {
        facebookRedirectUri: facebookRedirectUri(),
        nodeVersion: process.version,
        serverTime: new Date().toISOString(),
        database: process.env.USE_SQLITE === 'true' || process.env.DB_TYPE === 'sqlite' ? 'SQLite' : 'SQL Server',
        queueMode: process.env.DISABLE_REDIS === 'true' ? 'Bộ hẹn giờ trong server' : 'Hàng đợi Redis',
        dbStatus: 'connected',
        queueStatus: 'running'
      } : { serverTime: new Date().toISOString() }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải thông tin cài đặt: ' + error.message });
  }
});

app.post('/api/settings', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (req, res) => {
  try {
    const payload = req.body || {};
    const updates = {};
    if (payload.ai_provider !== undefined) updates.ai_provider = String(payload.ai_provider).trim();
    if (payload.ai_model !== undefined) updates.ai_model = String(payload.ai_model).trim();
    if (payload.ai_api_key !== undefined && payload.ai_api_key.trim()) {
      updates.ai_api_key = String(payload.ai_api_key).trim();
    }
    if (payload.ai_base_url !== undefined) updates.ai_base_url = String(payload.ai_base_url).trim();
    if (payload.ai_system_prompt !== undefined) updates.ai_system_prompt = String(payload.ai_system_prompt).trim();
    if (payload.post_interval_minutes !== undefined) updates.post_interval_minutes = Math.max(1, parseInt(payload.post_interval_minutes, 10) || 15);
    if (payload.default_hashtags !== undefined) updates.default_hashtags = String(payload.default_hashtags).trim();
    if (payload.default_signature !== undefined) updates.default_signature = String(payload.default_signature).trim();
    if (payload.auto_retry_count !== undefined) updates.auto_retry_count = Math.max(0, Math.min(5, parseInt(payload.auto_retry_count, 10) || 2));
    if (payload.enable_rgb_effects !== undefined) updates.enable_rgb_effects = Boolean(payload.enable_rgb_effects);

    // Telegram Bot Settings (Module 2)
    if (payload.telegram_bot_token !== undefined && payload.telegram_bot_token.trim()) {
      updates.telegram_bot_token = String(payload.telegram_bot_token).trim();
    }
    if (payload.telegram_chat_id !== undefined) updates.telegram_chat_id = String(payload.telegram_chat_id).trim();
    if (payload.telegram_alert_enabled !== undefined) updates.telegram_alert_enabled = Boolean(payload.telegram_alert_enabled);
    if (payload.telegram_alert_on_expired !== undefined) updates.telegram_alert_on_expired = Boolean(payload.telegram_alert_on_expired);
    if (payload.telegram_alert_on_failed !== undefined) updates.telegram_alert_on_failed = Boolean(payload.telegram_alert_on_failed);

    await saveMultipleSettings(updates);
    return res.json({ success: true, message: 'Đã lưu cấu hình thành công!' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Không thể lưu cài đặt: ' + error.message });
  }
});

app.post('/api/settings/telegram/test', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (req, res) => {
  try {
    const { botToken, chatId } = req.body || {};
    const result = await telegramAlertService.testConnection(botToken, chatId);
    if (result.success) {
      return res.json({ success: true, message: 'Đã gửi tin nhắn kiểm tra thành công tới Telegram của bạn!' });
    }
    return res.status(400).json({ success: false, message: result.message || 'Không thể gửi tin nhắn kiểm tra Telegram.' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi gửi tin nhắn Telegram: ' + error.message });
  }
});

app.all('/api/channels/health-check', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (req, res) => {
  try {
    const result = await tokenHealthCheckService.runHealthCheck('manual_api');
    return res.json({
      success: result.success !== false,
      summary: result.summary,
      channels: result.summary?.pages || [],
      message: result.message || 'Đã kiểm tra sức khỏe Token hoàn tất.'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi kiểm tra sức khỏe Token: ' + error.message });
  }
});

// ═══ APP CHUNG CỦA TOOL (Meta App mọi người dùng đăng nhập Facebook qua) — chỉ Admin ═══
function metaAppSetupInfo() {
  const origin = clientOrigin();
  let domain = origin;
  try { domain = new URL(origin).hostname; } catch {}
  return {
    domain,
    redirectUri: facebookRedirectUri(),
    webhookUrl: `${origin}/api/webhooks/messenger`,
    verifyToken: webhookVerifyToken(),
    verifyTokenSource: webhookVerifyTokenSource(),
    dataDeletionUrl: `${origin}/api/meta/data-deletion`,
    privacyUrl: `${origin}/privacy/`,
    termsUrl: `${origin}/terms/`
  };
}

app.get('/api/settings/meta-app', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (_req, res) => {
  try {
    return res.json({ success: true, app: await tokenService.getSystemAppInfo(), setup: metaAppSetupInfo() });
  } catch (error) {
    return sendApiError(res, 'System Meta App Error', error, 'Không đọc được Meta App chung.');
  }
});

app.put('/api/settings/meta-app', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (req, res) => {
  try {
    const { appId, appSecret, configFull, configMinimal } = req.body || {};
    const saved = await tokenService.saveSystemApp({ appId, appSecret, configFull, configMinimal });
    return res.json({ success: true, app: saved, setup: metaAppSetupInfo(), message: 'Đã lưu Meta App chung. Mọi người dùng giờ chỉ cần bấm "Kết nối Facebook".' });
  } catch (error) {
    const status = error instanceof tokenService.TokenError ? error.status : 500;
    return res.status(status).json({ success: false, code: error.code || null, message: error.message });
  }
});

app.delete('/api/settings/meta-app', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (_req, res) => {
  try {
    const info = await tokenService.clearSystemApp();
    return res.json({
      success: true,
      app: info,
      setup: metaAppSetupInfo(),
      message: info.configured ? 'Đã xóa app lưu trong Cài đặt — tool đang dùng app khai báo trong file .env.' : 'Đã gỡ Meta App chung.'
    });
  } catch (error) {
    return sendApiError(res, 'System Meta App Error', error, 'Không gỡ được Meta App chung.');
  }
});

app.post('/api/settings/test-ai', requirePermission(PERMISSIONS.SETTINGS_SYSTEM), async (req, res) => {
  try {
    const settings = await getSettings().catch(() => ({}));
    const apiKey = req.body.apiKey?.trim() || settings.ai_api_key || process.env.AI_API_KEY;
    const model = req.body.model?.trim() || settings.ai_model || process.env.AI_MODEL || 'gpt-4o-mini';
    const baseUrl = (req.body.baseUrl?.trim() || settings.ai_base_url || process.env.AI_API_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');

    if (!apiKey) {
      return res.status(400).json({ success: false, message: 'Chưa có API Key để kiểm tra. Hãy nhập API Key trước khi thử nghiệm.' });
    }

    const testRes = await axios.post(`${baseUrl}/chat/completions`, {
      model,
      messages: [{ role: 'user', content: 'Hãy chào ngắn gọn 1 câu và xác nhận AI đã kết nối thành công với công cụ Auto Post Facebook.' }],
      max_tokens: 60
    }, {
      headers: { Authorization: `Bearer ${apiKey}` },
      timeout: 15000
    });

    const reply = testRes.data.choices?.[0]?.message?.content || 'Kết nối thành công!';
    return res.json({ success: true, message: 'Kiểm tra AI thành công!', reply });
  } catch (error) {
    return res.status(502).json({
      success: false,
      message: 'Kiểm tra AI thất bại: ' + (error.response?.data?.error?.message || error.message)
    });
  }
});

app.get('/api/channels', requireAuth, async (req, res) => {
  try {
    const channels = await getConnectedPages(req.user.sub);
    const accounts = await getConnectedFbAccounts(req.user.sub);
    return res.json({ success: true, channels, accounts });
  } catch (error) {
    return sendApiError(res, 'Channels Error', error, 'Không thể tải danh sách Page.');
  }
});

// Đồng bộ Fanpage với Facebook. Nút "Đồng bộ" gửi mode=force (đồng bộ lại ngay); trang Kênh tự gọi mode=auto
// mỗi 10 giây — khi đó chỉ thật sự gọi Facebook tối đa CHANNEL_AUTO_SYNC_MIN_SECONDS/lần cho mỗi tài khoản
// (mặc định 120 giây) để không vượt giới hạn ~200 lời gọi/giờ/người dùng của Graph API.
const CHANNEL_AUTO_SYNC_MIN_MS = Number(process.env.CHANNEL_AUTO_SYNC_MIN_SECONDS || 120) * 1000;
const channelSyncState = new Map(); // app user id -> { lastAt, running }

app.post('/api/channels/sync', requireAuth, async (req, res) => {
  try {
    const userId = String(req.user.sub);
    const force = req.body?.mode !== 'auto';
    const state = channelSyncState.get(userId) || { lastAt: 0, running: null };
    channelSyncState.set(userId, state);
    let results = null;
    if (state.running) {
      // Đang có một lần đồng bộ: bấm tay thì chờ lần đó xong, tự động thì trả dữ liệu hiện có
      if (force) results = await state.running;
    } else if (force || Date.now() - state.lastAt >= CHANNEL_AUTO_SYNC_MIN_MS) {
      state.running = syncAllConnectedFbAccounts(userId).finally(() => {
        state.lastAt = Date.now();
        state.running = null;
      });
      results = await state.running;
    }
    const channels = await getConnectedPages(userId);
    const accounts = await getConnectedFbAccounts(userId);
    return res.json({
      success: true,
      channels,
      accounts,
      results,
      facebookSynced: Boolean(results),
      facebookSyncedAt: state.lastAt ? new Date(state.lastAt).toISOString() : null,
      message: results ? 'Đã đồng bộ lại toàn bộ Fanpage từ các tài khoản Facebook!' : 'Đã cập nhật dữ liệu kênh.'
    });
  } catch (error) {
    return sendApiError(res, 'Channels Sync Error', error, 'Không thể đồng bộ Fanpage.');
  }
});

app.get('/api/channels/accounts', requireAuth, async (req, res) => {
  try {
    const accounts = await getConnectedFbAccounts(req.user.sub);
    return res.json({ success: true, accounts });
  } catch (error) {
    return sendApiError(res, 'Accounts Error', error, 'Không thể tải danh sách tài khoản Facebook.');
  }
});

app.delete('/api/channels/accounts/:fbAccountId', requireAuth, async (req, res) => {
  try {
    const fbAccountId = String(req.params.fbAccountId);
    // Cùng một người kết nối qua 2 Meta App sẽ có 2 ID nick khác nhau (Facebook cấp ID riêng cho từng app) và cùng
    // quản lý các Fanpage đó. Trước khi gỡ: đồng bộ các nick còn lại để Fanpage chúng quản lý được chuyển sang nick đó
    // (không bị xóa). Chỉ dọn tin nhắn / cài đặt của Fanpage khi mọi nick còn lại đồng bộ thành công —
    // tránh xóa nhầm dữ liệu khi Facebook tạm lỗi.
    const handover = await syncAllConnectedFbAccounts(req.user.sub, { excludeFbUserId: fbAccountId })
      .catch((error) => [{ success: false, error: error.message }]);
    const handoverOk = handover.every((item) => item.success !== false);
    await disconnectFbAccount(req.user.sub, fbAccountId);
    if (handoverOk) {
      await messengerService.purgeDisconnectedPageData().catch((error) => console.warn('[Purge Page Data]', error.message));
    } else {
      console.warn(`[Delete FB Account] Không đồng bộ được nick còn lại của user ${req.user.sub} — giữ dữ liệu tin nhắn, không dọn.`);
    }
    const kept = await getConnectedPages(req.user.sub).catch(() => []);
    return res.json({
      success: true,
      keptPages: kept.length,
      message: kept.length
        ? `Đã gỡ nick. ${kept.length} Fanpage vẫn được giữ qua nick Facebook còn lại.`
        : 'Đã gỡ nick Facebook và các Fanpage trực thuộc.'
    });
  } catch (error) {
    return sendApiError(res, 'Delete Account Error', error, 'Không thể xóa tài khoản Facebook.');
  }
});

app.get('/api/channels/check-tokens', requireAuth, async (req, res) => {
  try {
    // Tự lấy lại token trước khi kiểm tra: token Fanpage hỏng được lấy lại từ token tài khoản còn sống
    const renewal = await tokenService.renewAll({ appUserId: req.user.sub, refreshPages: true }).catch(() => []);
    messengerService.clearTokenCache();
    const channels = await getConnectedPages(req.user.sub);
    const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';

    const tokenStatusList = await Promise.all(
      channels.map(async (channel) => {
        try {
          const token = await getFacebookPageAccessToken(channel.id);
          // Test quyền truy cập Page
          const pageCheck = await axios.get(`https://graph.facebook.com/${graphVersion}/${channel.id}`, {
            params: { fields: 'id,name', access_token: token },
            timeout: 8000
          });

          let expiresAt = null;
          let isValid = true;
          let details = 'Token hợp lệ và hoạt động bình thường';

          // Có Meta App của nick sở hữu Fanpage thì gọi debug_token để xem chi tiết hạn dùng
          const pageCreds = await tokenService.getPageAppCredentials(channel.id).catch(() => ({ configured: false }));
          const appToken = pageCreds.configured ? `${pageCreds.appId}|${pageCreds.appSecret}` : null;
          if (appToken) {
            try {
              const debugRes = await axios.get(`https://graph.facebook.com/${graphVersion}/debug_token`, {
                params: { input_token: token, access_token: appToken },
                timeout: 8000
              });
              const debugData = debugRes.data?.data || {};
              isValid = debugData.is_valid !== false;
              if (debugData.expires_at) {
                expiresAt = debugData.expires_at === 0 ? 'Vĩnh viễn (Never)' : new Date(debugData.expires_at * 1000).toLocaleString('vi-VN');
              }
            } catch {}
          }

          return {
            pageId: channel.id,
            name: channel.name,
            status: isValid ? 'active' : 'invalid',
            isValid,
            expiresAt: expiresAt || 'Vĩnh viễn (Page Token)',
            details
          };
        } catch (err) {
          const fbError = err.response?.data?.error;
          const isExpired = fbError?.code === 190 || err.response?.status === 401;
          return {
            pageId: channel.id,
            name: channel.name,
            status: isExpired ? 'expired' : 'error',
            isValid: false,
            expiresAt: 'Đã hết hạn',
            details: fbError?.message || err.message || 'Không thể xác thực quyền quản trị Page'
          };
        }
      })
    );

    return res.json({
      success: true,
      channels: tokenStatusList,
      renewal,
      ...(await tokenService.getTokenStatus(req.user.sub))
    });
  } catch (error) {
    return sendApiError(res, 'Check Tokens Error', error, 'Không thể kiểm tra hạn token.');
  }
});

app.post('/api/channels/manual', requireAuth, async (req, res) => {
  const pageId = String(req.body.pageId || '').trim();
  const pageToken = String(req.body.pageToken || '').trim();
  if (!pageId || !pageToken) {
    return res.status(400).json({ success: false, message: 'Vui lòng nhập Page ID và Page Access Token.' });
  }
  try {
    const channel = await saveManualFacebookPage(req.user.sub, pageId, pageToken);
    return res.status(201).json({ success: true, message: `Đã kết nối Fanpage: ${channel.name}`, channel });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: 'Không thể kết nối Page. Kiểm tra lại Page ID hoặc Page Access Token.',
      detail: error.response?.data?.error?.message || error.message
    });
  }
});

app.post('/api/channels/connect-facebook', requireAuth, async (req, res) => {
  const token = typeof req.body.token === 'string' ? req.body.token.trim() : '';
  if (!token) {
    return res.status(400).json({ success: false, message: 'Vui lòng cung cấp Facebook Access Token.' });
  }

  try {
    const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';
    // Xác thực token, tự đổi sang token dài hạn (nếu đã cấu hình App ID / Secret) rồi nạp toàn bộ Fanpage
    const result = await tokenService.connectUserToken(req.user.sub, token);
    const connectedPages = [...result.pages];
    console.log(`[Connect Facebook] Đã kết nối ${connectedPages.length} Fanpage cho ${req.user.name} (FB: ${result.fbAccount.name}, token ${result.tokenType}).`);

    // Nếu là Page token đơn lẻ
    if (connectedPages.length === 0) {
      try {
        const pageCheck = await axios.get(`https://graph.facebook.com/${graphVersion}/${result.fbAccount.id}`, {
          params: { fields: 'id,name,category', access_token: result.token },
          timeout: 10000
        });
        if (pageCheck.data?.category) {
          const manualPage = await saveManualFacebookPage(req.user.sub, result.fbAccount.id, result.token);
          connectedPages.push(manualPage);
        }
      } catch {}
    }

    const tokenNote = result.tokenType === 'never' || result.tokenType === 'long'
      ? (result.exchanged ? ' Đã tự đổi sang token dài hạn — token Fanpage sẽ không hết hạn.' : ' Token dài hạn — token Fanpage sẽ không hết hạn.')
      : result.appConfigured
        ? ` Chưa đổi được sang token dài hạn: ${result.exchangeError || 'không rõ lý do'}`
        : ' Lưu ý: token này có thể là token ngắn hạn (hết hạn sau 1–2 giờ). Quản trị viên hãy cấu hình App ID & App Secret trong Cài đặt để tool tự đổi sang token dài hạn.';
    return res.json({
      success: true,
      fbUser: result.fbAccount,
      count: connectedPages.length,
      pages: connectedPages,
      reason: connectedPages.length ? null : 'no_pages',
      missingScopes: result.missingScopes,
      tokenType: result.tokenType,
      expiresAt: result.expiresAt,
      exchanged: result.exchanged,
      message: `Kết nối thành công tài khoản Facebook "${result.fbAccount.name}"! Đã đồng bộ ${connectedPages.length} Fanpage.${tokenNote}`
    });
  } catch (error) {
    if (error.code === 'no_permission') {
      return res.status(400).json({
        success: false,
        code: 'no_permission',
        missingScopes: error.missingScopes,
        message: 'Token này chưa có quyền quản lý Fanpage (thiếu pages_show_list). Tạo lại token và tích đủ quyền theo hướng dẫn.'
      });
    }
    const errMsg = error.response?.data?.error?.message || error.message || 'Không thể xác thực Facebook Token.';
    return res.status(400).json({ success: false, message: errMsg });
  }
});

// Trạng thái token từng nick Facebook (loại token, hạn dùng) + khả năng tự gia hạn
app.get('/api/channels/token-status', requireAuth, async (req, res) => {
  try {
    return res.json({ success: true, ...(await tokenService.getTokenStatus(req.user.sub)), loginUrl: '/api/auth/facebook' });
  } catch (error) {
    return sendApiError(res, 'Token Status Error', error, 'Không thể tải trạng thái token.');
  }
});

// Mức độ sẵn sàng của đăng nhập Facebook (thiết lập Meta App → đăng nhập → quyền từng tính năng) cho trang Kênh
// Meta App riêng của người dùng (một hoặc nhiều app): bắt buộc để đăng nhập Facebook qua tool
app.get('/api/channels/my-meta-app', requireAuth, async (req, res) => {
  try {
    const apps = await tokenService.getUserMetaApps(req.user.sub);
    return res.json({ success: true, configured: apps.length > 0, apps });
  } catch (error) {
    return sendApiError(res, 'My Meta App Error', error, 'Không đọc được Meta App của bạn.');
  }
});

app.post('/api/channels/my-meta-app', requireAuth, async (req, res) => {
  try {
    const { appId, appSecret, label } = req.body || {};
    const saved = await tokenService.saveUserMetaApp(req.user.sub, { appId, appSecret, label });
    const apps = await tokenService.getUserMetaApps(req.user.sub);
    return res.json({ success: true, configured: true, appId: saved.appId, apps, message: 'Đã lưu Meta App của bạn. Bấm Đăng nhập Facebook để kết nối Fanpage.' });
  } catch (error) {
    const status = error instanceof tokenService.TokenError ? error.status : 500;
    return res.status(status).json({ success: false, code: error.code || null, message: error.message });
  }
});

app.delete('/api/channels/my-meta-app/:appId', requireAuth, async (req, res) => {
  try {
    await tokenService.removeUserMetaApp(req.user.sub, req.params.appId);
    const apps = await tokenService.getUserMetaApps(req.user.sub);
    return res.json({ success: true, configured: apps.length > 0, apps, message: 'Đã gỡ Meta App khỏi tool.' });
  } catch (error) {
    return sendApiError(res, 'My Meta App Error', error, 'Không gỡ được Meta App.');
  }
});

app.get('/api/channels/facebook-status', requireAuth, async (req, res) => {
  try {
    const status = await facebookLoginStatus.getLoginStatus(req.user.sub, { force: req.query.refresh === '1' });
    const canConfigure = hasPermission(req.user.role, PERMISSIONS.SETTINGS_SYSTEM);
    // Thông số Webhook để mỗi người dán vào Meta App của mình (sự kiện chỉ được xử lý cho Fanpage của chính chủ app)
    const webhook = {
      callbackUrl: `${clientOrigin()}/api/webhooks/messenger`,
      verifyToken: webhookVerifyToken(),
      pageFields: ['messages', 'message_echoes', 'feed'],
      instagramFields: ['messages', 'comments']
    };
    return res.json({ success: true, ...status, canConfigure, webhook });
  } catch (error) {
    return sendApiError(res, 'Facebook Status Error', error, 'Không thể kiểm tra trạng thái đăng nhập Facebook.');
  }
});

// Làm mới ngay: kiểm tra token tài khoản, đổi sang dài hạn nếu được, lấy lại token Fanpage
app.post('/api/channels/token-renew', requireAuth, async (req, res) => {
  try {
    const results = await tokenService.renewAll({ appUserId: req.user.sub, force: true, refreshPages: true });
    const expired = results.filter((item) => item.status === 'expired');
    return res.json({
      success: expired.length === 0,
      results,
      ...(await tokenService.getTokenStatus(req.user.sub)),
      message: results.length === 0
        ? 'Chưa có nick Facebook nào được kết nối bằng token tài khoản.'
        : expired.length
          ? `${expired.length} nick Facebook đã hết hạn — Facebook không cho tự gia hạn token đã hết hạn, hãy đăng nhập lại Facebook.`
          : `Đã làm mới token cho ${results.length} nick Facebook và các Fanpage trực thuộc.`
    });
  } catch (error) {
    return sendApiError(res, 'Token Renew Error', error, 'Không thể làm mới token.');
  }
});

// Hộp "Chọn Fanpage": mọi Fanpage nick đang quản lý trên Facebook + trạng thái đã thêm vào tool
app.get('/api/channels/accounts/:fbAccountId/pages', requireAuth, async (req, res) => {
  try {
    return res.json({ success: true, ...(await tokenService.listAccountPages(req.user.sub, req.params.fbAccountId)) });
  } catch (error) {
    if (error instanceof tokenService.TokenError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    return sendApiError(res, 'Account Pages Error', error, 'Không đọc được danh sách Fanpage từ Facebook.');
  }
});

app.put('/api/channels/accounts/:fbAccountId/pages', requireAuth, async (req, res) => {
  try {
    const pageIds = Array.isArray(req.body?.pageIds) ? req.body.pageIds : [];
    const result = await tokenService.saveAccountPageSelection(req.user.sub, req.params.fbAccountId, pageIds);
    await messengerService.purgeDisconnectedPageData().catch((error) => console.warn('[Purge Page Data]', error.message));
    return res.json({ success: true, ...result, message: `Đã lưu: ${result.connected} Fanpage đang dùng trong tool.` });
  } catch (error) {
    if (error instanceof tokenService.TokenError) return res.status(error.status).json({ success: false, code: error.code, message: error.message });
    return sendApiError(res, 'Account Pages Save Error', error, 'Không lưu được lựa chọn Fanpage.');
  }
});

app.delete('/api/channels/:pageId', requireAuth, async (req, res) => {
  try {
    await disconnectFacebookPage(req.user.sub, req.params.pageId);
    await messengerService.purgeDisconnectedPageData().catch((error) => console.warn('[Purge Page Data]', error.message));
    return res.json({ success: true, message: 'Đã hủy kết nối Fanpage.' });
  } catch (error) {
    return sendApiError(res, 'Disconnect Error', error, 'Không thể hủy kết nối Page.');
  }
});

// ═══ CHANNEL GROUPS (GOM NHÓM FANPAGE) ═══
app.get('/api/channel-groups', requireAuth, async (req, res) => {
  try {
    const groups = await channelGroupService.getGroups(req.user.sub);
    return res.json({ success: true, groups });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tải danh sách nhóm kênh: ' + error.message });
  }
});

app.post('/api/channel-groups', requireAuth, async (req, res) => {
  try {
    const { name, color, pageIds } = req.body || {};
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Tên nhóm kênh không được để trống.' });
    }
    const group = await channelGroupService.createGroup(req.user.sub, { name, color, pageIds });
    return res.status(201).json({ success: true, message: 'Đã tạo nhóm kênh thành công!', group });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi tạo nhóm kênh: ' + error.message });
  }
});

app.put('/api/channel-groups/:id', requireAuth, async (req, res) => {
  try {
    const { name, color, pageIds } = req.body || {};
    if (!name || !name.trim()) {
      return res.status(400).json({ success: false, message: 'Tên nhóm kênh không được để trống.' });
    }
    const group = await channelGroupService.updateGroup(req.user.sub, req.params.id, { name, color, pageIds });
    if (!group) return res.status(404).json({ success: false, message: 'Không tìm thấy nhóm kênh.' });
    return res.json({ success: true, message: 'Đã cập nhật nhóm kênh!', group });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi cập nhật nhóm kênh: ' + error.message });
  }
});

app.delete('/api/channel-groups/:id', requireAuth, async (req, res) => {
  try {
    const ok = await channelGroupService.deleteGroup(req.user.sub, req.params.id);
    if (!ok) return res.status(404).json({ success: false, message: 'Không tìm thấy nhóm kênh để xóa.' });
    return res.json({ success: true, message: 'Đã xóa nhóm kênh thành công!' });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Lỗi xóa nhóm kênh: ' + error.message });
  }
});

// ═══ HỘP THƯ MESSENGER + INSTAGRAM DIRECT (ĐỒNG BỘ 2 CHIỀU VỚI FACEBOOK) ═══
const CONVERSATION_ID_PATTERN = /^[\w.:=-]{3,200}$/;
const messengerImageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => (file.mimetype.startsWith('image/')
    ? callback(null, true)
    : callback(new Error('Chỉ gửi được tệp hình ảnh.')))
});

function handleMessengerImage(req, res, next) {
  messengerImageUpload.single('image')(req, res, (error) => {
    if (!error) return next();
    const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
    return res.status(status).json({
      success: false,
      message: error.code === 'LIMIT_FILE_SIZE' ? 'Ảnh vượt quá giới hạn 10 MB.' : error.message
    });
  });
}

function sendMessengerError(res, label, error) {
  if (error instanceof messengerService.MessengerError) {
    return res.status(error.status).json({ success: false, code: error.code, message: error.message });
  }
  console.error(`[${label}]`, error.message);
  return res.status(500).json({ success: false, message: 'Lỗi máy chủ khi xử lý tin nhắn.' });
}

// Hộp thư chỉ gồm các Fanpage đã kết nối với tài khoản đang đăng nhập
async function getMessengerPages(userId) {
  const unique = new Map();
  for (const page of await getConnectedPages(userId)) {
    if (!unique.has(String(page.id))) unique.set(String(page.id), page);
  }
  return [...unique.values()];
}

// Fanpage mà nick Facebook của người dùng có quyền nhắn tin (MESSAGING / MANAGE): chỉ những Page này mới được đọc
// hội thoại, trả lời, bật trả lời tự động — kể cả khi tài khoản tool khác đã đồng bộ tin của Page đó vào CSDL
async function getMessagingPages(userId) {
  return (await getMessengerPages(userId)).filter((page) => pageAllows(page, 'message'));
}

// Số hội thoại Instagram đã đồng bộ theo Fanpage: "đã liên kết" nhưng 0 hội thoại thường do Meta ẩn tin (Standard Access)
async function countInstagramConversations(pageIds) {
  const counts = new Map();
  if (!pageIds.length) return counts;
  try {
    await messengerService.ensureMessengerSchema();
    const pool = await getPool();
    const request = pool.request();
    pageIds.forEach((id, index) => request.input(`pg${index}`, sql.VarChar(64), String(id)));
    const rows = await request.query(`SELECT page_id, COUNT(*) AS total FROM dbo.MessengerConversations WHERE platform='instagram' AND page_id IN (${pageIds.map((_, index) => `@pg${index}`).join(', ')}) GROUP BY page_id`);
    rows.recordset.forEach((row) => counts.set(String(row.page_id), Number(row.total) || 0));
  } catch (error) {
    console.warn('[Instagram] Không đếm được hội thoại Instagram:', error.message);
  }
  return counts;
}

async function describeMessengerPages(pages) {
  const accounts = await instagramService.listInstagramAccounts(pages.map((page) => String(page.id))).catch(() => []);
  const byPage = new Map(accounts.map((account) => [String(account.pageId), account]));
  const igCounts = await countInstagramConversations([...byPage.keys()]);
  return pages.map((page) => {
    const supportsMessaging = Array.isArray(page.tasks) && page.tasks.includes('MESSAGING');
    let status = messengerService.getPageStatus(page.id, 'messenger');
    // Page không có quyền MESSAGING thì vòng tự đồng bộ bỏ qua: báo rõ lý do thay vì "đang kiểm tra" mãi
    if (status.state === 'unknown' && !supportsMessaging) {
      status = { ...status, state: 'no_permission', message: 'Nick Facebook kết nối Fanpage này không có vai trò nhắn tin (MESSAGING) nên hộp thư không tự đồng bộ. Hãy kết nối lại bằng tài khoản có quyền nhắn tin trên Page.' };
    }
    const instagram = byPage.get(String(page.id));
    const instagramStatus = instagram ? messengerService.getPageStatus(page.id, 'instagram') : null;
    return {
      id: String(page.id),
      name: page.name,
      link: page.link || null,
      supportsMessaging,
      status: status.state,
      statusMessage: status.message,
      syncedAt: status.syncedAt,
      instagram: instagram ? {
        id: instagram.id,
        username: instagram.username,
        profilePictureUrl: instagram.profilePictureUrl,
        status: instagramStatus.state,
        statusMessage: instagramStatus.message,
        conversationCount: igCounts.get(String(page.id)) || 0
      } : null
    };
  });
}

function pageNameMap(pages) {
  return new Map(pages.map((page) => [String(page.id), page.name]));
}

async function getOwnedConversation(req) {
  const conversationId = String(req.params.conversationId || '');
  if (!CONVERSATION_ID_PATTERN.test(conversationId)) return null;
  const conversation = await messengerService.getConversationRow(conversationId);
  if (!conversation) return null;
  const pages = await getMessagingPages(req.user.sub);
  if (!pages.some((page) => String(page.id) === String(conversation.page_id))) return null;
  return conversation;
}

async function conversationPayload(req, conversationId) {
  const pages = await getMessengerPages(req.user.sub);
  const row = await messengerService.getConversationRow(conversationId);
  const messages = await messengerService.listMessages(conversationId);
  // Tin trả lời từ tool hiện tên tài khoản đã gửi để cả đội biết ai đang chăm sóc khách
  const senders = await getUserDisplayMap(messages.map((message) => message.sentByUserId).filter(Boolean));
  return {
    conversation: messengerService.toPublicConversation(row, pageNameMap(pages)),
    messages: messages.map((message) => ({
      ...message,
      isAutoReply: message.sentByUserId === autoReplyService.AUTO_REPLY_SENDER,
      sentByName: message.sentByUserId === autoReplyService.AUTO_REPLY_SENDER
        ? 'Trả lời tự động'
        : (message.sentByUserId ? (senders.get(String(message.sentByUserId))?.name || null) : null)
    }))
  };
}

// Pages được chọn trong request phải thuộc tài khoản đang đăng nhập
function pickOwnedPages(pages, requested) {
  if (!requested || requested === 'all') return pages;
  const wanted = new Set([].concat(requested).map(String));
  return pages.filter((page) => wanted.has(String(page.id)));
}

app.get('/api/messenger/pages', requireAuth, async (req, res) => {
  try {
    const pages = await getMessengerPages(req.user.sub);
    return res.json({ success: true, pages: await describeMessengerPages(pages) });
  } catch (error) {
    return sendMessengerError(res, 'Messenger Pages Error', error);
  }
});

app.get('/api/messenger/conversations', requireAuth, async (req, res) => {
  try {
    const pages = await getMessengerPages(req.user.sub);
    const requested = String(req.query.pageId || 'all');
    const targetPages = pickOwnedPages(pages.filter((page) => pageAllows(page, 'message')), requested);
    if (requested !== 'all' && targetPages.length === 0) {
      return res.status(403).json({ success: false, message: 'Fanpage này chưa được kết nối với tài khoản của bạn, hoặc nick Facebook của bạn không có quyền nhắn tin trên Page này.' });
    }
    // sync=1: đồng bộ nhẹ (có giới hạn tần suất) khi server không chạy vòng tự đồng bộ
    if (req.query.sync === '1') {
      const results = await Promise.allSettled(targetPages.map((page) => messengerService.syncPageConversations(page.id)));
      for (const result of results) {
        for (const conversationId of result.value?.changed || []) {
          await messengerService.syncConversationAndNotify(conversationId, { force: true }).catch(() => {});
        }
      }
    }
    const conversations = await messengerService.listConversations({
      pageIds: targetPages.map((page) => String(page.id)),
      pageNames: pageNameMap(pages),
      platform: String(req.query.platform || 'all'),
      search: typeof req.query.search === 'string' ? req.query.search : '',
      unreadOnly: req.query.filter === 'unread'
    });
    return res.json({
      success: true,
      conversations,
      pages: await describeMessengerPages(pages),
      autoSync: messengerService.getAutoSyncInfo()
    });
  } catch (error) {
    return sendMessengerError(res, 'Messenger Conversations Error', error);
  }
});

// Đồng bộ ngay (bỏ qua giới hạn tần suất, lấy tối đa 100 hội thoại gần nhất mỗi Page / nền tảng)
app.post('/api/messenger/sync', requireAuth, async (req, res) => {
  try {
    const pages = await getMessengerPages(req.user.sub);
    const targetPages = pickOwnedPages(pages.filter((page) => pageAllows(page, 'message')), String(req.body?.pageId || 'all'));
    await instagramService.syncInstagramAccounts(targetPages.map((page) => String(page.id)), messengerService.getPageToken).catch(() => {});
    const results = await Promise.all(targetPages.map(async (page) => {
      try {
        const result = await messengerService.syncPageConversations(page.id, { force: true, maxPages: 4 });
        for (const conversationId of result.changed || []) {
          await messengerService.syncConversationAndNotify(conversationId, { force: true }).catch(() => {});
        }
        const warning = result.errors?.instagram?.message || result.errors?.messenger?.message || null;
        return { pageId: String(page.id), pageName: page.name, success: true, count: result.count || 0, warning };
      } catch (error) {
        return { pageId: String(page.id), pageName: page.name, success: false, message: error.message };
      }
    }));
    const synced = results.filter((item) => item.success);
    return res.json({
      success: synced.length > 0 || results.length === 0,
      results,
      pages: await describeMessengerPages(pages),
      message: results.length === 0
        ? 'Chưa có Fanpage nào được kết nối.'
        : `Đã đồng bộ ${synced.reduce((sum, item) => sum + item.count, 0)} hội thoại từ ${synced.length}/${results.length} Fanpage.`
    });
  } catch (error) {
    return sendMessengerError(res, 'Messenger Sync Error', error);
  }
});

app.get('/api/messenger/conversations/:conversationId/messages', requireAuth, async (req, res) => {
  try {
    const conversation = await getOwnedConversation(req);
    if (!conversation) return res.status(404).json({ success: false, message: 'Không tìm thấy hội thoại.' });
    let syncError = null;
    if (req.query.sync === '1') {
      try {
        await messengerService.syncConversationAndNotify(conversation.id, { force: req.query.force === '1' });
      } catch (error) {
        syncError = error.message;
      }
    }
    if (req.query.markRead !== '0') {
      const fresh = await messengerService.getConversationRow(conversation.id);
      await messengerService.markConversationRead(fresh || conversation).catch(() => {});
    }
    return res.json({ success: true, ...(await conversationPayload(req, conversation.id)), syncError });
  } catch (error) {
    return sendMessengerError(res, 'Messenger Messages Error', error);
  }
});

app.post('/api/messenger/conversations/:conversationId/messages', requireAuth, handleMessengerImage, async (req, res) => {
  try {
    const conversation = await getOwnedConversation(req);
    if (!conversation) return res.status(404).json({ success: false, message: 'Không tìm thấy hội thoại.' });
    await messengerService.sendMessage({
      conversationId: conversation.id,
      text: req.body?.text,
      image: req.file || null,
      userId: req.user.sub
    });
    return res.status(201).json({ success: true, ...(await conversationPayload(req, conversation.id)) });
  } catch (error) {
    return sendMessengerError(res, 'Messenger Send Error', error);
  }
});

app.get('/api/messenger/unread', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    const total = await messengerService.getUnreadTotal(pages.map((page) => String(page.id)));
    return res.json({ success: true, total });
  } catch (error) {
    return sendMessengerError(res, 'Messenger Unread Error', error);
  }
});

// ═══ TRẢ LỜI TỰ ĐỘNG ═══
app.get('/api/messenger/auto-reply', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    const pageIds = pages.map((page) => String(page.id));
    const [settings, described, stats, aiConfig] = await Promise.all([
      autoReplyService.getSettingsMap(pageIds),
      describeMessengerPages(pages),
      autoReplyService.getStats(pageIds),
      aiContentGenerator.getAiConfig().catch(() => ({}))
    ]);
    return res.json({
      success: true,
      pages: described.map((page) => ({ ...page, autoReply: settings.get(page.id) })),
      stats,
      aiConfigured: Boolean(aiConfig.apiKey),
      defaultTemplate: autoReplyService.DEFAULT_TEMPLATE
    });
  } catch (error) {
    return sendMessengerError(res, 'Auto Reply Settings Error', error);
  }
});

app.put('/api/messenger/auto-reply', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    const requestedIds = Array.isArray(req.body?.pageIds) ? req.body.pageIds.map(String) : [];
    const targetPages = pickOwnedPages(pages, requestedIds);
    if (!requestedIds.length || targetPages.length !== new Set(requestedIds).size) {
      return res.status(403).json({ success: false, message: 'Chỉ cài đặt được cho Fanpage đã kết nối với tài khoản của bạn và nick Facebook có quyền nhắn tin trên Page.' });
    }
    const { enabled, platforms, mode, templateText, aiInstruction } = req.body || {};
    await autoReplyService.saveSettings({
      pageIds: targetPages.map((page) => String(page.id)),
      enabled: Boolean(enabled),
      platforms,
      mode,
      templateText,
      aiInstruction,
      userId: req.user.sub
    });
    return res.json({
      success: true,
      message: enabled
        ? `Đã bật trả lời tự động cho ${targetPages.length} Fanpage. Mọi tin nhắn mới của khách sẽ được trả lời.`
        : `Đã tắt trả lời tự động cho ${targetPages.length} Fanpage.`
    });
  } catch (error) {
    return sendMessengerError(res, 'Auto Reply Save Error', error);
  }
});

app.post('/api/messenger/auto-reply/preview', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    const page = pages.find((item) => String(item.id) === String(req.body?.pageId)) || pages[0];
    const { mode, templateText, aiInstruction, sampleText } = req.body || {};
    const preview = await autoReplyService.previewReply({
      settings: { mode: mode === 'ai' ? 'ai' : 'template', templateText, aiInstruction },
      pageId: page?.id,
      pageName: page?.name || 'Shop',
      sampleText
    });
    return res.json({ success: true, ...preview });
  } catch (error) {
    return sendMessengerError(res, 'Auto Reply Preview Error', error);
  }
});

// ═══ CÂU HỎI GỢI Ý MESSENGER (ICE BREAKERS) ═══
app.get('/api/messenger/ice-breakers', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    const [configs, described] = await Promise.all([
      iceBreakerService.getConfigMap(pages.map((page) => String(page.id))),
      describeMessengerPages(pages)
    ]);
    return res.json({
      success: true,
      pages: described.map((page) => ({ ...page, iceBreakers: configs.get(page.id) })),
      presets: iceBreakerService.PRESETS,
      limits: { items: iceBreakerService.MAX_ITEMS, question: iceBreakerService.MAX_QUESTION_LENGTH, answer: iceBreakerService.MAX_ANSWER_LENGTH }
    });
  } catch (error) {
    return sendMessengerError(res, 'Ice Breakers Error', error);
  }
});

// Câu hỏi gợi ý đang thật sự hiện trên Messenger của một Fanpage
app.get('/api/messenger/ice-breakers/:pageId/live', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    if (!pages.some((page) => String(page.id) === String(req.params.pageId))) {
      return res.status(403).json({ success: false, message: 'Fanpage chưa kết nối với tài khoản của bạn.' });
    }
    return res.json({ success: true, ...(await iceBreakerService.fetchLive(String(req.params.pageId))) });
  } catch (error) {
    return sendMessengerError(res, 'Ice Breakers Live Error', error);
  }
});

app.put('/api/messenger/ice-breakers', requireAuth, async (req, res) => {
  try {
    const pages = await getMessagingPages(req.user.sub);
    const requestedIds = Array.isArray(req.body?.pageIds) ? req.body.pageIds.map(String) : [];
    const targetPages = pickOwnedPages(pages, requestedIds);
    if (!requestedIds.length || targetPages.length !== new Set(requestedIds).size) {
      return res.status(403).json({ success: false, message: 'Chỉ cài đặt được cho Fanpage đã kết nối với tài khoản của bạn.' });
    }
    const { items, results } = await iceBreakerService.saveIceBreakers({ pageIds: targetPages.map((page) => String(page.id)), items: req.body?.items });
    const ok = results.filter((item) => item.ok).length;
    const failed = results.filter((item) => !item.ok);
    let message;
    if (!failed.length) {
      message = items.length
        ? `Đã áp dụng ${items.length} câu hỏi gợi ý lên Messenger của ${ok} Fanpage.`
        : `Đã gỡ câu hỏi gợi ý khỏi Messenger của ${ok} Fanpage.`;
    } else {
      message = `${ok ? `Áp dụng được ${ok} Fanpage. ` : ''}${failed.length} Fanpage chưa áp dụng được: ${failed[0].message}`;
    }
    return res.status(ok ? 200 : 400).json({ success: ok > 0, message, results });
  } catch (error) {
    return sendMessengerError(res, 'Ice Breakers Save Error', error);
  }
});

// ═══ KÊNH INSTAGRAM (TÀI KHOẢN LIÊN KẾT VỚI FANPAGE) ═══
async function instagramChannelsPayload(pages) {
  const pageIds = pages.map((page) => String(page.id));
  const accounts = await instagramService.listInstagramAccounts(pageIds);
  const byPage = new Map(accounts.map((account) => [String(account.pageId), account]));
  const counts = await countInstagramConversations(pageIds);
  return {
    accounts: accounts.map((account) => {
      const status = messengerService.getPageStatus(account.pageId, 'instagram');
      return {
        ...account,
        pageName: pages.find((page) => String(page.id) === String(account.pageId))?.name || null,
        messagingStatus: status.state,
        messagingMessage: status.message,
        conversationCount: counts.get(String(account.pageId)) || 0
      };
    }),
    pagesWithoutInstagram: pages.filter((page) => !byPage.has(String(page.id))).map((page) => ({ id: String(page.id), name: page.name }))
  };
}

app.get('/api/channels/instagram', requireAuth, async (req, res) => {
  try {
    const pages = await getMessengerPages(req.user.sub);
    return res.json({ success: true, ...(await instagramChannelsPayload(pages)) });
  } catch (error) {
    return sendApiError(res, 'Instagram Channels Error', error, 'Không thể tải danh sách tài khoản Instagram.');
  }
});

app.post('/api/channels/instagram/sync', requireAuth, async (req, res) => {
  try {
    const pages = await getMessengerPages(req.user.sub);
    const results = await instagramService.syncInstagramAccounts(pages.map((page) => String(page.id)), messengerService.getPageToken);
    // Kiểm tra luôn quyền đọc tin nhắn Instagram để hiện trạng thái liên kết
    await Promise.allSettled(results.filter((item) => item.account).map((item) => messengerService.syncPageConversations(item.pageId, { force: true })));
    const linked = results.filter((item) => item.account).length;
    const failed = results.filter((item) => !item.success);
    return res.json({
      success: true,
      ...(await instagramChannelsPayload(pages)),
      message: `Đã đồng bộ ${linked} tài khoản Instagram từ ${pages.length} Fanpage.${failed.length ? ` ${failed.length} Fanpage lỗi: ${failed.map((item) => item.message).join('; ')}` : ''}`
    });
  } catch (error) {
    return sendApiError(res, 'Instagram Sync Error', error, 'Không thể đồng bộ tài khoản Instagram.');
  }
});

// signed_request của Meta: "<chữ ký base64url>.<payload base64url>", ký HMAC-SHA256 bằng App Secret
function parseSignedRequest(signedRequest, appSecret) {
  if (typeof signedRequest !== 'string' || !appSecret) return null;
  const [encodedSignature, payload] = signedRequest.split('.', 2);
  if (!encodedSignature || !payload) return null;
  const expected = crypto.createHmac('sha256', appSecret).update(payload).digest();
  const provided = Buffer.from(encodedSignature, 'base64url');
  if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return String(data.algorithm || '').toUpperCase() === 'HMAC-SHA256' ? data : null;
  } catch {
    return null;
  }
}

// Data Deletion Request Callback: Meta gọi khi người dùng gỡ app trong cài đặt Facebook và yêu cầu xóa dữ liệu
app.post('/api/meta/data-deletion', express.urlencoded({ extended: false }), async (req, res) => {
  const apps = await tokenService.allUserApps().catch(() => []);
  let data = null;
  for (const secret of apps.flatMap((metaApp) => metaApp.secrets)) {
    data = parseSignedRequest(req.body?.signed_request, secret);
    if (data?.user_id) break;
  }
  if (!data?.user_id) return res.status(400).json({ error: 'invalid_signed_request' });

  const fbUserId = String(data.user_id);
  const code = crypto.randomBytes(8).toString('hex');
  try {
    const pool = await getPool();
    const owners = await pool.request()
      .input('fbUserId', sql.VarChar(64), fbUserId)
      .query('SELECT app_user_id FROM dbo.ConnectedFbAccounts WHERE fb_user_id=@fbUserId');
    for (const row of owners.recordset) {
      await disconnectFbAccount(row.app_user_id, fbUserId);
      const remaining = await pool.request()
        .input('appUserId', sql.VarChar(64), String(row.app_user_id))
        .query('SELECT COUNT(*) AS total FROM dbo.ConnectedFbAccounts WHERE app_user_id=@appUserId');
      // Token người dùng cũ lưu theo tài khoản tool: xóa khi tài khoản tool không còn nick Facebook nào
      if (!Number(remaining.recordset[0]?.total)) {
        await pool.request()
          .input('appUserId', sql.VarChar(64), String(row.app_user_id))
          .query('DELETE FROM dbo.FacebookUsers WHERE facebook_user_id=@appUserId');
      }
    }
    await messengerService.purgeDisconnectedPageData();
    console.log(`[Data Deletion] Đã xóa dữ liệu Facebook theo yêu cầu của Meta (mã ${code}, ${owners.recordset.length} liên kết).`);
  } catch (error) {
    console.error('[Data Deletion Error]', error.message);
  }
  return res.json({ url: `${clientOrigin()}/data-deletion?code=${code}`, confirmation_code: code });
});

// Thông tin công khai cho trang Chính sách quyền riêng tư / Điều khoản / Xóa dữ liệu (Meta yêu cầu khi duyệt app)
app.get('/api/public/site-info', (_req, res) => {
  return res.json({
    appName: process.env.PUBLIC_APP_NAME || 'Tool Social',
    operatorName: process.env.PUBLIC_OPERATOR_NAME || null,
    contactEmail: process.env.PUBLIC_CONTACT_EMAIL || null,
    supportEmail: process.env.PUBLIC_SUPPORT_EMAIL || process.env.PUBLIC_CONTACT_EMAIL || null,
    supportTelegram: process.env.PUBLIC_SUPPORT_TELEGRAM || null,
    supportZalo: process.env.PUBLIC_SUPPORT_ZALO || null,
    supportHours: process.env.PUBLIC_SUPPORT_HOURS || null,
    siteUrl: clientOrigin(),
    policyUpdatedAt: process.env.PUBLIC_POLICY_UPDATED_AT || null,
    registrationOpen: publicRegistrationOpen()
  });
});

// Kiểm tra từng bước đọc tin nhắn Instagram của một Fanpage (chỉ đọc, không gửi tin)
app.get('/api/channels/instagram/:pageId/diagnose', requireAuth, async (req, res) => {
  try {
    const pages = await getMessengerPages(req.user.sub);
    const pageId = String(req.params.pageId);
    if (!pages.some((page) => String(page.id) === pageId)) {
      return res.status(404).json({ success: false, message: 'Fanpage không thuộc tài khoản của bạn.' });
    }
    const diagnosis = await instagramService.diagnoseMessaging(pageId, messengerService.getPageToken);
    return res.json({ success: true, ...diagnosis });
  } catch (error) {
    return sendApiError(res, 'Instagram Diagnose Error', error, 'Không thể kiểm tra kết nối tin nhắn Instagram.');
  }
});

// ════════════════════════════════════════════════════════════════
// TIKTOK CHANNELS API (Cookie / Puppeteer Automation)
// ════════════════════════════════════════════════════════════════
app.get('/api/channels/tiktok', requireAuth, async (req, res) => {
  try {
    const accounts = await tiktokService.listTikTokAccounts(req.user.sub);
    return res.json({ success: true, accounts, cookiePosting: tiktokService.cookiePostingEnabled() });
  } catch (error) {
    return sendApiError(res, 'TikTok List Accounts Error', error, 'Không thể tải danh sách tài khoản TikTok.');
  }
});

app.post('/api/channels/tiktok', requireAuth, async (req, res) => {
  try {
    if (!tiktokService.cookiePostingEnabled()) {
      return res.status(403).json({ success: false, code: 'tiktok_paused', message: tiktokService.COOKIE_POSTING_PAUSED_MESSAGE });
    }
    const { cookies, nickname } = req.body;
    if (!cookies) {
      return res.status(400).json({ success: false, message: 'Vui lòng nhập Cookie hoặc Session ID của tài khoản TikTok.' });
    }
    const result = await tiktokService.addOrUpdateTikTokAccount({
      userId: req.user.sub,
      cookiesRaw: cookies,
      nicknameOverride: nickname
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendApiError(res, 'TikTok Add Account Error', error, error.message || 'Không thể liên kết tài khoản TikTok.');
  }
});

// Tài khoản TikTok chỉ chủ sở hữu thao tác được; tài khoản cũ chưa gắn người dùng (user_id trống) chỉ Admin được sửa / xóa
async function ownedTikTokAccount(req) {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) return null;
  const account = await tiktokService.getTikTokAccountById(id);
  if (!account) return null;
  const owner = String(account.user_id || '').trim();
  if (owner && owner === String(req.user.sub)) return account;
  if (!owner && req.user.role === 'admin') return account;
  return null;
}

app.post('/api/channels/tiktok/:id/check', requireAuth, async (req, res) => {
  try {
    if (!(await ownedTikTokAccount(req))) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản TikTok của bạn.' });
    const result = await tiktokService.checkTikTokAccountHealth(Number(req.params.id));
    return res.json({ success: true, ...result });
  } catch (error) {
    return sendApiError(res, 'TikTok Check Account Error', error, error.message || 'Không thể kiểm tra tài khoản TikTok.');
  }
});

app.delete('/api/channels/tiktok/:id', requireAuth, async (req, res) => {
  try {
    if (!(await ownedTikTokAccount(req))) return res.status(404).json({ success: false, message: 'Không tìm thấy tài khoản TikTok của bạn.' });
    await tiktokService.deleteTikTokAccount(Number(req.params.id));
    return res.json({ success: true, message: 'Đã xóa liên kết tài khoản TikTok thành công.' });
  } catch (error) {
    return sendApiError(res, 'TikTok Delete Account Error', error, 'Không thể xóa tài khoản TikTok.');
  }
});

// Webhook Messenger / Instagram: cấu hình Callback URL https://<domain>/api/webhooks/messenger trong Meta App
app.get('/api/webhooks/messenger', handleWebhookVerification);

app.post('/api/webhooks/messenger', handleMetaWebhook);

async function handleMetaWebhook(req, res) {
  // Chữ ký phải khớp một Meta App người dùng đã lưu; sự kiện chỉ được xử lý cho Fanpage của chính những người dùng app đó
  const signature = req.get('x-hub-signature-256');
  const matched = await tokenService.matchWebhookApp((secret) => messengerService.verifyWebhookSignature(req.rawBody, signature, secret)).catch(() => null);
  if (!matched) {
    return res.sendStatus(403);
  }
  res.status(200).send('EVENT_RECEIVED');
  try {
    const pool = await getPool();
    const pageIds = [];
    if (matched.all) {
      // App chung: Facebook chỉ gửi sự kiện của Fanpage đã cấp quyền qua app này → nhận cho mọi Fanpage trong tool
      const result = await pool.request().query('SELECT DISTINCT page_id FROM dbo.FacebookPages');
      pageIds.push(...result.recordset.map((row) => String(row.page_id)));
    }
    for (const appUserId of matched.appUserIds) {
      const result = await pool.request()
        .input('appUserId', sql.VarChar(64), String(appUserId))
        .query('SELECT page_id FROM dbo.FacebookPages WHERE facebook_user_id=@appUserId');
      pageIds.push(...result.recordset.map((row) => String(row.page_id)));
    }
    const igAccounts = await instagramService.listInstagramAccounts([...new Set(pageIds)]).catch(() => []);
    const allowed = new Set([...pageIds, ...igAccounts.map((account) => String(account.id))]);
    const body = { ...req.body, entry: (Array.isArray(req.body?.entry) ? req.body.entry : []).filter((entry) => allowed.has(String(entry?.id))) };
    if (!body.entry.length) return;
    commentAiService.handleWebhookBody(body).catch((error) => console.warn('[CommentAI Webhook]', error.message));
    messengerService.handleWebhookPayload(
      body,
      new Set(pageIds),
      new Map(igAccounts.map((account) => [String(account.id), String(account.pageId)]))
    );
  } catch (error) {
    console.warn('[Messenger Webhook]', error.message);
  }
}

app.get('/api/posts/template', (_req, res) => {
  const headers = ['STT', 'Nền tảng (FB/TikTok)', 'Kênh đăng (Fanpage hoặc TikTok ID/User)', 'Content', 'Schedule', 'Loại Media', 'Media Link', 'Media Thumb'];
  for (let index = 1; index <= 5; index++) headers.push(`Seeding Comment ${index}`, `Schedule Comment ${index}`, `Media Comment ${index}`);

  const sampleRow1 = [
    1,
    'Facebook',
    'Fanpage của bạn | 1383891371465269',
    'Chào ngày mới tràn đầy năng lượng! Chúc cả nhà một ngày làm việc hiệu quả và nhiều may mắn 🌟 #morning #kinhdoanh',
    'Đăng ngay',
    'text',
    '',
    '',
    'Cảm ơn mọi người đã theo dõi page! Hãy để lại bình luận bên dưới nhé 👇',
    'now',
    ''
  ];
  const sampleRow2 = [
    2,
    'TikTok',
    'Kênh TikTok | @username_tiktok',
    'Bí quyết xây kênh triệu view và kiếm tiền từ video ngắn xu hướng 2026 🚀 #viral #tiktok #xuhuong #kinhdoanh',
    '05/10/2026_09:00',
    'video',
    'https://example.com/video_sample.mp4',
    '',
    '',
    '',
    ''
  ];
  const sampleRow3 = [
    3,
    'Cả hai',
    'Fanpage FB | 1383891371465269',
    'Video truyền cảm hứng tuần mới bùng nổ năng lượng! Đăng đồng thời Facebook Reels & TikTok 🔥 #motivation',
    '05/10/2026_14:30',
    'video',
    'https://example.com/motivation.mp4',
    '',
    'Bình luận seeding trên Facebook',
    '5',
    ''
  ];

  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    ['MẪU UPLOAD BÀI ĐĂNG TỰ ĐỘNG - HỖ TRỢ CẢ FACEBOOK VÀ TIKTOK (TOOL_FACE)'],
    ['Schedule: "Đăng ngay", "DD/MM/YYYY_HH:mm" (ví dụ: 05/10/2026_09:00). Cột Nền tảng: "Facebook", "TikTok" hoặc "Cả hai". Cột Kênh: "Tên | ID" Fanpage hoặc ID/@username TikTok.'],
    headers,
    sampleRow1,
    sampleRow2,
    sampleRow3
  ]);
  worksheet['!cols'] = headers.map((header) => ({ wch: Math.max(16, Math.min(38, header.length + 3)) }));
  XLSX.utils.book_append_sheet(workbook, worksheet, 'MAIN SHEET');
  const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', 'attachment; filename="Mau_Upload_Bai_Dang_ToolFB_TikTok.xlsx"');
  return res.send(buffer);
});

app.post('/api/posts', requireAuth, async (req, res) => {
  console.log('[POST /api/posts] Nhận request từ user:', req.user?.sub);
  const rawPageIds = Array.isArray(req.body.pageIds) && req.body.pageIds.length > 0
    ? req.body.pageIds
    : [req.body.pageId || process.env.FACEBOOK_PAGE_ID || ''];
  const targetPageIds = [...new Set(rawPageIds.map((id) => String(id || '').trim()))].filter((id) => /^\d+$/.test(id));

  const mediaType = String(req.body.mediaType || 'text').toLowerCase();
  // Tin (Story) không hiển thị chữ trên Facebook: cho phép bỏ trống, lưu nhãn để danh sách bài dễ nhận biết
  const content = (typeof req.body.content === 'string' ? req.body.content.trim() : '') || (mediaType === 'story' ? 'Tin (Story)' : '');
  const mediaLinks = Array.isArray(req.body.mediaLinks) ? req.body.mediaLinks : [];
  const scheduledAt = new Date(req.body.scheduledAt || Date.now());
  const platform = String(req.body.platform || 'facebook').toLowerCase();

  if (!content) return res.status(400).json({ success: false, message: 'Nội dung bài đăng không được để trống.' });
  if (Number.isNaN(scheduledAt.getTime())) return res.status(400).json({ success: false, message: 'Thời gian đăng không hợp lệ.' });

  // ── XỬ LÝ ĐĂNG BÀI TIKTOK ──
  if (platform === 'tiktok') {
    if (!tiktokService.cookiePostingEnabled()) {
      return res.status(403).json({ success: false, code: 'tiktok_paused', message: tiktokService.COOKIE_POSTING_PAUSED_MESSAGE });
    }
    const rawTiktokIds = Array.isArray(req.body.tiktokAccountIds) && req.body.tiktokAccountIds.length > 0
      ? req.body.tiktokAccountIds
      : (req.body.tiktokAccountId ? [req.body.tiktokAccountId] : (Array.isArray(req.body.pageIds) ? req.body.pageIds : []));
    // Chỉ đăng bằng tài khoản TikTok người dùng nhìn thấy ở trang Kênh (của chính mình)
    const ownTiktokIds = new Set((await tiktokService.listTikTokAccounts(req.user.sub).catch(() => [])).map((account) => String(account.id)));
    const targetTiktokIds = [...new Set(rawTiktokIds.map((id) => String(id || '').trim()))].filter((id) => id && ownTiktokIds.has(id));

    if (targetTiktokIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một tài khoản TikTok để đăng bài.' });
    }
    if (mediaType !== 'video' && mediaType !== 'reel') {
      return res.status(400).json({ success: false, message: 'TikTok chỉ hỗ trợ đăng dạng Video hoặc Reels. Vui lòng chọn tệp video.' });
    }
    if (mediaLinks.length === 0) {
      return res.status(400).json({ success: false, message: 'Bài đăng TikTok bắt buộc phải đính kèm video.' });
    }

    try {
      await ensurePostOwnershipSchema();
      const pool = await getPool();
      const createdPosts = [];

      for (const ttId of targetTiktokIds) {
        try {
          const result = await pool.request()
            .input('pageId', sql.VarChar, String(ttId))
            .input('ownerId', sql.VarChar(64), req.user.sub)
            .input('content', sql.NVarChar, content)
            .input('mediaType', sql.VarChar, 'video')
            .input('mediaLinks', sql.NVarChar, JSON.stringify(mediaLinks))
            .input('scheduledAt', sql.DateTime2, scheduledAt)
            .input('status', sql.VarChar, 'pending')
            .input('platform', sql.VarChar(50), 'tiktok')
            .input('tiktokAccountId', sql.VarChar(50), String(ttId))
            .query(`
              INSERT INTO Posts (page_id, content, media_type, media_links, scheduled_at, status, created_by_user_id, platform, tiktok_account_id)
              OUTPUT INSERTED.id
              VALUES (@pageId, @content, @mediaType, @mediaLinks, @scheduledAt, @status, @ownerId, @platform, @tiktokAccountId);
            `);
          const postId = result.recordset[0].id;
          createdPosts.push({ postId, pageId: ttId });
          await standaloneScheduler.schedulePost(postId, scheduledAt);
        } catch (err) {
          console.error(`[TikTok Create Post Error for account ${ttId}]`, err.message);
        }
      }

      if (createdPosts.length === 0) {
        return res.status(500).json({ success: false, message: 'Không thể tạo bài đăng TikTok.' });
      }

      const createdPostIds = createdPosts.map((p) => p.postId);
      const isNow = Math.abs(scheduledAt.getTime() - Date.now()) < 5 * 60 * 1000;
      return res.status(202).json({
        success: true,
        postId: createdPostIds[0],
        postIds: createdPostIds,
        count: createdPostIds.length,
        status: 'pending',
        scheduledAt,
        message: isNow
          ? `⚡ Đã đưa vào hàng đợi đăng ngay lên ${createdPostIds.length} tài khoản TikTok!`
          : `Đã lên lịch đăng video cho ${createdPostIds.length} tài khoản TikTok.`
      });
    } catch (ttErr) {
      console.error('[TikTok Create Post Fatal Error]', ttErr);
      return res.status(500).json({ success: false, message: 'Lỗi hệ thống khi tạo bài đăng TikTok: ' + ttErr.message });
    }
  }

  // ── XỬ LÝ ĐĂNG BÀI FACEBOOK (MẶC ĐỊNH) ──
  if (targetPageIds.length === 0) return res.status(400).json({ success: false, message: 'Vui lòng chọn ít nhất một Fanpage hợp lệ.' });
  if (!['text', 'image', 'video', 'reel', 'story'].includes(mediaType)) return res.status(400).json({ success: false, message: 'Loại bài đăng phải là text, image, video, reel hoặc story.' });
  if (mediaType === 'reel' && mediaLinks.length === 0) return res.status(400).json({ success: false, message: 'Bài đăng Reels bắt buộc phải đính kèm video.' });
  if (mediaType !== 'text' && (mediaLinks.length === 0 || mediaLinks.some((link) => {
    if (localMediaFilename(link)) return false;
    try { return new URL(link).protocol !== 'https:'; } catch { return true; }
  }))) return res.status(400).json({ success: false, message: 'Media cần URL HTTPS công khai hoặc media đã tải lên.' });

  const comments = Array.isArray(req.body.comments) ? req.body.comments.slice(0, 5) : [];
  try {
    console.log('[POST /api/posts] Bước 1: ensurePostOwnershipSchema...');
    await ensurePostOwnershipSchema();

    console.log('[POST /api/posts] Bước 2: kiểm tra quyền sở hữu page...');
    const authorizedPageIds = [];
    for (const pageId of targetPageIds) {
      if (await userOwnsPage(req.user.sub, pageId)) {
        authorizedPageIds.push(pageId);
      }
    }
    if (authorizedPageIds.length === 0) {
      return res.status(403).json({ success: false, message: 'Các Fanpage đã chọn chưa được kết nối với tài khoản Facebook của bạn.' });
    }

    console.log('[POST /api/posts] Bước 3: INSERT vào DB cho', authorizedPageIds.length, 'page...');
    const pool = await getPool();
    const createdPosts = [];

    for (const pageId of authorizedPageIds) {
      const transaction = new sql.Transaction(pool);
      await transaction.begin();
      let postId;
      try {
        const result = await new sql.Request(transaction)
          .input('pageId', sql.VarChar, pageId)
          .input('ownerId', sql.VarChar(64), req.user.sub)
          .input('content', sql.NVarChar, content)
          .input('mediaType', sql.VarChar, mediaType)
          .input('mediaLinks', sql.NVarChar, JSON.stringify(mediaLinks))
          .input('scheduledAt', sql.DateTime2, scheduledAt)
          .input('status', sql.VarChar, 'pending')
          .query('INSERT INTO Posts (page_id, content, media_type, media_links, scheduled_at, status, created_by_user_id) OUTPUT INSERTED.id VALUES (@pageId, @content, @mediaType, @mediaLinks, @scheduledAt, @status, @ownerId);');
        postId = result.recordset[0].id;
        for (const [index, comment] of comments.entries()) {
          if (typeof comment.content !== 'string' || !comment.content.trim()) continue;
          await new sql.Request(transaction)
            .input('postId', sql.Int, postId)
            .input('commentIndex', sql.Int, index + 1)
            .input('content', sql.NVarChar, comment.content.trim())
            .input('delayMinutes', sql.Int, Math.max(0, Number.parseInt(comment.delayMinutes, 10) || 0))
            .input('mediaUrl', sql.VarChar, comment.mediaUrl || null)
            .query("INSERT INTO PostComments (post_id, comment_index, content, delay_minutes, media_url, status) VALUES (@postId, @commentIndex, @content, @delayMinutes, @mediaUrl, 'pending');");
        }
        await transaction.commit();
        createdPosts.push({ postId, pageId });
        console.log(`[POST /api/posts] Đã INSERT bài ${postId} cho page ${pageId}`);
      } catch (insertError) {
        await transaction.rollback();
        console.error(`[Create Post Error for page ${pageId}]`, insertError.message);
      }
    }

    if (createdPosts.length === 0) {
      return res.status(500).json({ success: false, message: 'Không thể tạo bản ghi bài viết cho các Page đã chọn.' });
    }

    const createdPostIds = createdPosts.map((p) => p.postId);
    const isFbScheduledCandidate = canScheduleOnFacebook({ mediaType, scheduledAt });

    // Bước 4: Lên lịch trực tiếp trên Facebook (nếu đủ điều kiện) và đưa vào BullMQ Queue
    console.log('[POST /api/posts] Bước 4: xử lý lên lịch đăng bài...');
    for (const { postId, pageId } of createdPosts) {
      if (isFbScheduledCandidate) {
        try {
          console.log(`[POST /api/posts] Hẹn giờ bài ${postId} trực tiếp qua Facebook Cloud API cho page ${pageId}...`);
          const fbPostId = await schedulePostOnFacebook({
            pageId,
            content,
            mediaType,
            mediaLinks,
            scheduledAt
          });
          await pool.request()
            .input('id', sql.Int, postId)
            .input('fbId', sql.NVarChar, fbPostId)
            .query("UPDATE Posts SET facebook_post_id = @fbId, status = 'scheduled' WHERE id = @id");
          console.log(`[POST /api/posts] Đã hẹn giờ trực tiếp lên Facebook thành công! ID: ${fbPostId}`);
        } catch (fbErr) {
          console.warn(`[POST /api/posts] Hẹn giờ Facebook Cloud thất bại cho bài ${postId}, dùng BullMQ fallback:`, fbErr.response?.data?.error?.message || fbErr.message);
        }
      }

      try {
        await standaloneScheduler.schedulePost(postId, scheduledAt);
        console.log(`[POST /api/posts] Đã lên lịch bài ${postId}`);
      } catch (queueError) {
        console.error(`[Post Schedule Error postId ${postId}]`, queueError.message);
      }
    }

    const isNow = !isFbScheduledCandidate && Math.abs(scheduledAt.getTime() - Date.now()) < 5 * 60 * 1000;
    const message = isNow
      ? `⚡ Đã gửi yêu cầu đăng ngay lập tức cho ${createdPostIds.length} Fanpage!`
      : (createdPostIds.length === 1
          ? (isFbScheduledCandidate ? 'Đã lên lịch đăng trực tiếp trên Facebook (tự động đăng đúng giờ kể cả khi tắt máy).' : 'Đã lưu bài và đưa vào lịch đăng.')
          : `Đã lưu và lên lịch bài đăng đồng thời cho ${createdPostIds.length} Fanpage.`);

    console.log('[POST /api/posts] Thành công! postIds:', createdPostIds);
    return res.status(202).json({
      success: true,
      postId: createdPostIds[0],
      postIds: createdPostIds,
      count: createdPostIds.length,
      status: 'pending',
      scheduledAt,
      message
    });
  } catch (error) {
    console.error('[Create Post Error]', error.message, error.stack);
    return res.status(500).json({ success: false, message: 'Không thể tạo lịch đăng bài.' });
  }
});

// Đồng bộ trạng thái các bài đã hẹn trực tiếp trên Facebook (đưa về 'published' khi đã qua giờ).
// Trước đây chạy UPDATE ở mỗi lần tải danh sách/thống kê (trang tự làm mới mỗi 10 giây); nay tối đa 1 lần / 60 giây.
let lastFbScheduledSyncAt = 0;
async function syncFbScheduledPublishedStatus(pool) {
  if (Date.now() - lastFbScheduledSyncAt < 60 * 1000) return;
  lastFbScheduledSyncAt = Date.now();
  await pool.request().query("UPDATE Posts SET status = 'published', published_at = COALESCE(published_at, scheduled_at, SYSUTCDATETIME()), updated_at = SYSUTCDATETIME() WHERE status IN ('pending', 'scheduled') AND facebook_post_id IS NOT NULL AND scheduled_at <= SYSUTCDATETIME();").catch((error) => console.warn('[Post status sync]', error.message));
}

app.get('/api/posts', requireAuth, async (req, res) => {
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    // Tự động đồng bộ trạng thái 'published' cho các bài đã lên lịch trực tiếp trên Facebook khi đã qua thời gian đăng
    await syncFbScheduledPublishedStatus(pool);

    const pageValue = Number.parseInt(req.query.page, 10);
    const limitValue = Number.parseInt(req.query.limit, 10);
    const page = Number.isInteger(pageValue) && pageValue > 0 ? pageValue : 1;
    const limit = Number.isInteger(limitValue) && limitValue > 0 ? Math.min(limitValue, 100) : 10;
    const status = String(req.query.status || 'all');
    const pageId = String(req.query.pageId || 'all');
    const platform = String(req.query.platform || 'all').toLowerCase();
    const filters = [];
    const countRequest = pool.request();
    const postsRequest = pool.request();
    if (status !== 'all') {
      filters.push('status = @status');
      countRequest.input('status', sql.VarChar, status);
      postsRequest.input('status', sql.VarChar, status);
    }
    if (pageId !== 'all') {
      filters.push('page_id = @pageId');
      countRequest.input('pageId', sql.VarChar, pageId);
      postsRequest.input('pageId', sql.VarChar, pageId);
    }
    if (platform !== 'all') {
      filters.push('platform = @platform');
      countRequest.input('platform', sql.VarChar, platform);
      postsRequest.input('platform', sql.VarChar, platform);
    }
    filters.push(applyPostScope(req, countRequest));
    applyPostScope(req, postsRequest);
    const whereClause = `WHERE ${filters.join(' AND ')}`;
    const count = await countRequest.query(`SELECT COUNT(*) AS total FROM Posts ${whereClause}`);
    const result = await postsRequest.input('offset', sql.Int, (page - 1) * limit).input('limit', sql.Int, limit).query(`SELECT * FROM Posts ${whereClause} ORDER BY id DESC OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;`);

    // Quản lý / Admin xem bài của cả đội nên cần biết người tạo từng bài
    let posts = result.recordset || [];
    let authors = null;
    if (hasPermission(req.user.role, PERMISSIONS.POSTS_TEAM)) {
      authors = await getUserDisplayMap(posts.map((post) => post.created_by_user_id));
    }
    posts = posts.map((post) => {
      let primaryMediaLink = null;
      if (post.media_links) {
        try {
          const parsed = JSON.parse(post.media_links);
          primaryMediaLink = Array.isArray(parsed) ? parsed[0] : parsed;
        } catch {
          primaryMediaLink = typeof post.media_links === 'string' ? post.media_links.split(',')[0].trim() : null;
        }
      }
      const author = authors ? authors.get(String(post.created_by_user_id)) : null;
      return {
        ...post,
        media_link: post.media_link || post.media_thumb || primaryMediaLink || null,
        author_name: author?.name || null,
        author_username: author?.username || null,
        author_role_label: author?.roleLabel || null,
        is_own: String(post.created_by_user_id) === String(req.user.sub)
      };
    });
    return res.json({ success: true, posts, total: count.recordset[0].total, page, limit });
  } catch (error) {
    console.error('[Posts List Error]', error.message);
    return res.status(500).json({ success: false, message: 'Không thể tải danh sách bài đăng.' });
  }
});

app.get('/api/posts/stats', requireAuth, async (req, res) => {
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    // Tự động đồng bộ trạng thái 'published' cho các bài đã lên lịch trực tiếp trên Facebook
    await syncFbScheduledPublishedStatus(pool);

    const request = pool.request();
    const where = `WHERE ${applyPostScope(req, request)}`;
    const result = await request.query(`SELECT COUNT(*) AS total, SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN status='published' THEN 1 ELSE 0 END) AS published, SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN status='pending_review' THEN 1 ELSE 0 END) AS pending_review, SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END) AS rejected FROM Posts ${where};`);
    const stats = result.recordset[0];
    return res.json({
      success: true,
      stats: {
        total: Number(stats.total || 0),
        pending: Number(stats.pending || 0),
        published: Number(stats.published || 0),
        failed: Number(stats.failed || 0),
        pendingReview: Number(stats.pending_review || 0),
        rejected: Number(stats.rejected || 0)
      }
    });
  } catch (error) {
    console.error('[Posts Stats Error]', error.message);
    return res.status(500).json({ success: false, message: 'Không thể tải thống kê bài đăng.' });
  }
});

// (L08) Thông báo ở thanh trên cùng: bài đăng lỗi, bài chờ duyệt / bị từ chối, Fanpage mất kết nối,
// bình luận tiêu cực cần chủ Page xem. Chỉ đọc dữ liệu trong phạm vi của tài khoản.
app.get('/api/notifications', requireAuth, async (req, res) => {
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const items = [];
    const snippet = (text) => {
      const value = String(text || '').replace(/\s+/g, ' ').trim();
      return value.length > 60 ? `${value.slice(0, 60)}…` : value;
    };

    const failedRequest = pool.request();
    const failed = (await failedRequest.query(`SELECT TOP 5 id, content, scheduled_at FROM Posts WHERE status = 'failed' AND ${applyPostScope(req, failedRequest)} ORDER BY id DESC`)).recordset;
    for (const post of failed) {
      items.push({ id: `failed-${post.id}`, level: 'error', title: `Bài #${post.id} đăng thất bại`, detail: snippet(post.content), href: '/post-planner/list?status=failed', at: post.scheduled_at });
    }

    const canReview = hasPermission(req.user.role, PERMISSIONS.POSTS_TEAM);
    const reviewRequest = pool.request();
    const pendingReview = Number((await reviewRequest.query(`SELECT COUNT(*) AS total FROM Posts WHERE status = 'pending_review' AND ${applyPostScope(req, reviewRequest)}`)).recordset[0]?.total || 0);
    if (pendingReview > 0) {
      items.push({
        id: 'pending-review',
        level: canReview ? 'warning' : 'info',
        title: canReview ? `${pendingReview} bài đang chờ bạn duyệt` : `${pendingReview} bài đang chờ Quản lý duyệt`,
        detail: 'Bài AI ngành nhạy cảm hoặc có thông tin cần kiểm tra trước khi đăng.',
        href: '/post-planner/list?status=pending_review'
      });
    }

    const rejectedRequest = pool.request();
    const rejected = (await rejectedRequest.query(`SELECT TOP 3 id, review_note FROM Posts WHERE status = 'rejected' AND ${applyPostScope(req, rejectedRequest)} ORDER BY id DESC`)).recordset;
    for (const post of rejected) {
      items.push({ id: `rejected-${post.id}`, level: 'warning', title: `Bài #${post.id} bị từ chối`, detail: snippet(post.review_note || 'Người duyệt không ghi lý do.'), href: '/post-planner/list?status=rejected' });
    }

    const pages = await getConnectedPages(req.user.sub);
    for (const page of pages.filter((item) => !item.isValid)) {
      items.push({ id: `page-${page.id}`, level: 'error', title: `Fanpage "${page.name}" mất kết nối`, detail: 'Token không còn hiệu lực — hãy kết nối lại Facebook ở mục Kênh.', href: '/channels' });
    }

    const moderatedIds = pages.filter((page) => page.canModerate).map((page) => String(page.id));
    if (moderatedIds.length) {
      try {
        const logRequest = pool.request().input('since', sql.DateTime2, new Date(Date.now() - 24 * 3600 * 1000));
        const placeholders = moderatedIds.slice(0, 50).map((pageId, index) => {
          logRequest.input(`notifyPage${index}`, sql.VarChar(64), pageId);
          return `@notifyPage${index}`;
        }).join(', ');
        const negative = Number((await logRequest.query(`
          SELECT COUNT(*) AS total FROM CommentAiLogs
           WHERE page_id IN (${placeholders}) AND created_at >= @since AND status = 'skipped'
             AND (error LIKE 'negative_%' OR error LIKE 'profanity_%')
        `)).recordset[0]?.total || 0);
        if (negative > 0) {
          items.push({ id: 'negative-comments', level: 'warning', title: `${negative} bình luận tiêu cực cần bạn xem`, detail: 'Tool không tự trả lời các bình luận này trong 24 giờ qua.', href: '/comment-ai' });
        }
      } catch {
        // Chưa dùng Trả lời bình luận (chưa có bảng nhật ký): bỏ qua
      }
    }

    return res.json({ success: true, items, count: items.length });
  } catch (error) {
    return sendApiError(res, 'Notifications Error', error, 'Không tải được thông báo.');
  }
});

// Báo cáo kênh (trang Báo cáo): lượt xem tách nguồn, người xem, tương tác, người theo dõi — so với kỳ trước
app.get('/api/reports/overview', requireAuth, async (req, res) => {
  try {
    const pages = await getConnectedPages(req.user.sub);
    const requested = req.query.pageId ? String(req.query.pageId) : 'all';
    let targetPages = pages;
    if (requested !== 'all') {
      targetPages = pages.filter((page) => String(page.id) === requested);
      if (!targetPages.length) return res.status(403).json({ success: false, message: 'Không có quyền xem Fanpage này.' });
    }
    const list = [...new Map(pages.map((page) => [String(page.id), { id: String(page.id), name: page.name }])).values()];
    if (!targetPages.length) {
      return res.json({ success: true, available: false, pagesList: [], message: 'Tài khoản chưa có Fanpage nào được kết nối.' });
    }
    const overview = await reportService.getOverview(
      targetPages.map((page) => ({ id: String(page.id), name: page.name })),
      Number.parseInt(req.query.days, 10),
      { force: req.query.refresh === '1' }
    );
    return res.json({ success: true, available: true, pagesList: list, ...overview });
  } catch (error) {
    return sendApiError(res, 'Report Overview Error', error, 'Không tải được báo cáo kênh.');
  }
});

app.get('/api/reports/insights', requireAuth, async (req, res) => {
  let requestedPageId = req.query.pageId ? String(req.query.pageId) : '';
  let pages = [];
  try {
    pages = await getConnectedPages(req.user.sub);
    if (!pages || pages.length === 0) {
      return res.json({
        success: true,
        available: false,
        days: 14,
        pages: [],
        summary: { totalViews: 0, totalEngagements: 0, totalReactions: 0, totalComments: 0, totalShares: 0, totalPosts: 0, avgEngagementPerPost: 0 },
        chartData: [],
        metrics: [],
        topPosts: [],
        message: 'Tài khoản chưa có Fanpage nào được kết nối.'
      });
    }
  } catch (error) {
    return sendApiError(res, 'Insights Page Lookup Error', error, 'Không thể tải danh sách Fanpage.');
  }

  const daysValue = Number.parseInt(req.query.days, 10);
  const days = [7, 14, 30].includes(daysValue) ? daysValue : 14;
  const until = new Date();
  const since = new Date(until.getTime() - days * 86400000);

  // Chọn danh sách Page cần tổng hợp: 1 page cụ thể hoặc tất cả page
  let targetPages = [];
  if (requestedPageId && requestedPageId !== 'all') {
    const found = pages.find((p) => String(p.id) === requestedPageId);
    if (!found) return res.status(403).json({ success: false, message: 'Không có quyền truy cập Fanpage này.' });
    targetPages = [found];
  } else if (requestedPageId === 'all') {
    targetPages = pages;
  } else {
    targetPages = [pages[0]];
  }

  // Khởi tạo timeline map theo từng ngày trong khoảng [since, until]
  const dailyMap = {};
  for (let d = new Date(since); d <= until; d.setDate(d.getDate() + 1)) {
    const key = d.toISOString().slice(0, 10);
    const dayLabel = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
    dailyMap[key] = {
      date: dayLabel,
      fullDate: key,
      endTime: d.toISOString(),
      views: 0,
      engagements: 0,
      reactions: 0,
      comments: 0,
      shares: 0,
      postsCount: 0
    };
  }

  let totalReactions = 0;
  let totalComments = 0;
  let totalShares = 0;
  let totalEngagements = 0;
  let totalViews = 0;
  let totalPosts = 0;
  const allPostsList = [];
  const expiredPagesList = [];

  const version = process.env.FB_GRAPH_VERSION || 'v19.0';
  const pool = await getPool();

  for (const p of targetPages) {
    let fbPosts = [];
    let pageToken = '';
    try {
      pageToken = await getFacebookPageAccessToken(p.id);

      // 1. Thử lấy Lượt hiển thị bài viết Page-level thực tế (page_media_view) từ Facebook
      try {
        const pageInsResult = await axios.get(`https://graph.facebook.com/${version}/${p.id}/insights`, {
          params: {
            metric: 'page_media_view',
            period: 'day',
            since: Math.floor(since.getTime() / 1000),
            until: Math.floor(until.getTime() / 1000),
            access_token: pageToken
          },
          timeout: 2500
        });
        const pData = pageInsResult.data?.data || [];
        const impMetric = pData.find(m => m.name === 'page_media_view');
        if (impMetric && Array.isArray(impMetric.values)) {
          for (const v of impMetric.values) {
            const dateKey = (v.end_time || '').slice(0, 10);
            const valNum = Number(v.value) || 0;
            if (dailyMap[dateKey]) {
              dailyMap[dateKey].views += valNum;
            }
            totalViews += valNum;
          }
        }
      } catch (_) {
        // Page level insights có thể không khả dụng nếu Page dưới 100 followers
      }

      // 2. Lấy danh sách bài viết thực tế cùng reactions, comments, shares từ Facebook
      const fbResult = await axios.get(`https://graph.facebook.com/${version}/${p.id}/posts`, {
        params: {
          fields: 'id,message,created_time,shares,permalink_url,full_picture,reactions.summary(true),comments.summary(true)',
          since: Math.floor(since.getTime() / 1000),
          until: Math.floor(until.getTime() / 1000),
          limit: 30,
          access_token: pageToken
        },
        timeout: 4000
      });
      if (Array.isArray(fbResult.data?.data)) {
        fbPosts = fbResult.data.data;
      }
    } catch (fbErr) {
      const fbErrorObj = fbErr.response?.data?.error;
      const errCode = fbErrorObj?.code;
      const errMsg = fbErrorObj?.message || fbErr.message;
      if (errCode === 190) {
        expiredPagesList.push(p.name);
        try {
          await pool.request()
            .input('pageId', sql.VarChar(64), String(p.id))
            .query('UPDATE dbo.FacebookPages SET is_valid = 0 WHERE page_id = @pageId');
        } catch (_) {}
      }
      console.warn(`[Insights Warning] Lỗi đọc Facebook cho Page ${p.id}:`, errMsg);
    }

    // 3. Lấy thêm bài viết đã đăng lưu trong local database
    let dbPosts = [];
    try {
      const dbRes = await pool.request()
        .input('pageId', sql.VarChar(64), String(p.id))
        .input('sinceDate', sql.DateTime2, since)
        .query(`SELECT id, page_id, content, media_links, media_thumb, media_type, created_at, updated_at, facebook_post_id FROM Posts WHERE page_id = @pageId AND status = 'published' AND (created_at >= @sinceDate OR updated_at >= @sinceDate)`);
      dbPosts = dbRes.recordset || [];
    } catch (dbErr) {
      console.warn('[Insights DB lookup]', dbErr.message);
    }

    // Gộp và chuẩn hóa bài viết
    const processedPostIds = new Set();

    // Duyệt nhanh từng bài viết từ Facebook trong bộ nhớ (siêu tốc, không làm nghẽn mạng)
    for (const item of fbPosts) {
      processedPostIds.add(item.id);
      const reactions = Number(item.reactions?.summary?.total_count) || 0;
      const comments = Number(item.comments?.summary?.total_count) || 0;
      const shares = Number(item.shares?.count) || 0;
      const engagements = reactions + comments + shares;

      const postTime = new Date(item.created_time);
      const dateKey = postTime.toISOString().slice(0, 10);

      totalReactions += reactions;
      totalComments += comments;
      totalShares += shares;
      totalEngagements += engagements;
      totalPosts += 1;

      if (dailyMap[dateKey]) {
        dailyMap[dateKey].reactions += reactions;
        dailyMap[dateKey].comments += comments;
        dailyMap[dateKey].shares += shares;
        dailyMap[dateKey].engagements += engagements;
        dailyMap[dateKey].postsCount += 1;
      }

      allPostsList.push({
        id: item.id,
        pageId: p.id,
        pageName: p.name,
        message: item.message || 'Bài đăng không có văn bản',
        created_time: item.created_time,
        permalink_url: item.permalink_url || `https://facebook.com/${item.id}`,
        full_picture: item.full_picture || null,
        reactions,
        comments,
        shares,
        engagements,
        views: 0
      });
    }

    // Duyệt các bài từ DB chưa có trong fbPosts
    for (const post of dbPosts) {
      if (post.facebook_post_id && processedPostIds.has(post.facebook_post_id)) continue;
      totalPosts += 1;
      const postTime = new Date(post.created_at || post.updated_at || since);
      const dateKey = postTime.toISOString().slice(0, 10);

      if (dailyMap[dateKey]) {
        dailyMap[dateKey].postsCount += 1;
      }

      let picture = post.media_thumb || null;
      if (!picture && post.media_links) {
        try {
          const links = JSON.parse(post.media_links);
          if (Array.isArray(links) && links.length > 0) picture = links[0];
        } catch (_) {}
      }

      allPostsList.push({
        id: post.facebook_post_id || `local-${post.id}`,
        pageId: p.id,
        pageName: p.name,
        message: post.content || 'Bài đăng tự động',
        created_time: postTime.toISOString(),
        permalink_url: post.facebook_post_id ? `https://facebook.com/${post.facebook_post_id}` : null,
        full_picture: picture,
        reactions: 0,
        comments: 0,
        shares: 0,
        engagements: 0,
        views: 0
      });
    }
  }

  // Sắp xếp top bài viết tương tác cao nhất
  allPostsList.sort((a, b) => b.engagements - a.engagements || b.views - a.views);

  // Lấy lượt xem thật cho Top 5 bài viết chạy song song (Promise.allSettled) với timeout ngắn (1.2s)
  const topFive = allPostsList.slice(0, 5);
  await Promise.allSettled(
    topFive.map(async (post) => {
      try {
        const token = await getFacebookPageAccessToken(post.pageId).catch(() => null);
        if (!token) return;
        const insRes = await axios.get(`https://graph.facebook.com/${version}/${post.id}/insights`, {
          params: { metric: 'post_media_view', access_token: token },
          timeout: 1200
        });
        const mData = insRes.data?.data || [];
        const m = mData.find((x) => x.name === 'post_media_view');
        if (m && Array.isArray(m.values) && m.values.length > 0) {
          post.views = Number(m.values[0].value) || 0;
        }
      } catch (_) {}
    })
  );

  // Cập nhật lại totalViews nếu có từ posts
  if (totalViews === 0) {
    totalViews = allPostsList.reduce((sum, item) => sum + (item.views || 0), 0);
  }
  const topPosts = allPostsList.slice(0, 10);

  const chartData = Object.values(dailyMap);
  const avgEngagementPerPost = totalPosts > 0 ? Math.round((totalEngagements / totalPosts) * 10) / 10 : 0;

  // ═══ TIKTOK: Lấy bài đăng TikTok đã xuất bản từ database ═══
  // TikTok không có API public Insights → chỉ đếm số bài đã đăng thành công
  let tiktokSummary = { totalPosts: 0, totalAccounts: 0 };
  const tiktokTopPosts = [];

  try {
    const tiktokDbRes = await pool.request()
      .input('sinceDate', sql.DateTime2, since)
      .query(`
        SELECT p.id, p.content, p.media_links, p.tiktok_account_id, p.published_at, p.created_at,
               t.username, t.nickname, t.avatar_url
        FROM Posts p
        LEFT JOIN TikTokAccounts t ON CAST(t.id AS VARCHAR(50)) = p.tiktok_account_id
        WHERE p.platform = 'tiktok'
          AND p.status = 'published'
          AND (p.published_at >= @sinceDate OR p.created_at >= @sinceDate)
        ORDER BY COALESCE(p.published_at, p.created_at) DESC
      `);

    const tiktokPosts = tiktokDbRes.recordset || [];
    const accountSet = new Set();

    for (const tp of tiktokPosts) {
      if (tp.tiktok_account_id) accountSet.add(tp.tiktok_account_id);

      const postTime = new Date(tp.published_at || tp.created_at || since);
      const dateKey = postTime.toISOString().slice(0, 10);

      // Cộng vào dailyMap chung (thêm cột tiktokPosts riêng)
      if (dailyMap[dateKey]) {
        dailyMap[dateKey].tiktokPosts = (dailyMap[dateKey].tiktokPosts || 0) + 1;
      }

      // Lấy thumbnail đầu tiên từ media_links
      let thumbUrl = null;
      if (tp.media_links) {
        try {
          const links = JSON.parse(tp.media_links);
          thumbUrl = Array.isArray(links) ? links[0] : links;
        } catch (_) { thumbUrl = tp.media_links; }
      }

      tiktokTopPosts.push({
        id: `tiktok-${tp.id}`,
        platform: 'tiktok',
        pageId: tp.tiktok_account_id || '',
        pageName: tp.nickname || tp.username || 'TikTok',
        avatarUrl: tp.avatar_url || null,
        message: tp.content || '(Video TikTok)',
        created_time: tp.published_at || tp.created_at || '',
        permalink_url: null,
        full_picture: typeof thumbUrl === 'string' && thumbUrl.startsWith('local://') ? null : thumbUrl,
        reactions: 0,
        comments: 0,
        shares: 0,
        engagements: 0,
        views: 0
      });
    }

    tiktokSummary = { totalPosts: tiktokPosts.length, totalAccounts: accountSet.size };
  } catch (ttErr) {
    console.warn('[Insights] Không thể tải bài TikTok:', ttErr.message);
  }

  // Gộp TikTok vào danh sách bài chung (FB trước, TikTok sau, sắp theo ngày mới nhất)
  allPostsList.forEach(p => { if (!p.platform) p.platform = 'facebook'; });
  const combinedTopPosts = [...topPosts, ...tiktokTopPosts]
    .sort((a, b) => new Date(b.created_time) - new Date(a.created_time))
    .slice(0, 15);

  const finalChartData = Object.values(dailyMap);

  const metrics = [
    {
      name: 'page_post_engagements',
      period: 'day',
      values: finalChartData.map((d) => ({ endTime: d.endTime, value: d.engagements }))
    },
    {
      name: 'post_views',
      period: 'day',
      values: finalChartData.map((d) => ({ endTime: d.endTime, value: d.views }))
    },
    {
      name: 'tiktok_posts',
      period: 'day',
      values: finalChartData.map((d) => ({ endTime: d.endTime, value: d.tiktokPosts || 0 }))
    }
  ];

  return res.json({
    success: true,
    available: true,
    days,
    selectedPageId: requestedPageId || (targetPages[0]?.id || 'all'),
    pages: pages.map((p) => ({ id: p.id, name: p.name })),
    tokenExpired: expiredPagesList.length > 0,
    expiredPages: expiredPagesList,
    tokenErrorMessage: expiredPagesList.length > 0
      ? `Token của Fanpage (${expiredPagesList.join(', ')}) đã hết hạn từ Facebook. Vui lòng vào "Quản lý kênh" để cập nhật Token mới để Facebook đồng bộ số liệu chuẩn nhất.`
      : null,
    summary: {
      totalViews,
      totalEngagements,
      totalReactions,
      totalComments,
      totalShares,
      totalPosts,
      avgEngagementPerPost,
      tiktok: tiktokSummary
    },
    chartData: finalChartData,
    metrics,
    topPosts: combinedTopPosts,
    message: null
  });
});


// ═══ CHI TIẾT BÀI ĐĂNG (KÈM SEEDING COMMENTS) ═══
app.get('/api/posts/:postId', requireAuth, async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const postRequest = pool.request().input('id', sql.Int, postId);
    const postResult = await postRequest.query(`SELECT * FROM Posts WHERE id = @id AND ${applyPostScope(req, postRequest)}`);
    const post = postResult.recordset[0];
    if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài đăng hoặc bạn không có quyền xem.' });

    const commentsResult = await pool.request()
      .input('postId', sql.Int, postId)
      .query('SELECT * FROM PostComments WHERE post_id = @postId ORDER BY comment_index ASC');

    let primaryMediaLink = null;
    if (post.media_links) {
      try {
        const parsed = JSON.parse(post.media_links);
        primaryMediaLink = Array.isArray(parsed) ? parsed[0] : parsed;
      } catch {
        primaryMediaLink = typeof post.media_links === 'string' ? post.media_links.split(',')[0].trim() : null;
      }
    }

    return res.json({
      success: true,
      post: {
        ...post,
        media_link: post.media_link || post.media_thumb || primaryMediaLink || null,
        comments: commentsResult.recordset
      }
    });
  } catch (error) {
    console.error('[Get Post Detail Error]', error.message);
    return res.status(500).json({ success: false, message: 'Không thể tải chi tiết bài đăng.' });
  }
});

// ═══ HỦY LỊCH BÀI ĐĂNG (CANCEL SCHEDULED POST) ═══
app.put('/api/posts/:postId/cancel', requireAuth, async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const request = pool.request().input('id', sql.Int, postId);
    const check = await request.query(`SELECT id, page_id, status, facebook_post_id FROM Posts WHERE id = @id AND ${applyPostScope(req, request)}`);
    const post = check.recordset[0];
    if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài đăng hoặc không có quyền.' });
    if (post.status !== 'pending') {
      return res.status(400).json({ success: false, message: 'Chỉ có thể hủy lịch các bài đang ở trạng thái Chờ đăng (pending).' });
    }

    if (post.facebook_post_id) {
      await cancelFacebookScheduledPost({ pageId: post.page_id, facebookPostId: post.facebook_post_id });
    }

    await pool.request().input('id', sql.Int, postId).query("UPDATE Posts SET status = 'cancelled' WHERE id = @id");
    await removePostFromQueue(postId).catch(() => {});

    return res.json({ success: true, message: 'Đã hủy lịch đăng bài thành công.' });
  } catch (error) {
    console.error('[Cancel Post Error]', error.message);
    return res.status(500).json({ success: false, message: 'Không thể hủy lịch bài đăng: ' + error.message });
  }
});

// ═══ DUYỆT BÀI (bài AI ngành nhạy cảm do Thành viên tạo) — chỉ Quản lý / Quản trị viên ═══
// approve: chuyển sang Chờ đăng và lên lịch (giờ đã qua thì đăng ngay); reject: chuyển sang Bị từ chối kèm lý do
app.post('/api/posts/:postId/review', requirePermission(PERMISSIONS.POSTS_TEAM), async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  const action = String(req.body?.action || '');
  if (!['approve', 'reject'].includes(action)) return res.status(400).json({ success: false, message: 'Thao tác duyệt không hợp lệ.' });
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const checkRequest = pool.request().input('id', sql.Int, postId);
    const post = (await checkRequest.query(`SELECT id, scheduled_at, status, review_note FROM Posts WHERE id = @id AND ${applyPostScope(req, checkRequest)}`)).recordset[0];
    if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài đăng hoặc bạn không có quyền.' });
    if (post.status !== 'pending_review') return res.status(400).json({ success: false, message: 'Bài này không ở trạng thái Chờ duyệt.' });

    const reviewer = req.user.name || req.user.username;
    const reason = String(req.body?.reason || '').trim().slice(0, 300);
    if (action === 'reject') {
      await pool.request()
        .input('id', sql.Int, postId)
        .input('note', sql.NVarChar(1000), `Từ chối bởi ${reviewer}${reason ? `: ${reason}` : ''}`)
        .query("UPDATE Posts SET status = 'rejected', review_note = @note WHERE id = @id AND status = 'pending_review'");
      return res.json({ success: true, message: 'Đã từ chối bài đăng.' });
    }

    const planned = new Date(post.scheduled_at);
    const schedule = Number.isNaN(planned.getTime()) || planned.getTime() < Date.now() ? new Date() : planned;
    const updated = await pool.request()
      .input('id', sql.Int, postId)
      .input('scheduledAt', sql.DateTime2, schedule)
      .input('note', sql.NVarChar(1000), `Đã duyệt bởi ${reviewer}${reason ? `: ${reason}` : ''}`)
      .query("UPDATE Posts SET status = 'pending', scheduled_at = @scheduledAt, review_note = @note OUTPUT INSERTED.id WHERE id = @id AND status = 'pending_review'");
    if (!updated.recordset.length) return res.status(409).json({ success: false, message: 'Bài vừa được người khác xử lý.' });
    await standaloneScheduler.schedulePost(postId, schedule).catch((error) => console.error(`[Review Post ${postId}]`, error.message));
    return res.json({ success: true, message: schedule.getTime() <= Date.now() + 60000 ? 'Đã duyệt — bài sẽ được đăng ngay.' : 'Đã duyệt — bài sẽ được đăng đúng giờ đã hẹn.' });
  } catch (error) {
    console.error('[Review Post Error]', error.message);
    return res.status(500).json({ success: false, message: 'Không thể duyệt bài đăng.' });
  }
});

// ═══ THỐNG KÊ TƯƠNG TÁC THỜI GIAN THỰC TỪ FACEBOOK GRAPH API (ANALYTICS) ═══
app.get('/api/posts/:postId/analytics', requireAuth, async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const request = pool.request().input('id', sql.Int, postId);
    const result = await request.query(`SELECT id, page_id, status, facebook_post_id FROM Posts WHERE id = @id AND ${applyPostScope(req, request)}`);
    const post = result.recordset[0];
    if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài đăng hoặc bạn không có quyền xem.' });
    if (!post.facebook_post_id) {
      return res.status(400).json({ success: false, message: 'Bài viết này chưa được xuất bản lên Facebook nên chưa có số liệu tương tác.' });
    }

    const token = await getFacebookPageAccessToken(post.page_id);
    const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';
    let analytics = {
      likes: 0,
      comments: 0,
      shares: 0,
      views: 0,
      fbPostId: post.facebook_post_id
    };

    try {
      // 1. Thử lấy dạng Feed Post thông thường
      const fbRes = await axios.get(`https://graph.facebook.com/${graphVersion}/${post.facebook_post_id}`, {
        params: {
          fields: 'shares,reactions.summary(total_count),comments.summary(total_count)',
          access_token: token
        },
        timeout: 10000
      });

      const data = fbRes.data || {};
      analytics.likes = data.reactions?.summary?.total_count ?? 0;
      analytics.comments = data.comments?.summary?.total_count ?? 0;
      analytics.shares = data.shares?.count ?? 0;
    } catch (feedErr) {
      // 2. Nếu là Video Object (Facebook trả về lỗi nonexisting field shares hoặc reactions)
      try {
        const videoRes = await axios.get(`https://graph.facebook.com/${graphVersion}/${post.facebook_post_id}`, {
          params: {
            fields: 'id,likes.summary(true),comments.summary(true),views',
            access_token: token
          },
          timeout: 10000
        });
        const vData = videoRes.data || {};
        analytics.likes = vData.likes?.summary?.total_count ?? 0;
        analytics.comments = vData.comments?.summary?.total_count ?? 0;
        analytics.views = vData.views ?? 0;
        analytics.shares = 0;
      } catch (videoErr) {
        const errMsg = videoErr.response?.data?.error?.message || feedErr.response?.data?.error?.message || feedErr.message;
        console.warn('[Post Analytics Warning]', errMsg);
        return res.status(502).json({ success: false, message: errMsg });
      }
    }

    return res.json({ success: true, analytics });
  } catch (error) {
    const errMsg = error.response?.data?.error?.message || error.message || 'Không thể lấy dữ liệu tương tác từ Facebook.';
    console.warn('[Post Analytics Warning]', errMsg);
    return res.status(502).json({ success: false, message: errMsg });
  }
});

app.get('/api/posts/:postId/publish-now', (_req, res) => res.status(405).json({ success: false, message: 'Dùng POST để đưa bài vào hàng đợi.' }));
app.post('/api/posts/:postId/publish-now', requireAuth, async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();

    // Kiểm tra quyền trước khi đụng tới lịch hẹn trên Facebook
    const checkRequest = pool.request().input('id', sql.Int, postId);
    const check = await checkRequest.query(`SELECT id, page_id, facebook_post_id FROM Posts WHERE id = @id AND ${applyPostScope(req, checkRequest)}`);
    const existingPost = check.recordset[0];
    if (!existingPost) return res.status(404).json({ success: false, message: 'Không tìm thấy bài đăng hoặc bạn không có quyền.' });
    if (existingPost.facebook_post_id) {
      await cancelFacebookScheduledPost({ pageId: existingPost.page_id, facebookPostId: existingPost.facebook_post_id });
    }

    const request = pool.request().input('id', sql.Int, postId).input('scheduledAt', sql.DateTime2, new Date());
    const result = await request.query(`UPDATE Posts SET scheduled_at=@scheduledAt,status='pending',facebook_post_id=NULL OUTPUT INSERTED.id WHERE id=@id AND status IN ('pending','scheduled','failed','cancelled');`);
    if (result.recordset.length === 0) {
      return res.status(400).json({ success: false, message: 'Bài viết không ở trạng thái có thể đăng ngay.' });
    }
    try {
      await standaloneScheduler.schedulePost(postId, new Date());
    } catch (queueErr) {
      console.error(`[Publish Now Schedule Warning postId ${postId}]`, queueErr.message);
    }
    return res.status(202).json({ success: true, message: 'Đã đưa bài đăng vào hàng đợi để xuất bản ngay.' });
  } catch (error) {
    console.error('[Publish Now Error]', error.message);
    return res.status(500).json({ success: false, message: error.message || 'Không thể đưa bài vào hàng đợi.' });
  }
});

app.post('/api/posts/:postId/comments/instant', requireAuth, async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  const content = typeof req.body.content === 'string' ? req.body.content.trim() : '';
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  if (!content) return res.status(400).json({ success: false, message: 'Nội dung bình luận seeding không được để trống.' });

  try {
    const pool = await getPool();
    const postRequest = pool.request().input('id', sql.Int, postId);
    const postRes = await postRequest.query(`SELECT facebook_post_id, page_id, created_by_user_id FROM Posts WHERE id = @id AND ${applyPostScope(req, postRequest)}`);
    const post = postRes.recordset[0];
    if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài viết hoặc bạn không có quyền comment.' });
    if (!post.facebook_post_id) {
      return res.status(400).json({ success: false, message: 'Bài viết chưa được xuất bản lên Facebook.' });
    }

    const pageAccessToken = await getFacebookPageAccessToken(post.page_id);
    const graphVersion = process.env.FB_GRAPH_VERSION || 'v19.0';
    const fbRes = await axios.post(`https://graph.facebook.com/${graphVersion}/${post.facebook_post_id}/comments`, {
      message: content,
      access_token: pageAccessToken
    });

    await pool.request()
      .input('postId', sql.Int, postId)
      .input('content', sql.NVarChar, content)
      .input('delayMinutes', sql.Int, 0)
      .query("INSERT INTO PostComments (post_id, comment_index, content, delay_minutes, status) VALUES (@postId, 99, @content, @delayMinutes, 'posted');");

    return res.json({ success: true, message: 'Đã gửi comment seeding lên Facebook thành công!', fbCommentId: fbRes.data?.id });
  } catch (error) {
    const errMsg = error.response?.data?.error?.message || error.message;
    console.error('[Instant Comment Error]', errMsg);
    return res.status(500).json({ success: false, message: errMsg });
  }
});

app.delete('/api/posts/:postId', requireAuth, async (req, res) => {
  const postId = Number.parseInt(req.params.postId, 10);
  if (!Number.isSafeInteger(postId) || postId <= 0) return res.status(400).json({ success: false, message: 'ID bài đăng không hợp lệ.' });
  try {
    await ensurePostOwnershipSchema();
    const pool = await getPool();
    const request = pool.request().input('id', sql.Int, postId);
    const result = await request.query(`SELECT id,page_id,status,facebook_post_id,media_links,created_by_user_id FROM Posts WHERE id=@id AND ${applyPostScope(req, request)}`);
    const post = result.recordset[0];
    if (!post) return res.status(404).json({ success: false, message: 'Không tìm thấy bài đăng.' });
    if (!['pending', 'failed', 'pending_review', 'rejected', 'cancelled'].includes(post.status)) return res.status(409).json({ success: false, message: 'Chỉ xóa được bài chờ đăng, chờ duyệt, bị từ chối, đã hủy hoặc thất bại.' });
    if (post.facebook_post_id && post.status === 'pending') {
      await cancelFacebookScheduledPost({ pageId: post.page_id, facebookPostId: post.facebook_post_id });
    }
    await removePostFromQueue(postId);
    const transaction = new sql.Transaction(pool);
    await transaction.begin();
    try {
      await new sql.Request(transaction).input('id', sql.Int, postId).query('DELETE FROM PostComments WHERE post_id=@id; DELETE FROM Posts WHERE id=@id;');
      await transaction.commit();
    } catch (error) {
      await transaction.rollback();
      throw error;
    }
    try {
      const mediaLinks = JSON.parse(post.media_links || '[]');
      for (const link of Array.isArray(mediaLinks) ? mediaLinks : [mediaLinks]) {
        const name = localMediaFilename(link);
        if (name) await fs.promises.unlink(path.resolve(mediaDirectory, name)).catch(() => {});
      }
    } catch {}
    return res.json({ success: true, message: 'Đã xóa bài đăng.' });
  } catch (error) {
    console.error('[Delete Post Error]', error.message);
    return res.status(500).json({ success: false, message: 'Không thể xóa bài đăng.' });
  }
});

function findTikTokAccount(identifier, tiktokAccounts) {
  if (!identifier) return null;
  const idStr = String(identifier).trim();
  const byId = tiktokAccounts.find((t) => String(t.id) === idStr);
  if (byId) return byId;
  const cleanUser = idStr.replace(/^@/, '').toLowerCase();
  const byUser = tiktokAccounts.find((t) => (t.username && t.username.toLowerCase() === cleanUser));
  if (byUser) return byUser;
  const byNick = tiktokAccounts.find((t) => (t.nickname && t.nickname.toLowerCase() === idStr.toLowerCase()));
  if (byNick) return byNick;
  return null;
}

app.post('/api/posts/bulk-preview', requireAuth, memoryUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'Vui lòng upload file Excel để xem trước.' });
    await ensurePostOwnershipSchema();
    const rawPosts = parseBulkExcel(req.file.buffer);

    // 1. Danh sách Facebook Pages
    const connectedPages = await getConnectedPages(req.user.sub);
    const connectedMap = new Map(connectedPages.map((p) => [String(p.id), p.name]));
    const defaultPage = connectedPages[0];

    // 2. Danh sách TikTok Accounts
    let tiktokAccounts = [];
    try {
      tiktokAccounts = await tiktokService.listTikTokAccounts(req.user.sub);
    } catch (err) {
      console.warn('[Bulk Preview] Chưa tải được TikTok accounts:', err.message);
    }
    const defaultTikTok = req.body.defaultTiktokAccountId
      ? tiktokAccounts.find((t) => String(t.id) === String(req.body.defaultTiktokAccountId))
      : tiktokAccounts[0];

    // Mở rộng bài đăng: platform='all' → FB + TikTok; nhiều pageIds → 1 post mỗi page
    const expandedPosts = [];
    for (const post of rawPosts) {
      const ids = post.pageIds && post.pageIds.length > 0 ? post.pageIds : (post.pageId ? [post.pageId] : [null]);
      if (post.platform === 'all') {
        // Đăng lên tất cả FB pages trong ids
        for (const pid of ids) {
          expandedPosts.push({ ...post, pageId: pid, pageIds: [pid], platform: 'facebook', subRow: `FB | ${pid || 'default'}` });
        }
        // Đăng thêm TikTok (1 lần)
        expandedPosts.push({ ...post, platform: 'tiktok', subRow: 'TikTok' });
      } else if (ids.length > 1) {
        // Nhiều Page IDs trong cùng 1 dòng → tạo 1 post riêng cho mỗi page
        for (const pid of ids) {
          expandedPosts.push({ ...post, pageId: pid, pageIds: [pid], subRow: pid || '' });
        }
      } else {
        expandedPosts.push({ ...post, pageId: ids[0], pageIds: ids });
      }
    }

    const previewList = expandedPosts.map((post) => {
      const isTikTok = post.platform === 'tiktok';

      if (isTikTok) {
        const ttAcc = findTikTokAccount(post.pageId, tiktokAccounts) || defaultTikTok;
        const isConnected = Boolean(ttAcc);
        const channelName = ttAcc
          ? `${ttAcc.nickname || ttAcc.username || 'TikTok'} (@${ttAcc.username || ttAcc.id})`
          : (post.pageId ? `TikTok ${post.pageId} (Chưa kết nối)` : 'Chưa gán tài khoản TikTok');
        const channelId = ttAcc ? String(ttAcc.id) : (post.pageId || '');

        let error = null;
        if (!isConnected) {
          error = 'Tài khoản TikTok này chưa được kết nối trong hệ thống.';
        } else if (!post.content || post.content.trim().length === 0) {
          error = 'Nội dung/Tiêu đề video TikTok không được để trống.';
        } else if (!post.scheduledAt || Number.isNaN(new Date(post.scheduledAt).getTime())) {
          error = 'Thời gian đăng không hợp lệ.';
        } else if (!post.mediaLinks || post.mediaLinks.length === 0) {
          error = 'Đăng TikTok bắt buộc phải có link video (cột Media Link).';
        } else if (post.mediaType !== 'video' && post.mediaType !== 'reel') {
          error = 'TikTok chỉ hỗ trợ đăng video (.mp4, .mov).';
        }

        return {
          rowIndex: post.rowIndex,
          subRow: post.subRow || null,
          platform: 'tiktok',
          pageId: channelId,
          pageName: channelName,
          isPageConnected: isConnected,
          content: post.content,
          scheduledAt: post.scheduledAt,
          mediaType: 'video',
          mediaLinks: post.mediaLinks,
          commentsCount: 0,
          comments: [],
          valid: !error,
          error
        };
      } else {
        // Facebook Post
        const pageId = String(post.pageId || req.body.defaultPageId || defaultPage?.id || '');
        const isPageConnected = connectedMap.has(pageId);
        const pageName = isPageConnected ? connectedMap.get(pageId) : (post.pageId ? `Page ${post.pageId} (Chưa kết nối)` : 'Chưa gán Page');

        let error = null;
        if (!isPageConnected) {
          error = 'Fanpage này chưa được kết nối với hệ thống.';
        } else if (!post.content || post.content.trim().length === 0) {
          error = 'Nội dung bài viết không được để trống.';
        } else if (!post.scheduledAt || Number.isNaN(new Date(post.scheduledAt).getTime())) {
          error = 'Thời gian đăng không hợp lệ.';
        }

        return {
          rowIndex: post.rowIndex,
          subRow: post.subRow || null,
          platform: 'facebook',
          pageId,
          pageName,
          isPageConnected,
          content: post.content,
          scheduledAt: post.scheduledAt,
          mediaType: post.mediaType,
          mediaLinks: post.mediaLinks,
          commentsCount: post.comments.length,
          comments: post.comments,
          valid: !error,
          error
        };
      }
    });

    const validCount = previewList.filter((p) => p.valid).length;
    return res.json({
      success: true,
      total: previewList.length,
      validCount,
      invalidCount: previewList.length - validCount,
      posts: previewList
    });
  } catch (error) {
    console.error('[Bulk Preview Error]', error.message);
    return res.status(400).json({ success: false, message: error.message });
  }
});

app.post('/api/posts/bulk-upload', requireAuth, memoryUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ success: false, message: 'Vui lòng upload file Excel.' });
    await ensurePostOwnershipSchema();
    const rawPosts = parseBulkExcel(req.file.buffer);
    const pool = await getPool();

    // 1. Facebook pages
    const connectedPages = await getConnectedPages(req.user.sub);
    const connectedPageIds = new Set(connectedPages.map((page) => String(page.id)));
    const defaultPageId = req.body.defaultPageId || connectedPages[0]?.id;

    // 2. TikTok accounts
    let tiktokAccounts = [];
    try {
      tiktokAccounts = await tiktokService.listTikTokAccounts(req.user.sub);
    } catch (err) {
      console.warn('[Bulk Upload] Chưa tải được TikTok accounts:', err.message);
    }
    const defaultTikTok = req.body.defaultTiktokAccountId
      ? tiktokAccounts.find((t) => String(t.id) === String(req.body.defaultTiktokAccountId))
      : tiktokAccounts[0];

    // Mở rộng bài đăng: platform='all' → FB + TikTok; nhiều pageIds → 1 post mỗi page
    const posts = [];
    for (const post of rawPosts) {
      const ids = post.pageIds && post.pageIds.length > 0 ? post.pageIds : (post.pageId ? [post.pageId] : [null]);
      if (post.platform === 'all') {
        for (const pid of ids) {
          posts.push({ ...post, pageId: pid, pageIds: [pid], platform: 'facebook', subRow: `FB | ${pid || 'default'}` });
        }
        posts.push({ ...post, platform: 'tiktok', subRow: 'TikTok' });
      } else if (ids.length > 1) {
        for (const pid of ids) {
          posts.push({ ...post, pageId: pid, pageIds: [pid], subRow: pid || '' });
        }
      } else {
        posts.push({ ...post, pageId: ids[0], pageIds: ids });
      }
    }

    const createdIds = [];
    const errors = [];

    for (const post of posts) {
      const isTikTok = post.platform === 'tiktok';

      if (isTikTok) {
        try {
          if (!tiktokService.cookiePostingEnabled()) throw new Error(tiktokService.COOKIE_POSTING_PAUSED_MESSAGE);
          const ttAcc = findTikTokAccount(post.pageId, tiktokAccounts) || defaultTikTok;
          if (!ttAcc) throw new Error('Tài khoản TikTok chưa được kết nối trong hệ thống.');
          const ttId = String(ttAcc.id);

          if (!post.mediaLinks || post.mediaLinks.length === 0) {
            throw new Error('Đăng TikTok bắt buộc phải có link video (Media Link).');
          }

          const inserted = await pool.request()
            .input('pageId', sql.VarChar, ttId)
            .input('ownerId', sql.VarChar(64), req.user.sub)
            .input('content', sql.NVarChar, post.content)
            .input('mediaType', sql.VarChar, 'video')
            .input('mediaLinks', sql.NVarChar, JSON.stringify(post.mediaLinks))
            .input('mediaThumb', sql.VarChar, post.mediaThumb || null)
            .input('scheduledAt', sql.DateTime2, post.scheduledAt)
            .input('status', sql.VarChar, 'pending')
            .input('platform', sql.VarChar(50), 'tiktok')
            .input('tiktokAccountId', sql.VarChar(50), ttId)
            .query(`
              INSERT INTO Posts (page_id, content, media_type, media_links, media_thumb, scheduled_at, status, created_by_user_id, platform, tiktok_account_id)
              OUTPUT INSERTED.id
              VALUES (@pageId, @content, @mediaType, @mediaLinks, @mediaThumb, @scheduledAt, @status, @ownerId, @platform, @tiktokAccountId);
            `);

          const postId = inserted.recordset[0].id;
          createdIds.push(postId);
          await standaloneScheduler.schedulePost(postId, post.scheduledAt);
        } catch (error) {
          errors.push({ row: post.rowIndex, platform: 'tiktok', message: error.message });
        }
      } else {
        // Facebook post
        const transaction = new sql.Transaction(pool);
        try {
          await transaction.begin();
          const pageId = String(post.pageId || defaultPageId || '');
          if (!connectedPageIds.has(pageId)) throw new Error('Page trong dòng Excel chưa được kết nối với Facebook account này.');
          const inserted = await new sql.Request(transaction)
            .input('pageId', sql.VarChar, pageId)
            .input('ownerId', sql.VarChar(64), req.user.sub)
            .input('content', sql.NVarChar, post.content)
            .input('mediaType', sql.VarChar, post.mediaType)
            .input('mediaLinks', sql.NVarChar, JSON.stringify(post.mediaLinks))
            .input('mediaThumb', sql.VarChar, post.mediaThumb)
            .input('scheduledAt', sql.DateTime2, post.scheduledAt)
            .input('status', sql.VarChar, 'pending')
            .input('platform', sql.VarChar(50), 'facebook')
            .query('INSERT INTO Posts (page_id,content,media_type,media_links,media_thumb,scheduled_at,status,created_by_user_id,platform) OUTPUT INSERTED.id VALUES (@pageId,@content,@mediaType,@mediaLinks,@mediaThumb,@scheduledAt,@status,@ownerId,@platform);');
          const postId = inserted.recordset[0].id;
          for (const comment of post.comments) {
            await new sql.Request(transaction)
              .input('postId', sql.Int, postId)
              .input('commentIndex', sql.Int, comment.commentIndex)
              .input('content', sql.NVarChar, comment.content)
              .input('delay', sql.Int, comment.delayMinutes)
              .input('mediaUrl', sql.VarChar, comment.mediaUrl)
              .query("INSERT INTO PostComments (post_id,comment_index,content,delay_minutes,media_url,status) VALUES (@postId,@commentIndex,@content,@delay,@mediaUrl,'pending');");
          }
          await transaction.commit();
          if (canScheduleOnFacebook({ mediaType: post.mediaType, scheduledAt: post.scheduledAt })) {
            try {
              const fbPostId = await schedulePostOnFacebook({
                pageId,
                content: post.content,
                mediaType: post.mediaType,
                mediaLinks: post.mediaLinks,
                scheduledAt: post.scheduledAt
              });
              await pool.request()
                .input('id', sql.Int, postId)
                .input('fbId', sql.NVarChar, fbPostId)
                .query('UPDATE Posts SET facebook_post_id = @fbId WHERE id = @id');
            } catch (fbErr) {
              console.warn(`[Bulk FB Schedule Warning postId ${postId}]`, fbErr.response?.data?.error?.message || fbErr.message);
            }
          }
          try {
            await standaloneScheduler.schedulePost(postId, post.scheduledAt);
            createdIds.push(postId);
          } catch (error) {
            console.error(`[Bulk Schedule Warning postId ${postId}]`, error.message);
            createdIds.push(postId);
          }
        } catch (error) {
          await transaction.rollback().catch(() => {});
          errors.push({ row: post.rowIndex, platform: 'facebook', message: error.message });
        }
      }
    }

    return res.json({
      success: errors.length === 0,
      data: createdIds,
      errors,
      message: `Đã xếp lịch thành công ${createdIds.length}/${posts.length} bài đăng (Facebook & TikTok).`
    });
  } catch (error) {
    console.error('[Bulk Upload Error]', error.message);
    return res.status(400).json({ success: false, message: error.message });
  }
});

// ═══ HEALTH CHECK ENDPOINT (DÙNG ĐỂ CHỐNG NGỦ ĐÔNG TRÊN RENDER / UPTIMEROBOT) ═══
app.get('/api/health', (_req, res) => {
  return res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

// ═══ SERVE STATIC FRONTEND TỪ CLIENT/OUT (DÀNH CHO CHẾ ĐỘ DESKTOP / PRODUCTION) ═══
const clientOutDir = process.env.CLIENT_OUT_DIR || path.resolve(__dirname, '../../client/out');
if (fs.existsSync(clientOutDir)) {
  app.use(express.static(clientOutDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      return next();
    }
    const cleanPath = req.path.replace(/\/+$/, '');
    const directFile = path.join(clientOutDir, req.path);
    if (fs.existsSync(directFile) && fs.existsSync(directFile) && fs.statSync(directFile).isFile()) {
      return res.sendFile(directFile);
    }
    const indexInFolder = path.join(clientOutDir, cleanPath, 'index.html');
    if (fs.existsSync(indexInFolder)) {
      return res.sendFile(indexInFolder);
    }
    return res.sendFile(path.join(clientOutDir, 'index.html'));
  });
}

app.use((error, _req, res, _next) => {
  console.error('[Unhandled API Error]', error.message);
  return res.status(500).json({ success: false, message: 'Lỗi máy chủ.' });
});

const PORT = process.env.PORT || 5000;
const KNOWN_DEFAULT_SESSION_SECRETS = new Set(['toolfb_super_secure_jwt_secret_key_2025']);
const server = app.listen(PORT, () => {
  console.log(`Server listening on ${PORT}`);
  if (process.env.NODE_ENV === 'production' && KNOWN_DEFAULT_SESSION_SECRETS.has(process.env.SESSION_SECRET)) {
    console.warn('[Security] CẢNH BÁO: SESSION_SECRET đang là giá trị mặc định công khai. Khi đưa lên Internet hãy đặt chuỗi ngẫu nhiên riêng (openssl rand -hex 32).');
  }
  // Khởi tạo bảng tài khoản và tạo sẵn tài khoản Admin mặc định
  ensureAppUserSchema().catch((error) => console.error('[AppUsers Init Error]', error.message));
  // Hộp thư Messenger + Instagram: tạo bảng và tự động đồng bộ (mặc định 5 giây, đặt 0 để tắt)
  Promise.all([
    messengerService.ensureMessengerSchema(),
    instagramService.ensureInstagramSchema(),
    autoReplyService.ensureAutoReplySchema()
  ])
    .then(() => messengerService.startMessengerAutoSync(process.env.MESSENGER_SYNC_INTERVAL_SECONDS ?? 5))
    .catch((error) => console.error('[Messenger Init Error]', error.message));
  // Khởi động tiến trình tự động giám sát sức khỏe Token định kỳ (Module 2)
  tokenHealthCheckService.startScheduler(6);
  // Tự kiểm tra / đổi sang token dài hạn / lấy lại token Fanpage mỗi 30 phút
  tokenService.ensureTokenSchema()
    .then(() => tokenService.startTokenAutoRenew())
    .catch((error) => console.error('[Token Auto Renew Init Error]', error.message));

  // Khởi động bộ đếm giờ độc lập cho bài đăng & comment seeding (hoạt động kể cả không có Redis)
  standaloneScheduler.startStandaloneScheduler(10000);

  // Khởi tạo schema TikTok (bảng TikTokAccounts + cột Posts.platform, Posts.tiktok_account_id)
  tiktokService.ensureTikTokSchema().catch((error) => console.error('[TikTok Schema Init Error]', error.message));

  // Dọn dẹp file video tạm TikTok: chạy ngay lúc khởi động và lặp lại mỗi 2 giờ
  // Giải phóng ổ cứng khỏi file tạm bị nhồi dầy trong trường hợp Puppeteer bị crash giữa chừng
  cleanupTempUploads().catch(() => {});
  setInterval(() => cleanupTempUploads().catch(() => {}), 2 * 60 * 60 * 1000); // Mỗi 2 giờ
  // AI Bình luận: quét bình luận mới mỗi 2 phút (webhook feed vẫn là đường chính khi đã đăng ký)
  if (process.env.POLL_COMMENTS !== 'off') commentAiService.startPolling();

  // Tùy chọn gộp Worker chạy chung một tiến trình (Dành cho Render / Cloud Free không tốn thêm $7/tháng)
  if (process.env.RUN_WORKER_IN_PROCESS === 'true') {
    console.log('⚡ [In-Process Worker] Tự động kích hoạt Post Worker & Auth Log Worker chạy chung trong Backend...');
    try {
      require('../queues/post.worker');
      require('../queues/authlog.worker');
    } catch (workerErr) {
      console.warn('[In-Process Worker Error]', workerErr.message);
    }
  }
});
server.on('error', (error) => {
  console.error('[HTTP Server Error]', error.message);
  process.exitCode = 1;
});

module.exports = app;
