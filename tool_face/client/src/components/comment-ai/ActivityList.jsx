import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/router';
import { MessageSquare, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react';
import { Notice, formatTime } from './CommentAiShell';
import commentAiApi, { apiMessage } from '../../services/commentAiApi';

const AUTO_REFRESH_MS = 10000;

const REASON = {
  page_comment: 'Bình luận của chính Page, bỏ qua',
  thread_reply: 'Bình luận trong luồng do tool tạo, bỏ qua',
  no_template_match: 'Không có mẫu phù hợp, bỏ qua',
  reply_disabled: 'Đang tắt trả lời, bỏ qua',
  ai_disabled: 'Đang tắt trả lời, bỏ qua',
  too_short: 'Bình luận quá ngắn, bỏ qua',
  empty_comment: 'Bình luận chỉ có ảnh hoặc nhãn dán, bỏ qua',
  unknown_sender: 'Không xác định được người gửi, bỏ qua để tránh trả lời nhầm',
  owner_replied: 'Bạn đã tự trả lời trên Facebook, tool không trả lời thêm',
  owner_skipped: 'Bạn đã chọn không tự trả lời bình luận này',
  comment_deleted: 'Bình luận đã bị xóa trên Facebook, bỏ qua',
  expired: 'Đã quá lâu so với thời gian chờ, tool không tự trả lời nữa',
  before_enabled: 'Bình luận đăng trước khi bật tự trả lời, tool không tự trả lời — bạn có thể tự trả lời',
  too_old: 'Bình luận đã đăng quá lâu, tool không tự trả lời — bạn có thể tự trả lời',
  profanity_skipped: 'Bình luận tục tĩu, không tự trả lời — chủ Page tự xử lý',
  profanity_hidden: 'Bình luận tục tĩu, đã ẩn trên Facebook',
  profanity_hide_failed: 'Bình luận tục tĩu, không ẩn được (thiếu quyền) — chủ Page tự xử lý',
  negative_skipped: 'Bình luận tiêu cực / phàn nàn, không tự trả lời — chủ Page tự xử lý',
  negative_hidden: 'Bình luận tiêu cực, đã ẩn trên Facebook',
  negative_hide_failed: 'Bình luận tiêu cực, không ẩn được (thiếu quyền) — chủ Page tự xử lý'
};
const FILTERS = [['all', 'Tất cả'], ['waiting', 'Chờ bạn trả lời'], ['done', 'Đã trả lời'], ['skipped', 'Bỏ qua'], ['attention', 'Cần chủ Page xem'], ['failed', 'Lỗi'], ['admin', 'Thao tác quản trị']];

// Dòng ghi thao tác thêm / sửa / xóa mẫu (bản cũ ghi kind 'template' không có comment_id)
export const isAdminLog = (log) => log.kind === 'admin' || (log.kind === 'template' && !log.comment_id);
const needsAttention = (log) => /^(negative|profanity)_/.test(String(log.error || ''));
const clockTime = (value) => (value ? new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : '');

// Bình luận của khách chưa có phản hồi: chủ Page tự trả lời được ngay trong tool
// (không hiện khi chủ Page đã trả lời trên Facebook hoặc bình luận đã bị xóa)
const NO_MANUAL_REPLY = ['page_comment', 'owner_replied', 'comment_deleted'];
const canReplyManually = (log) => Boolean(log.comment_id) && !isAdminLog(log) && ['comment', 'template'].includes(log.kind)
  && ['waiting', 'skipped', 'failed'].includes(log.status) && !NO_MANUAL_REPLY.includes(log.error);

export function describe(log) {
  if (isAdminLog(log)) return `Thao tác quản trị${log.actor_name ? ` · ${log.actor_name}` : ''}`;
  if (log.status === 'done' && log.replied_by) return `Bạn đã tự trả lời · ${log.replied_by}`;
  if (log.status === 'done') return log.kind === 'template' ? `Đã trả lời bằng mẫu${log.template_name ? ` “${log.template_name}”` : ''}` : 'Đã trả lời bằng AI';
  if (log.status === 'waiting') return log.auto_reply_at ? `Đang chờ bạn trả lời · tool tự trả lời lúc ${clockTime(log.auto_reply_at)} nếu bạn chưa trả lời` : 'Đang chờ bạn trả lời';
  if (log.status === 'skipped') return REASON[log.error] || log.error || 'Bỏ qua';
  if (log.status === 'failed') return `Chưa trả lời được: ${log.error || 'lỗi tạm thời'}`;
  return 'Đang xử lý';
}

/** Danh sách hoạt động dễ đọc. Gọi onLoaded(logs) để trang cha tính số liệu. */
export default function ActivityList({ pageId, onLoaded }) {
  const router = useRouter();
  const [logs, setLogs] = useState([]);
  const [filter, setFilter] = useState('all');
  const [showPageComments, setShowPageComments] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [deleteTargetIds, setDeleteTargetIds] = useState([]);
  const [deleteAction, setDeleteAction] = useState('reply');
  const [deleting, setDeleting] = useState(false);
  // Ô tự trả lời đang mở: { id, text, note, busy: null | 'draft' | 'send' }
  const [composer, setComposer] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const rateNoticeShown = useRef(false);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const res = await commentAiApi.listLogs(pageId, { limit: 100 });
      const rows = (res.logs || []).filter((l) => l.error !== 'duplicate');
      setLogs(rows);
      if (onLoaded) onLoaded(rows);
    } catch (err) {
      if (!silent) setNotice({ type: 'error', text: apiMessage(err, 'Không tải được hoạt động.') });
    } finally {
      if (!silent) setLoading(false);
    }
  }, [pageId, onLoaded]);

  useEffect(() => { load(); }, [load]);

  const noteScanResult = (res) => {
    if (res?.reason === 'rate_limited' && !rateNoticeShown.current) {
      rateNoticeShown.current = true;
      setNotice({ type: 'error', text: 'Facebook đang giới hạn tần suất, tool tạm dừng quét Page này khoảng 5 phút rồi tự quét lại.' });
    }
  };

  // Tab đang mở: tự quét Facebook và làm mới mỗi 10 giây (dừng khi tab ẩn; máy chủ giới hạn 1 lần / 8 giây cho mỗi Page)
  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        commentAiApi.scan(pageId).then(noteScanResult).catch(() => {}).then(() => load({ silent: true }));
      }
    }, AUTO_REFRESH_MS);
    return () => clearInterval(timer);
  }, [pageId, load]);

  const refreshAndScan = async () => {
    setLoading(true);
    setNotice(null);
    try {
      const scanRes = await commentAiApi.scan(pageId);
      if (scanRes.count > 0) {
        setNotice({ type: 'success', text: `Đã quét Facebook: có ${scanRes.count} bình luận mới.` });
      }
      noteScanResult(scanRes);
    } catch (err) {
      console.warn('[ActivityList] Lỗi scan:', err);
    }
    await load();
  };

  const replaceLog = (updated) => {
    if (!updated) return;
    setLogs((prev) => prev.map((l) => (l.id === updated.id ? updated : l)));
  };

  const openComposer = (log) => setComposer({ id: log.id, text: '', note: null, busy: null });

  const draft = async (log) => {
    setComposer((c) => ({ ...c, busy: 'draft', note: null }));
    try {
      const res = await commentAiApi.draftLogReply(pageId, log.id);
      setComposer((c) => (c && c.id === log.id ? { ...c, busy: null, text: res.reply || c.text, note: res.note || (res.template ? `Theo mẫu “${res.template.name}”` : null) } : c));
    } catch (err) {
      setComposer((c) => (c && c.id === log.id ? { ...c, busy: null, note: apiMessage(err, 'AI chưa soạn được câu trả lời.') } : c));
    }
  };

  const sendReply = async (log) => {
    const text = String(composer?.text || '').trim();
    if (!text) return;
    setComposer((c) => ({ ...c, busy: 'send', note: null }));
    try {
      const res = await commentAiApi.replyLog(pageId, log.id, text);
      replaceLog(res.log);
      setComposer(null);
      setNotice({ type: 'success', text: res.message || 'Đã gửi câu trả lời lên Facebook.' });
    } catch (err) {
      setComposer((c) => (c && c.id === log.id ? { ...c, busy: null, note: apiMessage(err, 'Không gửi được câu trả lời.') } : c));
    }
  };

  const resolveWaiting = async (log, action) => {
    setBusyId(log.id);
    setNotice(null);
    try {
      const res = await commentAiApi.resolveWaiting(pageId, log.id, action);
      replaceLog(res.log);
      if (composer?.id === log.id && res.log?.status === 'done') setComposer(null);
      setNotice({ type: res.log?.status === 'failed' ? 'error' : 'success', text: res.log?.status === 'failed' ? describe(res.log) : res.message });
    } catch (err) {
      setNotice({ type: 'error', text: apiMessage(err, 'Thao tác không thành công.') });
      await load({ silent: true });
    } finally {
      setBusyId(null);
    }
  };

  const remove = (id) => {
    setDeleteTargetIds([id]);
    setDeleteAction('reply');
  };

  const confirmRemoval = async () => {
    if (!deleteTargetIds.length) return;
    setDeleting(true);
    try {
      const result = deleteTargetIds.length === 1
        ? await commentAiApi.deleteLog(pageId, deleteTargetIds[0], deleteAction).then((res) => ({
          deleted: res.success ? deleteTargetIds : [],
          failed: res.success ? [] : [{ id: deleteTargetIds[0], message: 'Dòng nhật ký không tồn tại.' }]
        }))
        : await commentAiApi.deleteLogs(pageId, deleteTargetIds, deleteAction);
      const deleted = result.deleted || [];
      setLogs((prev) => prev.filter((l) => !deleted.includes(l.id)));
      setSelectedIds((prev) => prev.filter((id) => !deleted.includes(id)));
      if (result.failed?.length) {
        setNotice({ type: 'error', text: result.failed.map((item) => `${item.id}: ${item.message}`).join(' · ') });
      } else {
        setNotice({ type: 'success', text: `Đã xóa ${deleted.length} dòng hoạt động.` });
      }
      setDeleteTargetIds([]);
    } catch (err) {
      setNotice({ type: 'error', text: apiMessage(err, 'Không xóa được. Dòng nhật ký vẫn được giữ nguyên.') });
    } finally {
      setDeleting(false);
    }
  };

  const saveAsTemplate = (log) => {
    window.sessionStorage.setItem('commentAiPrefill', JSON.stringify({
      name: String(log.message || 'Mẫu mới').slice(0, 40),
      content: log.reply || '',
      keywords: '',
      mode: log.kind === 'template' ? 'exact' : 'guided'
    }));
    router.push('/comment-ai/templates');
  };

  const waitingCount = logs.filter((l) => l.status === 'waiting').length;
  const shown = logs.filter((l) => {
    if (filter === 'admin') return isAdminLog(l);
    if (isAdminLog(l)) return false;
    // Bình luận của chính Page ẩn mặc định để nhật ký không bị lặp
    if (!showPageComments && l.error === 'page_comment') return false;
    if (filter === 'attention') return needsAttention(l);
    return filter === 'all' || l.status === filter;
  });
  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>Hoạt động gần đây</h2>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <small className="muted">Tự làm mới mỗi 10 giây</small>
          {selectedIds.length > 0 && (
            <button type="button" className="button button-secondary" onClick={() => { setDeleteTargetIds(selectedIds); setDeleteAction('reply'); }}>
              Xóa đã chọn ({selectedIds.length})
            </button>
          )}
          <button type="button" className="button button-secondary" onClick={refreshAndScan} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Làm mới</button>
        </div>
      </div>
      <div className="panel-body">
        <Notice notice={notice} />
        {waitingCount > 0 && filter !== 'waiting' && (
          <div className="notice" style={{ marginBottom: 10 }}>
            Có {waitingCount} bình luận đang chờ bạn trả lời. <button type="button" className="button button-quiet" style={{ minHeight: 28 }} onClick={() => setFilter('waiting')}>Xem ngay</button>
          </div>
        )}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {FILTERS.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filter === key} className={`button ${filter === key ? 'button-primary' : 'button-secondary'}`} onClick={() => setFilter(key)}>{label}</button>
          ))}
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 'auto' }}>
            <input type="checkbox" checked={showPageComments} onChange={(e) => setShowPageComments(e.target.checked)} />
            <span className="muted">Hiện bình luận của chính Page</span>
          </label>
        </div>
        {!loading && shown.length === 0 && <span className="muted">Chưa có hoạt động nào trong mục này. Khi khách bình luận, kết quả sẽ hiện ở đây.</span>}
        {shown.map((l) => (
          <div key={l.id} style={{ padding: '10px 0', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 320px' }}>
              <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginBottom: 5 }}>
                <input
                  type="checkbox"
                  checked={selectedIds.includes(l.id)}
                  aria-label={`Chọn dòng ${l.id}`}
                  onChange={(e) => setSelectedIds((prev) => e.target.checked ? [...new Set([...prev, l.id])] : prev.filter((id) => id !== l.id))}
                />
                <span className="muted">Chọn dòng</span>
              </label>
              {l.actor_name && !isAdminLog(l) && <small className="muted" style={{ display: 'block' }}>{l.actor_name}</small>}
              <b style={{ whiteSpace: 'pre-wrap' }}>{l.message || '(không có nội dung)'}</b>
              <small className="muted" style={{ display: 'block', color: l.status === 'waiting' ? 'var(--warning, #b45309)' : undefined }}>{describe(l)} · {formatTime(l.created_at)}</small>
              {l.reply && <div style={{ color: 'var(--blue)', whiteSpace: 'pre-wrap' }}>↳ {l.reply}</div>}

              {composer?.id === l.id && (
                <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                  <textarea
                    className="field"
                    rows={3}
                    maxLength={2000}
                    value={composer.text}
                    placeholder="Viết câu trả lời của bạn, hoặc bấm “AI soạn giúp” rồi sửa lại"
                    aria-label="Câu trả lời của bạn"
                    onChange={(e) => setComposer((c) => ({ ...c, text: e.target.value }))}
                  />
                  {composer.note && <small className="muted">{composer.note}</small>}
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button type="button" className="button button-secondary" onClick={() => draft(l)} disabled={Boolean(composer.busy)}>
                      <Sparkles size={14} /> {composer.busy === 'draft' ? 'AI đang soạn...' : 'AI soạn giúp'}
                    </button>
                    <button type="button" className="button button-primary" onClick={() => sendReply(l)} disabled={Boolean(composer.busy) || !composer.text.trim()}>
                      <Send size={14} /> {composer.busy === 'send' ? 'Đang gửi...' : 'Gửi trả lời'}
                    </button>
                    <button type="button" className="button button-quiet" onClick={() => setComposer(null)} disabled={composer.busy === 'send'}>Hủy</button>
                  </div>
                  <small className="muted">Câu trả lời được đăng lên Facebook dưới tên Page.</small>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              {canReplyManually(l) && composer?.id !== l.id && (
                <button type="button" className="button button-primary" onClick={() => openComposer(l)}><MessageSquare size={14} /> Tự trả lời</button>
              )}
              {l.status === 'waiting' && (
                <>
                  <button type="button" className="button button-secondary" disabled={busyId === l.id} onClick={() => resolveWaiting(l, 'now')}>{busyId === l.id ? 'Đang xử lý...' : 'Để tool trả lời ngay'}</button>
                  <button type="button" className="button button-quiet" disabled={busyId === l.id} onClick={() => resolveWaiting(l, 'cancel')}>Không tự trả lời</button>
                </>
              )}
              {l.comment_id && l.reply && !isAdminLog(l) && <button type="button" className="button button-secondary" onClick={() => saveAsTemplate(l)}>Lưu thành mẫu</button>}
              <button type="button" className="button button-quiet" onClick={() => remove(l.id)} aria-label="Xóa dòng này" title="Xóa"><Trash2 size={14} /></button>
            </div>
          </div>
        ))}
      </div>
      {deleteTargetIds.length > 0 && (
        <div role="presentation" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.55)', display: 'grid', placeItems: 'center', padding: 16 }}>
          <section role="dialog" aria-modal="true" aria-labelledby="comment-ai-delete-title" className="panel" style={{ width: 'min(560px, 100%)', maxHeight: '90vh', overflow: 'auto' }}>
            <div className="panel-heading"><h2 id="comment-ai-delete-title">Xác nhận xóa {deleteTargetIds.length > 1 ? `${deleteTargetIds.length} dòng` : 'dòng hoạt động'}</h2></div>
            <div className="panel-body" style={{ display: 'grid', gap: 12 }}>
              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <input type="radio" name="comment-ai-delete-action" value="reply" checked={deleteAction === 'reply'} onChange={() => setDeleteAction('reply')} />
                <span><strong>Xóa phản hồi của Page trên Facebook</strong><small className="muted" style={{ display: 'block' }}>Mặc định được chọn. Không xóa bình luận gốc của khách. Dòng chưa có phản hồi thì chỉ xóa trong tool.</small></span>
              </label>
              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <input type="radio" name="comment-ai-delete-action" value="hide_comment" checked={deleteAction === 'hide_comment'} onChange={() => setDeleteAction('hide_comment')} />
                <span><strong>Ẩn bình luận của khách trên Facebook</strong><small style={{ display: 'block', color: 'var(--warning, #b45309)' }}>Không thể khôi phục bằng thao tác xóa trong tool. Chỉ admin/manager được dùng.</small></span>
              </label>
              <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <input type="radio" name="comment-ai-delete-action" value="tool_only" checked={deleteAction === 'tool_only'} onChange={() => setDeleteAction('tool_only')} />
                <span><strong>Chỉ xóa dòng trong tool</strong><small className="muted" style={{ display: 'block' }}>Không thay đổi nội dung trên Facebook.</small></span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="button button-secondary" disabled={deleting} onClick={() => setDeleteTargetIds([])}>Hủy</button>
                <button type="button" className="button button-danger" disabled={deleting} onClick={confirmRemoval}>{deleting ? 'Đang xóa...' : 'Xác nhận xóa'}</button>
              </div>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}
