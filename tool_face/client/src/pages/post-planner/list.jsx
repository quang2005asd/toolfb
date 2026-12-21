import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import MainLayout from '../../components/layout/MainLayout';
import postApi from '../../services/postApi';
import channelApi from '../../services/channelApi';
import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Eye,
  X,
  ExternalLink,
  ThumbsUp,
  MessageCircle,
  Share2,
  AlertCircle,
  CheckCircle2,
  Ban,
  Image as ImageIcon,
  Film,
  FileText,
  ShieldCheck,
  XCircle
} from 'lucide-react';
import { resolveMediaUrl } from '../../components/AiImageStudioModal';
import PlatformIcon from '../../components/PlatformIcon';
import useAuth from '../../hooks/useAuth';
import { PERMISSIONS } from '../../utils/permissions';

function parseDateSafe(val) {
  if (!val) return null;
  if (typeof val === 'number') {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const num = Number(val);
  if (!Number.isNaN(num) && num > 100000000000) {
    const d = new Date(num);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(val);
  if (!Number.isNaN(d.getTime())) return d;
  const d2 = new Date(String(val).replace(' ', 'T'));
  if (!Number.isNaN(d2.getTime())) return d2;
  return null;
}

function formatDateTime(val, fallback = 'Đăng ngay') {
  const d = parseDateSafe(val);
  return d ? d.toLocaleString('vi-VN') : fallback;
}

function parsePostMedia(post) {
  const type = String(post?.media_type || 'text').toLowerCase();
  let links = [];
  const raw = post?.media_links || post?.media_link;
  if (raw) {
    if (Array.isArray(raw)) {
      links = raw;
    } else if (typeof raw === 'string') {
      try {
        const parsed = JSON.parse(raw);
        links = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        links = raw.includes(',') ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [raw.trim()];
      }
    }
  }

  const thumb = post?.media_thumb || '';
  const firstLink = links[0] || thumb || '';
  const isVideo = type === 'video' || type === 'reels' || Boolean(firstLink && (firstLink.includes('drive.google.com') || /\.(mp4|mov|avi|wmv|m4v|webm)/i.test(firstLink)));
  const isImage = type === 'image' || (!isVideo && links.length > 0);

  return {
    type,
    links,
    count: links.length,
    thumb,
    firstLink,
    isVideo,
    isImage,
    isText: !isVideo && !isImage && links.length === 0
  };
}

function PostDetailModal({ postId, onClose, onRefresh, channelName }) {
  const [post, setPost] = useState(null);
  const [loading, setLoading] = useState(true);
  const [analytics, setAnalytics] = useState(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');
  const [instantComment, setInstantComment] = useState('');
  const [sendingInstant, setSendingInstant] = useState(false);
  const [instantMessage, setInstantMessage] = useState({ text: '', type: '' });

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!postId) return;
    setLoading(true);
    postApi.getPostDetail(postId)
      .then((res) => {
        if (res.success && res.post) {
          setPost(res.post);
        }
      })
      .catch((err) => console.error('Lỗi lấy chi tiết:', err))
      .finally(() => setLoading(false));
  }, [postId]);

  const handleFetchAnalytics = async () => {
    setLoadingAnalytics(true);
    setAnalyticsError('');
    try {
      const res = await postApi.getPostAnalytics(postId);
      if (res.success && res.analytics) {
        setAnalytics(res.analytics);
      }
    } catch (err) {
      setAnalyticsError(err.response?.data?.message || 'Không thể lấy dữ liệu tương tác từ Facebook.');
    } finally {
      setLoadingAnalytics(false);
    }
  };

  const handleSendInstantComment = async () => {
    if (!instantComment.trim()) return;
    setSendingInstant(true);
    setInstantMessage({ text: '', type: '' });
    try {
      const res = await postApi.postInstantComment(postId, instantComment.trim());
      if (res.success) {
        setInstantMessage({ text: '✅ Đã gửi comment lên Facebook thành công!', type: 'success' });
        setInstantComment('');
        const updated = await postApi.getPostDetail(postId);
        if (updated.success && updated.post) setPost(updated.post);
        if (onRefresh) onRefresh();
      }
    } catch (err) {
      setInstantMessage({ text: err.response?.data?.message || err.message || 'Lỗi gửi comment.', type: 'error' });
    } finally {
      setSendingInstant(false);
    }
  };

  if (!postId) return null;

  const mediaInfo = parsePostMedia(post);
  const mediaLinks = mediaInfo.links;

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        backdropFilter: 'blur(20px) saturate(180%)',
        WebkitBackdropFilter: 'blur(20px) saturate(180%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '20px 16px'
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="panel"
        style={{
          width: '100%',
          maxWidth: 720,
          maxHeight: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: 24,
          boxShadow: '0 32px 80px -10px rgba(0, 0, 0, 0.6), inset 0 1px 2px rgba(255, 255, 255, 0.15)',
          border: '1px solid rgba(255, 255, 255, 0.12)',
          position: 'relative',
          background: 'var(--panel)'
        }}
      >
        {/* HEADER CỐ ĐỊNH: NÚT THOÁT KHÔNG BAO GIỜ BỊ CUỘN HOẶC CHE KHUẤT */}
        <div
          className="panel-heading"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 24px',
            borderBottom: '1px solid rgba(255, 255, 255, 0.1)',
            background: 'var(--panel)',
            flexShrink: 0,
            zIndex: 30
          }}
        >
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 800 }}>Chi tiết bài đăng #{postId}</h2>
            <span className="muted" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
              Kênh: <PlatformIcon platform={post?.platform === 'tiktok' ? 'tiktok' : 'facebook'} size={15} /> <strong style={{ color: post?.platform === 'tiktok' ? '#FE2C55' : '#00f2fe' }}>{channelName}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            title="Đóng (Esc)"
            style={{
              width: 36,
              height: 36,
              minHeight: 36,
              padding: 0,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'rgba(255, 255, 255, 0.08)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              color: '#ffffff',
              cursor: 'pointer',
              transition: 'all 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
              boxShadow: '0 2px 8px rgba(0, 0, 0, 0.25)',
              flexShrink: 0
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'rgba(239, 68, 68, 0.25)';
              e.currentTarget.style.borderColor = '#ef4444';
              e.currentTarget.style.color = '#ef4444';
              e.currentTarget.style.transform = 'scale(1.08)';
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'rgba(255, 255, 255, 0.08)';
              e.currentTarget.style.borderColor = 'rgba(255, 255, 255, 0.2)';
              e.currentTarget.style.color = '#ffffff';
              e.currentTarget.style.transform = 'scale(1)';
            }}
          >
            <X size={18} strokeWidth={2.5} />
          </button>
        </div>

        {/* NỘI DUNG CUỘN */}
        <div className="panel-body" style={{ overflowY: 'auto', flex: 1, padding: 22 }}>
          {loading ? (
            <p className="muted" style={{ textAlign: 'center', padding: 30 }}>Đang tải chi tiết bài viết…</p>
          ) : !post ? (
            <p className="muted" style={{ textAlign: 'center', padding: 30 }}>Không tìm thấy bài viết.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Thông tin Meta */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, background: 'var(--panel)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)', padding: 14, borderRadius: 14, border: '1px solid var(--line)', borderTop: '1px solid rgba(255, 255, 255, 0.8)', boxShadow: '0 2px 8px rgba(70, 55, 40, 0.02)' }}>
                <div>
                  <span className="muted" style={{ fontSize: 11 }}>Trạng thái:</span>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>{post.status}</div>
                </div>
                <div>
                  <span className="muted" style={{ fontSize: 11 }}>Định dạng:</span>
                  <div style={{ fontWeight: 700, marginTop: 2, textTransform: 'uppercase', color: mediaInfo.isVideo ? '#38bdf8' : mediaInfo.isImage ? '#10b981' : 'var(--ink)' }}>
                    {post.media_type || (mediaInfo.isVideo ? 'VIDEO' : mediaInfo.isImage ? 'IMAGE' : 'TEXT')}
                  </div>
                </div>
                <div>
                  <span className="muted" style={{ fontSize: 11 }}>Lịch đăng:</span>
                  <div style={{ fontWeight: 600, marginTop: 2, fontSize: 12.5 }}>
                    {formatDateTime(post.scheduled_at, 'Đăng ngay')}
                  </div>
                </div>
                <div>
                  <span className="muted" style={{ fontSize: 11 }}>Tạo lúc:</span>
                  <div style={{ fontWeight: 600, marginTop: 2, fontSize: 12.5 }}>
                    {formatDateTime(post.created_at, '—')}
                  </div>
                </div>
              </div>

              {/* Nội dung bài đăng */}
              <div>
                <label className="field-label">Nội dung bài viết:</label>
                <div style={{ background: 'rgba(0,0,0,0.3)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 8, padding: 12, fontSize: 13.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' }} translate="no">
                  {post.content}
                </div>
              </div>

              {/* Tệp đính kèm (Album / Video) */}
              {mediaLinks.length > 0 && (
                <div>
                  <label className="field-label">Tệp đính kèm ({mediaLinks.length} tệp):</label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12, marginBottom: 8 }}>
                    {mediaLinks.map((link, idx) => {
                      const cleanLink = link.replace(/^local:\/\//, '');
                      const resolved = resolveMediaUrl(link);
                      const isVid = post?.media_type === 'video' || post?.media_type === 'reels' || link.includes('drive.google.com') || /\.(mp4|mov|avi|webm)/i.test(link);
                      return (
                        <div
                          key={idx}
                          style={{
                            borderRadius: 12,
                            overflow: 'hidden',
                            border: '1px solid rgba(255, 255, 255, 0.12)',
                            background: 'rgba(0, 0, 0, 0.25)',
                            display: 'flex',
                            flexDirection: 'column'
                          }}
                        >
                          <div style={{ width: '100%', height: 130, position: 'relative', background: '#090d16', display: 'grid', placeItems: 'center', overflow: 'hidden' }}>
                            {isVid ? (
                              link.includes('drive.google.com') ? (
                                <a
                                  href={link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, color: '#38bdf8', padding: 12, textAlign: 'center', textDecoration: 'none' }}
                                >
                                  <Film size={32} />
                                  <span style={{ fontSize: 11.5, fontWeight: 700 }}>Google Drive Video</span>
                                  <span style={{ fontSize: 10, color: 'var(--muted)' }}>Bấm để mở video</span>
                                </a>
                              ) : (
                                <video src={resolved} style={{ width: '100%', height: '100%', objectFit: 'cover' }} controls />
                              )
                            ) : (
                              <a href={resolved} target="_blank" rel="noopener noreferrer" style={{ width: '100%', height: '100%', display: 'block' }}>
                                <img
                                  src={resolved}
                                  alt={`media-${idx}`}
                                  style={{ width: '100%', height: '100%', objectFit: 'cover', transition: 'transform 0.3s' }}
                                  onMouseEnter={(e) => { e.currentTarget.style.transform = 'scale(1.05)'; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
                                  onError={(e) => {
                                    e.currentTarget.style.display = 'none';
                                  }}
                                />
                              </a>
                            )}
                          </div>
                          <div style={{ padding: '8px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, background: 'rgba(255,255,255,0.03)' }}>
                            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={cleanLink}>
                              #{idx + 1}: {cleanLink.split('/').pop() || cleanLink}
                            </span>
                            <a
                              href={resolved}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="button button-quiet"
                              style={{ minHeight: 22, padding: '0 6px', fontSize: 11, color: '#38bdf8' }}
                              title="Mở liên kết gốc"
                            >
                              <ExternalLink size={12} />
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Liên kết TikTok (Nếu là TikTok & đã đăng) */}
              {post.status === 'published' && post.platform === 'tiktok' && (
                <div style={{ background: 'rgba(254, 44, 85, 0.08)', border: '1px solid rgba(254, 44, 85, 0.25)', borderRadius: 12, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2 size={16} color="#FE2C55" /> Đã xuất bản lên TikTok
                    </span>
                    <a
                      href="/api/media/tiktok_debug_5_final_result.png"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="button button-quiet"
                      style={{ minHeight: 26, fontSize: 11.5, padding: '0 8px', color: '#FE2C55' }}
                      title="Xem ảnh chụp xác nhận kết quả"
                    >
                      Ảnh kết quả <ExternalLink size={13} style={{ marginLeft: 4 }} />
                    </a>
                  </div>
                </div>
              )}

              {/* Liên kết Facebook & Analytics (Nếu đã đăng) */}
              {post.status === 'published' && post.platform !== 'tiktok' && post.facebook_post_id && (
                <div style={{ background: 'linear-gradient(135deg, rgba(24, 119, 242, 0.12), rgba(0, 242, 254, 0.08))', border: '1px solid rgba(24, 119, 242, 0.3)', borderRadius: 12, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <CheckCircle2 size={16} color="#10b981" /> Đã xuất bản lên Facebook (ID: {post.facebook_post_id})
                    </span>
                    <a
                      href={`https://facebook.com/${post.facebook_post_id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="button button-quiet"
                      style={{ minHeight: 26, fontSize: 11.5, padding: '0 8px', color: '#00f2fe' }}
                    >
                      Mở trên FB <ExternalLink size={13} style={{ marginLeft: 4 }} />
                    </a>
                  </div>

                  {/* THỐNG KÊ TƯƠNG TÁC THỜI GIAN THỰC (ANALYTICS) */}
                  <div style={{ marginTop: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <span className="muted" style={{ fontSize: 12 }}>Hiệu quả tương tác thực tế:</span>
                      <button
                        type="button"
                        className="button button-secondary"
                        style={{ minHeight: 24, fontSize: 11, padding: '0 8px' }}
                        onClick={handleFetchAnalytics}
                        disabled={loadingAnalytics}
                      >
                        <RefreshCw size={12} style={{ marginRight: 4 }} />
                        {loadingAnalytics ? 'Đang đọc số liệu…' : 'Cập nhật tương tác FB'}
                      </button>
                    </div>

                    {analytics ? (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10, textAlign: 'center' }}>
                        <div style={{ background: 'var(--panel)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', padding: '12px 8px', borderRadius: 12, border: '1px solid var(--line)', borderTop: '1px solid rgba(255, 255, 255, 0.8)', boxShadow: '0 2px 6px rgba(70, 55, 40, 0.02)' }}>
                          <span style={{ fontSize: 18, color: '#38bdf8', fontWeight: 800 }}>❤️ {analytics.likes}</span>
                          <span className="muted" style={{ display: 'block', fontSize: 11, marginTop: 2 }}>Lượt thích</span>
                        </div>
                        <div style={{ background: 'var(--panel)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', padding: '12px 8px', borderRadius: 12, border: '1px solid var(--line)', borderTop: '1px solid rgba(255, 255, 255, 0.8)', boxShadow: '0 2px 6px rgba(70, 55, 40, 0.02)' }}>
                          <span style={{ fontSize: 18, color: '#10b981', fontWeight: 800 }}>💬 {analytics.comments}</span>
                          <span className="muted" style={{ display: 'block', fontSize: 11, marginTop: 2 }}>Bình luận</span>
                        </div>
                        <div style={{ background: 'var(--panel)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', padding: '12px 8px', borderRadius: 12, border: '1px solid var(--line)', borderTop: '1px solid rgba(255, 255, 255, 0.8)', boxShadow: '0 2px 6px rgba(70, 55, 40, 0.02)' }}>
                          <span style={{ fontSize: 18, color: '#f59e0b', fontWeight: 800 }}>↗️ {analytics.shares}</span>
                          <span className="muted" style={{ display: 'block', fontSize: 11, marginTop: 2 }}>Lượt chia sẻ</span>
                        </div>
                      </div>
                    ) : analyticsError ? (
                      <div style={{ fontSize: 11.5, color: '#fca5a5' }}>{analyticsError}</div>
                    ) : (
                      <span className="muted" style={{ fontSize: 11.5 }}>
                        Bấm "Cập nhật tương tác FB" để lấy lượt thích, bình luận, chia sẻ từ Graph API.
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Seeding Comments */}
              {Array.isArray(post.comments) && post.comments.length > 0 && (
                <div>
                  <label className="field-label">Bình luận bổ sung của Page ({post.comments.length}):</label>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {post.comments.map((cm, idx) => (
                      <div key={idx} style={{ padding: '8px 12px', background: 'rgba(255, 255, 255, 0.02)', border: '1px solid rgba(255, 255, 255, 0.06)', borderRadius: 8, fontSize: 12.5, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>#{idx + 1}: <span translate="no">{cm.content}</span></span>
                        <span className="muted" style={{ fontSize: 11 }}>Sau {cm.delay_minutes} phút ({cm.status})</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Đăng Seeding Ngay Cho Bài Đã Xuất Bản (Chỉ áp dụng với Facebook) */}
              {post.status === 'published' && post.platform !== 'tiktok' && post.facebook_post_id && (
                <div style={{ background: 'rgba(0, 242, 254, 0.04)', border: '1px solid rgba(0, 242, 254, 0.25)', borderRadius: 10, padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: '#00f2fe', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <MessageCircle size={15} /> Đăng bình luận của Page ngay lên Facebook
                    </span>
                    <span className="muted" style={{ fontSize: 11 }}>Bình luận trực tiếp bằng quyền Page</span>
                  </div>

                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                    <span className="muted" style={{ fontSize: 11, alignSelf: 'center' }}>Mẫu nhanh:</span>
                    <button
                      type="button"
                      className="button button-quiet"
                      style={{ minHeight: 22, padding: '0 8px', fontSize: 11, borderRadius: 12, background: 'rgba(0, 242, 254, 0.08)', color: '#38bdf8' }}
                      onClick={() => setInstantComment('Anh/chị cần tư vấn hoặc báo giá nhanh vui lòng inbox Page hoặc liên hệ Hotline/Zalo nhé ạ! 📞✨')}
                    >
                      Hotline/Zalo
                    </button>
                    <button
                      type="button"
                      className="button button-quiet"
                      style={{ minHeight: 22, padding: '0 8px', fontSize: 11, borderRadius: 12, background: 'rgba(245, 158, 11, 0.08)', color: '#fbbf24' }}
                      onClick={() => setInstantComment('Mọi người để lại bình luận để Ad gửi thông tin chi tiết qua inbox ngay nhé! 🎁💬')}
                    >
                      Kêu gọi Inbox
                    </button>
                  </div>

                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="field"
                      placeholder="Nhập nội dung bình luận muốn đăng ngay lên Facebook..."
                      value={instantComment}
                      onChange={(e) => setInstantComment(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') handleSendInstantComment(); }}
                    />
                    <button
                      className="button button-primary"
                      type="button"
                      style={{ minHeight: 36, whiteSpace: 'nowrap' }}
                      disabled={sendingInstant || !instantComment.trim()}
                      onClick={handleSendInstantComment}
                    >
                      {sendingInstant ? 'Đang gửi…' : 'Gửi lên FB'}
                    </button>
                  </div>

                  {instantMessage.text && (
                    <div style={{ marginTop: 8, fontSize: 12, color: instantMessage.type === 'success' ? '#10b981' : '#f87171' }}>
                      {instantMessage.text}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const STATUS_FILTERS = ['all', 'pending', 'publishing', 'published', 'failed', 'cancelled', 'pending_review', 'rejected'];

export default function PostListPage() {
  const { can } = useAuth();
  const router = useRouter();
  // Quản lý / Admin thấy cả bài của cấp dưới nên cần cột người tạo
  const showAuthor = can(PERMISSIONS.POSTS_TEAM);
  // (L37) Quản lý / Quản trị viên duyệt bài "Chờ duyệt"
  const canReview = can(PERMISSIONS.POSTS_TEAM);
  const [reviewingId, setReviewingId] = useState(null);
  const columnCount = showAuthor ? 8 : 7;
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [platformFilter, setPlatformFilter] = useState('all');
  const [pageIdFilter, setPageIdFilter] = useState('all');
  const [channels, setChannels] = useState([]);
  const [tiktokAccounts, setTiktokAccounts] = useState([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [selectedPostId, setSelectedPostId] = useState(null);
  const [publishingId, setPublishingId] = useState(null);
  const [toastNotice, setToastNotice] = useState('');
  const pageSize = 10;

  // Mở thẳng một bộ lọc từ đường dẫn, vd. /post-planner/list?status=pending_review (từ chuông Thông báo)
  useEffect(() => {
    if (!router.isReady) return;
    const requested = typeof router.query.status === 'string' ? router.query.status : '';
    if (STATUS_FILTERS.includes(requested)) {
      setPage(1);
      setStatusFilter(requested);
    }
  }, [router.isReady, router.query.status]);

  const fetchPosts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await postApi.getPostsList({
        page,
        limit: pageSize,
        status: statusFilter,
        pageId: pageIdFilter,
        platform: platformFilter
      });
      setPosts(data.posts || data.data || []);
      setTotal(data.total || 0);
    } catch (err) {
      console.error("Lỗi tải danh sách bài viết:", err);
      setError(err.response?.data?.message || 'Không thể kết nối tới Server API.');
    } finally {
      setLoading(false);
    }
  }, [page, pageIdFilter, pageSize, statusFilter, platformFilter]);

  useEffect(() => {
    fetchPosts();
  }, [fetchPosts]);

  useEffect(() => {
    channelApi.list().then((result) => setChannels(result.channels || [])).catch(() => setChannels([]));
    channelApi.tiktokAccounts().then((result) => setTiktokAccounts(result.accounts || [])).catch(() => setTiktokAccounts([]));
  }, []);

  // Hàm xử lý kích hoạt đăng ngay / Thử lại
  const handlePublishNow = async (id) => {
    const postItem = posts.find((p) => p.id === id);
    const isTikTok = postItem?.platform === 'tiktok' || postItem?.page_id?.startsWith('tt_');
    const platformLabel = isTikTok ? 'kênh TikTok' : 'Fanpage Facebook';
    if (!confirm(`Bạn có chắc chắn muốn xuất bản bài viết này lên ${platformLabel} ngay lập tức?`)) return;
    setPublishingId(id);
    setToastNotice('');
    try {
      await postApi.triggerPostNow(id);
      setToastNotice(`🚀 Đã gửi yêu cầu đăng ngay bài viết #${id}! Đang xử lý xuất bản lên ${isTikTok ? 'TikTok' : 'Facebook'}...`);
      // Đợi 2.5 giây để scheduler kích hoạt và cập nhật danh sách
      setTimeout(async () => {
        await fetchPosts();
        setPublishingId(null);
        setToastNotice(`✅ Đã kích hoạt lệnh đăng bài #${id} lên ${isTikTok ? 'TikTok' : 'Facebook'}!`);
        setTimeout(() => setToastNotice(''), 6000);
      }, 2500);
    } catch (err) {
      alert("Lỗi khi đăng bài: " + (err.response?.data?.message || err.message));
      setPublishingId(null);
    }
  };

  // Hàm xử lý hủy lịch bài đăng
  const handleCancelPost = async (id) => {
    if (!confirm('Bạn có chắc chắn muốn hủy lịch bài đăng này?')) return;
    try {
      await postApi.cancelPost(id);
      alert('Đã hủy lịch đăng bài thành công.');
      fetchPosts();
    } catch (err) {
      alert('Lỗi khi hủy lịch: ' + (err.response?.data?.message || err.message));
    }
  };

  const handleReview = async (id, action) => {
    let reason = '';
    if (action === 'reject') {
      reason = window.prompt('Lý do từ chối (người tạo bài sẽ thấy lý do này):', '') ?? null;
      if (reason === null) return;
    } else if (!confirm('Duyệt bài này? Bài sẽ được đăng đúng giờ đã hẹn (hoặc ngay nếu giờ hẹn đã qua).')) {
      return;
    }
    setReviewingId(id);
    try {
      const res = await postApi.reviewPost(id, action, reason);
      setToastNotice(res.message || (action === 'approve' ? 'Đã duyệt bài.' : 'Đã từ chối bài.'));
      setTimeout(() => setToastNotice(''), 6000);
      await fetchPosts();
    } catch (err) {
      alert('Không xử lý được: ' + (err.response?.data?.message || err.message));
    } finally {
      setReviewingId(null);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('Bạn có chắc chắn muốn xóa bài đăng này khỏi hệ thống?')) return;
    try {
      await postApi.deletePost(id);
      if (posts.length === 1 && page > 1) setPage((current) => current - 1);
      else await fetchPosts();
    } catch (err) {
      alert('Lỗi khi xóa bài: ' + (err.response?.data?.message || err.message));
    }
  };

  // Trả về badge màu cho từng trạng thái
  const renderStatusBadge = (post) => {
    const status = post.status;
    const parsedSched = parseDateSafe(post.scheduled_at);
    const isFuture = parsedSched && parsedSched.getTime() > Date.now();
    if (status === 'scheduled' || (post.facebook_post_id && isFuture)) {
      return (
        <span
          className="status-pill"
          style={{ background: 'rgba(0, 242, 254, 0.15)', color: '#00f2fe', border: '1px solid rgba(0, 242, 254, 0.4)' }}
          title="Đã lên lịch hẹn giờ trực tiếp trên Facebook"
        >
          Đã lên lịch
        </span>
      );
    }
    switch (status) {
      case 'published':
        return <span className="status-pill published">Đã đăng</span>;
      case 'publishing':
        return <span className="status-pill publishing">Đang đăng</span>;
      case 'failed':
        return <span className="status-pill failed">Thất bại</span>;
      case 'cancelled':
        return <span className="status-pill" style={{ background: 'rgba(234, 179, 8, 0.15)', color: '#eab308', border: '1px solid rgba(234, 179, 8, 0.3)' }}>Đã hủy</span>;
      case 'pending_review':
        return <span className="status-pill" style={{ background: 'rgba(168, 85, 247, 0.15)', color: '#a855f7', border: '1px solid rgba(168, 85, 247, 0.35)' }} title="Bài AI cần Quản lý hoặc Quản trị viên duyệt trước khi đăng">Chờ duyệt</span>;
      case 'rejected':
        return <span className="status-pill failed" title="Người duyệt đã từ chối bài này">Bị từ chối</span>;
      default:
        return <span className="status-pill pending">Chờ đăng</span>;
    }
  };

  return (
    <MainLayout
      title="Bài đăng"
      actions={
        <div style={{ display: 'flex', gap: 10 }}>
          <button className="button button-secondary" onClick={fetchPosts} type="button">
            <RefreshCw size={15} /> Làm mới
          </button>
          <Link href="/post-planner/compose" className="button button-primary">
            <Plus size={15} /> Tạo bài
          </Link>
        </div>
      }
    >
      {selectedPostId && (() => {
        const selPost = posts.find((p) => p.id === selectedPostId);
        const isTikTok = selPost?.platform === 'tiktok';
        let chName = 'Fanpage';
        if (isTikTok) {
          const acc = tiktokAccounts.find((a) => String(a.id) === String(selPost?.tiktok_account_id || selPost?.page_id));
          chName = acc ? `${acc.nickname || acc.username} (@${acc.username})` : (selPost?.tiktok_account_id ? `TikTok #${selPost.tiktok_account_id}` : 'TikTok');
        } else {
          chName = channels.find((c) => c.id === String(selPost?.page_id))?.name || 'Fanpage';
        }
        return (
          <PostDetailModal
            postId={selectedPostId}
            onClose={() => setSelectedPostId(null)}
            onRefresh={fetchPosts}
            channelName={chName}
          />
        );
      })()}

      <section className="panel">
        <div className="filter-bar">
          <div><strong>Danh sách bài đăng</strong><span className="muted"> · {total} mục</span></div>
          <div className="table-tools">
            <select className="field" style={{ width: 160 }} aria-label="Lọc nền tảng" value={platformFilter} onChange={(e) => { setPage(1); setPlatformFilter(e.target.value); }}>
              <option value="all">Tất cả nền tảng</option>
              <option value="facebook">📘 Facebook</option>
              <option value="tiktok">🎵 TikTok</option>
            </select>
            <select className="field" style={{ width: 170 }} aria-label="Lọc trạng thái" value={statusFilter} onChange={(e) => { setPage(1); setStatusFilter(e.target.value); }}>
              <option value="all">Tất cả trạng thái</option>
              <option value="pending">Chờ đăng</option>
              <option value="publishing">Đang đăng</option>
              <option value="published">Đã đăng</option>
              <option value="failed">Thất bại</option>
              <option value="cancelled">Đã hủy</option>
              <option value="pending_review">Chờ duyệt</option>
              <option value="rejected">Bị từ chối</option>
            </select>
            <select className="field" style={{ width: 170 }} aria-label="Lọc kênh" value={pageIdFilter} onChange={(e) => { setPage(1); setPageIdFilter(e.target.value); }}>
              <option value="all">Tất cả kênh</option>
              {channels.map((channel) => <option value={channel.id} key={channel.id}>FB: {channel.name}</option>)}
              {tiktokAccounts.map((acc) => <option value={String(acc.id)} key={`tt-${acc.id}`}>TT: {acc.nickname || acc.username}</option>)}
            </select>
          </div>
        </div>
        {toastNotice && (
          <div className="notice" style={{ margin: 14, background: 'rgba(16, 185, 129, 0.15)', borderColor: 'rgba(16, 185, 129, 0.4)', color: '#34d399' }}>
            {toastNotice}
          </div>
        )}
        {error && <div className="notice" style={{ margin: 14 }}>{error}</div>}
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Nội dung bài đăng</th>
                {showAuthor && <th>Người tạo</th>}
                <th>Kênh</th>
                <th>Media</th>
                <th>Lịch đăng</th>
                <th>Trạng thái</th>
                <th>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={columnCount}><div className="empty-state">Đang tải lịch đăng…</div></td></tr>
              ) : posts.length === 0 ? (
                <tr><td colSpan={columnCount}><div className="empty-state">Chưa có bài đăng phù hợp.</div></td></tr>
              ) : posts.map((post) => (
                <tr key={post.id}>
                  <td>
                    <strong style={{ color: '#00f2fe', fontSize: 13 }}>#{post.id}</strong>
                    {post.created_at && (
                      <span className="muted" style={{ display: 'block', fontSize: 10 }}>
                        {new Date(post.created_at).toLocaleDateString('vi-VN')}
                      </span>
                    )}
                  </td>

                  <td>
                    <div
                      className="table-content"
                      title={post.content}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedPostId(post.id)}
                    >
                      {post.content ? <span translate="no">{post.content}</span> : 'Chưa có nội dung'}
                    </div>
                  </td>
                  {showAuthor && (
                    <td>
                      {post.is_own ? (
                        <span className="um-self-tag" style={{ marginLeft: 0 }}>Bạn</span>
                      ) : (
                        <span style={{ display: 'block', lineHeight: 1.3 }}>
                          <strong style={{ fontSize: 12.5 }}>{post.author_name || 'Không rõ'}</strong>
                          <small className="muted" style={{ display: 'block', fontSize: 11 }}>
                            {post.author_username ? `@${post.author_username} · ${post.author_role_label}` : 'Tài khoản đã xóa'}
                          </small>
                        </span>
                      )}
                    </td>
                  )}
                  <td>
                    <span style={{ fontWeight: 600, color: 'var(--ink)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      {post.platform === 'tiktok' ? (
                        (() => {
                          const acc = tiktokAccounts.find((a) => String(a.id) === String(post.tiktok_account_id || post.page_id));
                          return (
                            <>
                              <PlatformIcon platform="tiktok" size={16} />
                              <span style={{ color: '#FE2C55' }}>
                                {acc ? `${acc.nickname || acc.username} (@${acc.username})` : `TikTok #${post.tiktok_account_id || post.page_id}`}
                              </span>
                            </>
                          );
                        })()
                      ) : (
                        channels.find((c) => c.id === String(post.page_id))?.name || post.page_id || 'Fanpage'
                      )}
                    </span>
                  </td>
                  <td>
                    {(() => {
                      const media = parsePostMedia(post);
                      if (media.isVideo) {
                        return (
                          <div
                            className="media-thumbnail-card"
                            style={{
                              width: 48,
                              height: 48,
                              cursor: 'pointer',
                              position: 'relative',
                              borderRadius: 12,
                              overflow: 'hidden',
                              border: '1px solid rgba(56, 189, 248, 0.4)',
                              background: 'linear-gradient(135deg, rgba(14, 165, 233, 0.25), rgba(15, 23, 42, 0.9))'
                            }}
                            onClick={() => setSelectedPostId(post.id)}
                            title="Bấm để xem video"
                          >
                            {media.thumb ? (
                              <img
                                src={resolveMediaUrl(media.thumb)}
                                alt="video thumb"
                                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                onError={(e) => { e.currentTarget.style.display = 'none'; }}
                              />
                            ) : null}
                            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(0,0,0,0.35)', color: '#38bdf8' }}>
                              <Film size={20} />
                            </div>
                            <span style={{ position: 'absolute', bottom: 2, right: 3, fontSize: 8, fontWeight: 800, color: '#fff', background: 'rgba(14, 165, 233, 0.9)', padding: '1px 3.5px', borderRadius: 3, textTransform: 'uppercase' }}>
                              VIDEO
                            </span>
                          </div>
                        );
                      }
                      if (media.isImage) {
                        return (
                          <div
                            className="media-thumbnail-card"
                            style={{
                              width: 48,
                              height: 48,
                              cursor: 'pointer',
                              position: 'relative',
                              borderRadius: 12,
                              overflow: 'hidden',
                              border: '1px solid rgba(255, 255, 255, 0.15)',
                              background: 'rgba(0, 0, 0, 0.25)'
                            }}
                            onClick={() => setSelectedPostId(post.id)}
                            title={media.count > 1 ? `Album ${media.count} ảnh` : 'Bấm để xem ảnh chi tiết'}
                          >
                            <img
                              src={resolveMediaUrl(media.firstLink)}
                              alt="thumb"
                              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                              onError={(e) => { e.currentTarget.style.display = 'none'; }}
                            />
                            {media.count > 1 && (
                              <span style={{ position: 'absolute', bottom: 2, right: 2, fontSize: 8.5, fontWeight: 800, color: '#fff', background: 'rgba(0, 0, 0, 0.75)', padding: '1px 4px', borderRadius: 3 }}>
                                +{media.count}
                              </span>
                            )}
                          </div>
                        );
                      }
                      return (
                        <span className="glass-pill-badge" style={{ fontSize: 11, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                          <FileText size={12} /> Text
                        </span>
                      );
                    })()}
                  </td>
                  <td>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                      <CalendarClock size={14} />
                      {formatDateTime(post.scheduled_at, 'Đăng ngay')}
                    </span>
                  </td>
                  <td>
                    {renderStatusBadge(post)}
                    {post.review_note && ['pending_review', 'rejected', 'pending'].includes(post.status) && (
                      <small className="muted" style={{ display: 'block', marginTop: 4, maxWidth: 220, whiteSpace: 'normal', fontSize: 11 }}>{post.review_note}</small>
                    )}
                  </td>
                  <td>
                    <div className="table-tools">
                      {/* NÚT XEM CHI TIẾT */}
                      <button
                        className="button button-secondary"
                        style={{ minHeight: 28, padding: '0 8px' }}
                        onClick={() => setSelectedPostId(post.id)}
                        type="button"
                        title="Xem chi tiết & Thống kê"
                      >
                        <Eye size={13} />
                      </button>

                      {/* NÚT HỦY LỊCH (NẾU ĐANG PENDING HOẶC SCHEDULED) */}
                      {['pending', 'scheduled'].includes(post.status) && (
                        <button
                          className="button button-quiet"
                          style={{ minHeight: 28, padding: '0 8px', color: '#eab308' }}
                          onClick={() => handleCancelPost(post.id)}
                          type="button"
                          title="Hủy lịch bài đăng này"
                        >
                          <Ban size={13} />
                        </button>
                      )}

                      {/* NÚT ĐĂNG NGAY / THỬ LẠI (CHO PENDING / FAILED / CANCELLED / SCHEDULED) */}
                      {['pending', 'scheduled', 'failed', 'cancelled'].includes(post.status) && (
                        <button
                          className="button button-primary"
                          style={{ minHeight: 28, padding: '0 10px', fontSize: 11 }}
                          onClick={() => handlePublishNow(post.id)}
                          disabled={publishingId === post.id}
                          type="button"
                          title="Đưa vào hàng đợi đăng ngay"
                        >
                          <Send size={12} className={publishingId === post.id ? 'spin' : ''} />
                          {publishingId === post.id ? ' Đang gửi…' : (post.status === 'failed' ? ' Thử lại' : ' Đăng ngay')}
                        </button>
                      )}

                      {/* (L37) DUYỆT / TỪ CHỐI BÀI CHỜ DUYỆT */}
                      {post.status === 'pending_review' && canReview && (
                        <>
                          <button
                            className="button button-primary"
                            style={{ minHeight: 28, padding: '0 10px', fontSize: 11 }}
                            onClick={() => handleReview(post.id, 'approve')}
                            disabled={reviewingId === post.id}
                            type="button"
                            title="Duyệt bài để đăng"
                          >
                            <ShieldCheck size={12} /> Duyệt
                          </button>
                          <button
                            className="button button-secondary"
                            style={{ minHeight: 28, padding: '0 8px', fontSize: 11 }}
                            onClick={() => handleReview(post.id, 'reject')}
                            disabled={reviewingId === post.id}
                            type="button"
                            title="Từ chối bài"
                          >
                            <XCircle size={12} /> Từ chối
                          </button>
                        </>
                      )}

                      {/* NÚT XÓA BÀI */}
                      {['pending', 'scheduled', 'failed', 'cancelled', 'pending_review', 'rejected'].includes(post.status) && (
                        <button
                          className="button button-danger"
                          style={{ minHeight: 28, padding: '0 8px' }}
                          onClick={() => handleDelete(post.id)}
                          type="button"
                          title={`Xóa bài #${post.id}`}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pagination-bar">
          <span className="muted">Trang {page} / {Math.max(1, Math.ceil(total / pageSize))}</span>
          <div className="table-tools">
            <button className="button button-secondary" type="button" aria-label="Trang trước" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1 || loading}><ChevronLeft size={15} /></button>
            <button className="button button-secondary" type="button" aria-label="Trang sau" onClick={() => setPage((current) => current + 1)} disabled={page >= Math.ceil(total / pageSize) || loading}><ChevronRight size={15} /></button>
          </div>
        </div>
      </section>
    </MainLayout>
  );
}