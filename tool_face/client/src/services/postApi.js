import axios from 'axios';
import { API_BASE } from './apiBase';

const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
  timeout: 30000 // 30s timeout
});

let cachedStats = null;
let lastStatsFetchTime = 0;
const STATS_TTL_MS = 20 * 1000; // 20 seconds cache

export const postApi = {
  invalidateStatsCache: () => {
    cachedStats = null;
    lastStatsFetchTime = 0;
  },

  getStats: async (forceRefresh = false) => {
    const now = Date.now();
    if (!forceRefresh && cachedStats && (now - lastStatsFetchTime < STATS_TTL_MS)) {
      return cachedStats;
    }
    const response = await api.get('/posts/stats');
    cachedStats = response.data;
    lastStatsFetchTime = Date.now();
    return response.data;
  },

  // Báo cáo kênh: lượt xem tách nguồn, người xem, tương tác, người theo dõi (so với kỳ trước); refresh = bỏ qua bộ nhớ tạm 30 phút
  getOverview: async (days = 14, pageId = 'all', refresh = false) => {
    const params = { days, pageId };
    if (refresh) params.refresh = 1;
    const response = await api.get('/reports/overview', { params, timeout: 120000 });
    return response.data;
  },

  getInsights: async (days = 14, pageId = '') => {
    const params = { days };
    if (pageId) params.pageId = pageId;
    const response = await api.get('/reports/insights', { params });
    return response.data;
  },

  getChannels: async () => {
    const response = await api.get('/channels');
    return response.data;
  },

  createPost: async (post) => {
    postApi.invalidateStatsCache();
    const response = await api.post('/posts', post);
    return response.data;
  },

  uploadMedia: async (formData) => {
    // Video tới 100 MB: cho phép tải lâu hơn giới hạn 30 giây mặc định
    const response = await api.post('/media', formData, { timeout: 10 * 60 * 1000 });
    return response.data;
  },

  // 1. Lấy danh sách bài đăng có bộ lọc & phân trang
  getPostsList: async ({ page = 1, limit = 10, status = 'all', pageId = 'all', platform = 'all' } = {}) => {
    const params = { page, limit, status, pageId };
    if (platform && platform !== 'all') params.platform = platform;
    const response = await api.get('/posts', {
      params
    });
    return response.data;
  },

  // 2. Upload file Excel bài đăng
  bulkUpload: async (formData) => {
    postApi.invalidateStatsCache();
    const response = await api.post('/posts/bulk-upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return response.data;
  },

  // 2b. Xem trước dữ liệu file Excel
  bulkPreview: async (formData) => {
    const response = await api.post('/posts/bulk-preview', formData, {
      headers: { 'Content-Type': 'multipart/form-data' }
    });
    return response.data;
  },

  templateUrl: `${API_BASE}/posts/template`,

  // 3. Kích hoạt đăng ngay cho 1 bài viết cụ thể
  triggerPostNow: async (postId) => {
    postApi.invalidateStatsCache();
    const response = await api.post(`/posts/${postId}/publish-now`);
    return response.data;
  },

  // 4. Xóa bài đăng khỏi hệ thống
  deletePost: async (postId) => {
    postApi.invalidateStatsCache();
    const response = await api.delete(`/posts/${postId}`);
    return response.data;
  },

  // Duyệt / từ chối bài "Chờ duyệt" (chỉ Quản lý / Quản trị viên)
  reviewPost: async (postId, action, reason = '') => {
    postApi.invalidateStatsCache();
    const response = await api.post(`/posts/${postId}/review`, { action, reason });
    return response.data;
  },

  // 5. Hủy lịch bài đăng đang chờ
  cancelPost: async (postId) => {
    postApi.invalidateStatsCache();
    const response = await api.put(`/posts/${postId}/cancel`);
    return response.data;
  },

  // 6. Lấy chi tiết bài đăng (kèm comments)
  getPostDetail: async (postId) => {
    const response = await api.get(`/posts/${postId}`);
    return response.data;
  },

  // 7. Lấy thống kê tương tác thực tế từ Facebook Graph API
  getPostAnalytics: async (postId) => {
    const response = await api.get(`/posts/${postId}/analytics`);
    return response.data;
  },

  // 8. Đăng comment seeding ngay lập tức cho bài đã đăng
  postInstantComment: async (postId, content) => {
    const response = await api.post(`/posts/${postId}/comments/instant`, { content });
    return response.data;
  }
};

export default postApi;