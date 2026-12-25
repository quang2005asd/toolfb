const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

process.env.USE_SQLITE = 'true';
process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'fb-managed-pages-'));
process.env.SESSION_SECRET = 'fb-managed-pages-test-secret-with-at-least-32-characters';
process.env.FB_GRAPH_VERSION = 'v26.0';
const axios = require('axios');
const { fetchManagedPages } = require('../src/utils/FacebookPageConnections');

const BASE = 'https://graph.facebook.com/v26.0';

// Giả lập Graph API theo đường dẫn; trả lỗi như Facebook khi đường dẫn không có trong bảng
function mockGraph(routes) {
  const calls = [];
  const original = axios.get;
  axios.get = async (url, config = {}) => {
    calls.push({ url, params: config.params || {} });
    const route = routes[url];
    if (!route) {
      const error = new Error('Request failed with status code 403');
      error.response = { data: { error: { message: '(#200) Requires business_management permission' } } };
      throw error;
    }
    return { data: typeof route === 'function' ? route(config.params || {}) : route };
  };
  return { calls, restore: () => { axios.get = original; } };
}

test('token không có quyền business_management: chỉ dùng me/accounts như trước', async () => {
  const graph = mockGraph({
    [`${BASE}/me/accounts`]: { data: [{ id: '1', name: 'Page A', access_token: 'tok-a', tasks: ['MANAGE'] }, { id: '2', name: 'Page B', access_token: 'tok-b' }] }
  });
  try {
    const pages = await fetchManagedPages('user-token', 'id,name,access_token,tasks');
    assert.deepEqual(pages.map((page) => page.id), ['1', '2']);
  } finally {
    graph.restore();
  }
});

test('Page thuộc doanh nghiệp (owned_pages / client_pages) được thêm, không trùng Page đã có', async () => {
  const graph = mockGraph({
    [`${BASE}/me/accounts`]: { data: [{ id: '1', name: 'Page cá nhân', access_token: 'tok-1', tasks: ['MANAGE'] }] },
    [`${BASE}/me/businesses`]: { data: [{ id: 'biz-1', name: 'GB Solar' }] },
    [`${BASE}/biz-1/owned_pages`]: { data: [{ id: '1', name: 'Page cá nhân', access_token: 'tok-1-biz' }, { id: '9', name: 'GB Solar', access_token: 'tok-9' }] },
    [`${BASE}/biz-1/client_pages`]: { data: [{ id: '10', name: 'Page đối tác', access_token: 'tok-10' }] }
  });
  try {
    const pages = await fetchManagedPages('user-token', 'id,name,category,link,access_token,tasks');
    assert.deepEqual(pages.map((page) => page.id), ['1', '9', '10']);
    // Page đã có từ me/accounts giữ nguyên token và tasks của me/accounts
    assert.equal(pages[0].access_token, 'tok-1');
    assert.deepEqual(pages[0].tasks, ['MANAGE']);
    assert.equal(pages.find((page) => page.id === '9').access_token, 'tok-9');
    // owned_pages không có trường "tasks" (Facebook báo lỗi nếu xin), nên không được xin trường này
    const ownedCall = graph.calls.find((call) => call.url.endsWith('/owned_pages'));
    assert.equal(ownedCall.params.fields, 'id,name,category,link,access_token');
  } finally {
    graph.restore();
  }
});

test('một doanh nghiệp lỗi không làm mất Page của doanh nghiệp khác; danh sách nhiều trang được đọc hết', async () => {
  const graph = mockGraph({
    [`${BASE}/me/accounts`]: { data: [{ id: '1', access_token: 'tok-1' }], paging: { next: `${BASE}/me/accounts?after=x` } },
    [`${BASE}/me/accounts?after=x`]: { data: [{ id: '2', access_token: 'tok-2' }] },
    [`${BASE}/me/businesses`]: { data: [{ id: 'biz-loi' }, { id: 'biz-2' }] },
    [`${BASE}/biz-2/owned_pages`]: { data: [{ id: '20', access_token: 'tok-20' }] }
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const pages = await fetchManagedPages('user-token', 'id,access_token');
    assert.deepEqual(pages.map((page) => page.id), ['1', '2', '20']);
  } finally {
    console.warn = warn;
    graph.restore();
  }
});
