import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import { AlertCircle, Bell, BookOpen, CircleHelp, FileText, Info, LifeBuoy, Mail, MessageCircle, ShieldCheck, TriangleAlert } from 'lucide-react';
import { API_BASE } from '../../services/apiBase';
import { supportEmail, telegramLink, zaloLink } from '../../utils/supportLinks';

const api = axios.create({ baseURL: API_BASE, withCredentials: true });

// Đóng menu khi bấm ra ngoài hoặc nhấn Esc
function useDropdown() {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const handleClick = (event) => { if (ref.current && !ref.current.contains(event.target)) setOpen(false); };
    const handleKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

const LEVEL_ICON = { error: AlertCircle, warning: TriangleAlert, info: Info };
const LEVEL_COLOR = { error: 'var(--red, #dc2626)', warning: '#d97706', info: 'var(--blue, #2563eb)' };

/** (L08) Chuông thông báo: bài đăng lỗi, bài chờ duyệt / bị từ chối, Fanpage mất kết nối, bình luận tiêu cực. */
export function NotificationsMenu() {
  const { open, setOpen, ref } = useDropdown();
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const { data } = await api.get('/notifications');
      setItems(data.items || []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Không tải được thông báo.');
    }
  }, []);

  // Tải khi mở trang và mỗi 2 phút (chỉ khi tab đang hiện)
  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 120000);
    return () => clearInterval(timer);
  }, [load]);

  const count = items?.length || 0;
  return (
    <div className="account-menu" ref={ref}>
      <button
        className="icon-button topbar-badge-button"
        type="button"
        aria-label={count ? `Thông báo · ${count} mục cần xem` : 'Thông báo'}
        title="Thông báo"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => { setOpen((value) => !value); if (!open) load(); }}
      >
        <Bell size={19} />
        {count > 0 && <span className="topbar-badge" aria-hidden="true">{count > 9 ? '9+' : count}</span>}
      </button>
      {open && (
        <div className="account-dropdown topbar-dropdown" role="menu">
          <div className="account-dropdown-head">
            <strong>Thông báo</strong>
            <span>Bài đăng lỗi, bài chờ duyệt, Fanpage mất kết nối và bình luận cần bạn xem</span>
          </div>
          {error && <div className="topbar-dropdown-empty" style={{ color: 'var(--red, #dc2626)' }}>{error}</div>}
          {!error && items === null && <div className="topbar-dropdown-empty">Đang tải…</div>}
          {!error && items?.length === 0 && (
            <div className="topbar-dropdown-empty"><ShieldCheck size={16} /> Mọi thứ đang ổn — chưa có gì cần bạn xử lý.</div>
          )}
          {items?.map((item) => {
            const Icon = LEVEL_ICON[item.level] || Info;
            return (
              <Link key={item.id} href={item.href || '/dashboard'} className="account-dropdown-item topbar-notice" role="menuitem" onClick={() => setOpen(false)}>
                <Icon size={16} style={{ color: LEVEL_COLOR[item.level] || LEVEL_COLOR.info, flexShrink: 0, marginTop: 2 }} />
                <span>
                  <strong>{item.title}</strong>
                  {item.detail && <small>{item.detail}</small>}
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** (L07) Nút Trợ giúp: hướng dẫn, câu hỏi thường gặp, liên hệ hỗ trợ, chính sách. */
export function HelpMenu() {
  const { open, setOpen, ref } = useDropdown();
  const [support, setSupport] = useState(null);

  useEffect(() => {
    if (!open || support) return;
    api.get('/public/site-info').then(({ data }) => setSupport(data || {})).catch(() => setSupport({}));
  }, [open, support]);

  return (
    <div className="account-menu" ref={ref}>
      <button
        className="icon-button"
        type="button"
        aria-label="Trợ giúp"
        title="Trợ giúp"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <CircleHelp size={19} />
      </button>
      {open && (
        <div className="account-dropdown topbar-dropdown" role="menu">
          <div className="account-dropdown-head">
            <strong>Trợ giúp</strong>
            <span>Hướng dẫn sử dụng và liên hệ đội hỗ trợ</span>
          </div>
          <Link href="/help" className="account-dropdown-item" role="menuitem" onClick={() => setOpen(false)}>
            <BookOpen size={15} /> Hướng dẫn & câu hỏi thường gặp
          </Link>
          <Link href="/channels" className="account-dropdown-item" role="menuitem" onClick={() => setOpen(false)}>
            <LifeBuoy size={15} /> Kết nối Facebook & Fanpage
          </Link>
          {supportEmail(support) && (
            <a href={`mailto:${supportEmail(support)}`} className="account-dropdown-item" role="menuitem">
              <Mail size={15} /> {supportEmail(support)}
            </a>
          )}
          {zaloLink(support?.supportZalo) && (
            <a href={zaloLink(support.supportZalo)} target="_blank" rel="noreferrer" className="account-dropdown-item" role="menuitem">
              <MessageCircle size={15} /> Zalo hỗ trợ
            </a>
          )}
          {telegramLink(support?.supportTelegram) && (
            <a href={telegramLink(support.supportTelegram)} target="_blank" rel="noreferrer" className="account-dropdown-item" role="menuitem">
              <MessageCircle size={15} /> Nhóm Telegram
            </a>
          )}
          {support?.supportHours && <div className="topbar-dropdown-empty">Giờ hỗ trợ: {support.supportHours}</div>}
          <Link href="/privacy" className="account-dropdown-item" role="menuitem" onClick={() => setOpen(false)}>
            <FileText size={15} /> Chính sách quyền riêng tư
          </Link>
        </div>
      )}
    </div>
  );
}
