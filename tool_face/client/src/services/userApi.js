import axios from 'axios';
import { API_BASE } from './apiBase';

const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true
});

export const userApi = {
  // Phân quyền & quản lý tài khoản cấp dưới
  roles: async () => {
    const response = await api.get('/roles');
    return response.data;
  },
  list: async () => {
    const response = await api.get('/users');
    return response.data;
  },
  create: async (payload) => {
    const response = await api.post('/users', payload);
    return response.data;
  },
  update: async (id, payload) => {
    const response = await api.patch(`/users/${id}`, payload);
    return response.data;
  },
  resetPassword: async (id, payload) => {
    const response = await api.post(`/users/${id}/reset-password`, payload);
    return response.data;
  },
  remove: async (id) => {
    const response = await api.delete(`/users/${id}`);
    return response.data;
  },

  // Hồ sơ cá nhân
  updateProfile: async (payload) => {
    const response = await api.patch('/profile', payload);
    return response.data;
  },
  changePassword: async (payload) => {
    const response = await api.post('/profile/password', payload);
    return response.data;
  },
  // Xuất toàn bộ dữ liệu của tài khoản (JSON, không gồm token / cookie)
  exportMyData: async () => {
    const response = await api.get('/profile/export');
    return response.data;
  },
  // Xóa vĩnh viễn tài khoản của chính mình (cần nhập lại mật khẩu)
  deleteMyAccount: async (password) => {
    const response = await api.delete('/profile', { data: { password } });
    return response.data;
  }
};

export default userApi;
