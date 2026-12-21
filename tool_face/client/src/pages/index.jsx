import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileSpreadsheet,
  Inbox,
  KeyRound,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Mail,
  MessageCircle,
  MessagesSquare,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserCog,
  Wallet
} from 'lucide-react';
import useAuth from '../hooks/useAuth';
import LanguageToggle from '../components/LanguageToggle';
import authApi from '../services/authApi';
import { supportEmail, telegramLink, zaloLink } from '../utils/supportLinks';

// Trang chủ công khai (L20 / L30): một tên thương hiệu, chỉ nói những gì sản phẩm thật sự làm,
// không đưa số liệu chưa kiểm chứng, không quảng bá seeding / TikTok cookie.
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || 'https://toolsocial.store').replace(/\/$/, '');
const SEO = {
  title: 'Tool Social – Lên lịch đăng bài và quản lý Fanpage, Instagram',
  description: 'Lên lịch bài đăng, đăng hàng loạt, trả lời tin nhắn và bình luận, viết nội dung bằng AI cho Fanpage Facebook và Instagram. Kết nối bằng đăng nhập Facebook chính thức.'
};

const NAV = [
  { href: '#features', label: 'Tính năng' },
  { href: '#how', label: 'Cách hoạt động' },
  { href: '#pricing', label: 'Bảng giá' },
  { href: '#faq', label: 'Câu hỏi thường gặp' }
];

const FORMATS = ['Bài viết', 'Album ảnh', 'Reels 9:16', 'Tin 24 giờ', 'Blog dài', 'Đăng hàng loạt từ Excel'];

const FEATURES = [
  {
    icon: CalendarClock,
    color: '#2563eb',
    title: 'Lên lịch & đăng bài',
    desc: 'Soạn bài chữ, ảnh, album, video, Reels, Tin; xem trước giống trên Facebook rồi đăng ngay hoặc hẹn giờ chính xác từng phút.',
    bullets: ['Một bài đăng lên nhiều Fanpage', 'Lịch tuần / tháng, kéo xem nhanh trạng thái'],
    link: '/post-planner/compose'
  },
  {
    icon: FileSpreadsheet,
    color: '#059669',
    title: 'Đăng hàng loạt',
    desc: 'Tải nhiều ảnh, video một lần hoặc nhập file Excel – mỗi dòng một bài, Tool Social tự giãn giờ đăng cho bạn.',
    bullets: ['Tự giãn đều giờ đăng giữa các bài', 'Có file Excel mẫu để điền'],
    link: '/post-planner/bulk-upload'
  },
  {
    icon: Sparkles,
    color: '#7c3aed',
    title: 'AI Studio',
    desc: 'Gợi ý bài đăng, bài blog dài và ảnh minh họa theo giọng văn và ngành hàng của bạn. Bạn luôn xem và sửa trước khi đăng.',
    bullets: ['Không tự bịa giá, khuyến mãi hay lời khách', 'Bài thuộc ngành nhạy cảm được giữ lại chờ duyệt'],
    link: '/ai-studio'
  },
  {
    icon: Inbox,
    color: '#0891b2',
    title: 'Hộp thư hợp nhất',
    desc: 'Tin nhắn Messenger và Instagram ở một nơi; bật trả lời tự động bằng mẫu hoặc AI, trong khung 24 giờ của Meta.',
    bullets: ['Trả lời một lần cho cả cụm tin của khách', 'Bỏ qua nếu nhân viên đã trả lời trước'],
    link: '/inbox'
  },
  {
    icon: MessagesSquare,
    color: '#ea580c',
    title: 'Trả lời bình luận',
    desc: 'Tự trả lời câu hỏi thường gặp theo mẫu của bạn, thử trước khi bật, bỏ qua bình luận tiêu cực để chủ Page tự xử lý.',
    bullets: ['Xem trước câu trả lời trước khi bật', 'Nhật ký từng bình luận đã xử lý'],
    link: '/comment-ai'
  },
  {
    icon: BarChart3,
    color: '#db2777',
    title: 'Báo cáo',
    desc: 'Lượt xem, người xem, tương tác và người theo dõi mới của từng Fanpage, so với kỳ trước 7 / 14 / 30 ngày.',
    bullets: ['Bài viết nổi bật trong kỳ', 'Số liệu lấy trực tiếp từ Facebook'],
    link: '/post-planner/dashboard'
  }
];

const STEPS = [
  {
    title: 'Kết nối Facebook',
    desc: 'Đăng nhập Facebook, chọn Quyền đầy đủ hoặc Quyền tối giản, rồi chọn những Fanpage muốn quản lý.'
  },
  {
    title: 'Soạn bài',
    desc: 'Tự viết, nhập file Excel, hoặc để AI Studio gợi ý rồi bạn chỉnh sửa lại cho đúng ý.'
  },
  {
    title: 'Lên lịch & theo dõi',
    desc: 'Tool Social đăng đúng giờ kể cả khi bạn tắt máy; bạn xem lượt xem, tương tác trong Báo cáo.'
  }
];

const SAFETY = [
  { icon: KeyRound, text: 'Kết nối qua đăng nhập Facebook chính thức, Tool Social không bao giờ hỏi mật khẩu Facebook của bạn.' },
  { icon: Lock, text: 'Token Fanpage được mã hóa trước khi lưu.' },
  { icon: UserCog, text: 'Phân quyền Quản trị viên / Quản lý / Thành viên; mỗi người chỉ thấy Fanpage của mình.' },
  { icon: Trash2, text: 'Gỡ kết nối, tải dữ liệu của bạn hoặc xóa toàn bộ tài khoản bất cứ lúc nào.' },
  { icon: ShieldCheck, text: 'Nội dung AI cho ngành nhạy cảm (mỹ phẩm, sức khỏe, tài chính) cần người duyệt trước khi đăng.' }
];

const PLAN_FEATURES = [
  'Đầy đủ tính năng: lên lịch, đăng hàng loạt, hộp thư, trả lời bình luận, AI Studio, Báo cáo',
  'Fanpage Facebook và tài khoản Instagram doanh nghiệp đã liên kết',
  'Số bài đăng theo giới hạn của Facebook cho từng Fanpage',
  'Có thông báo trên trang này trước khi áp dụng gói trả phí'
];

const FAQ = [
  {
    q: 'Có cần mật khẩu Facebook không?',
    a: 'Không. Bạn bấm "Kết nối Facebook" và đăng nhập trên trang của chính Facebook. Tool Social chỉ nhận quyền truy cập Fanpage mà bạn đồng ý cấp, không nhận mật khẩu.'
  },
  {
    q: 'Vì sao cần chọn quyền khi kết nối?',
    a: 'Quyền tối giản đủ để đăng bài và xem báo cáo. Quyền đầy đủ thêm hộp thư Messenger / Instagram và trả lời bình luận. Bạn có thể cấp thêm quyền sau ở trang Kênh.'
  },
  {
    q: 'Token có hết hạn không?',
    a: 'Tool Social tự đổi sang token dài hạn và tự kiểm tra định kỳ. Khi Facebook thu hồi quyền (đổi mật khẩu, gỡ ứng dụng…), trang Kênh sẽ báo để bạn kết nối lại.'
  },
  {
    q: 'Vì sao Báo cáo chưa có số liệu?',
    a: 'Báo cáo lấy số liệu trực tiếp từ Facebook, cần quyền xem thông tin chi tiết của Fanpage. Facebook có thể trễ tới 48 giờ với Fanpage mới hoặc bài mới đăng.'
  },
  {
    q: 'Vì sao chỉ trả lời tin nhắn trong 24 giờ?',
    a: 'Đây là quy định của Meta: Fanpage chỉ được nhắn cho khách trong 24 giờ kể từ tin nhắn gần nhất của khách.'
  },
  {
    q: 'Làm sao xóa dữ liệu của tôi?',
    a: 'Vào Cài đặt → Dữ liệu của tôi để tải về hoặc xóa tài khoản. Nếu không đăng nhập được, xem hướng dẫn ở trang Xóa dữ liệu.'
  }
];

const PREVIEW_ROWS = [
  { time: '09:00', day: 'Thứ Hai', type: 'Bài viết', status: 'Đã lên lịch', tone: 'blue' },
  { time: '11:30', day: 'Thứ Ba', type: 'Album ảnh', status: 'Đã đăng', tone: 'green' },
  { time: '19:30', day: 'Thứ Tư', type: 'Reels 9:16', status: 'Chờ duyệt', tone: 'purple' },
  { time: '20:00', day: 'Thứ Sáu', type: 'Tin 24 giờ', status: 'Đã lên lịch', tone: 'blue' }
];

export default function LandingPage() {
  const { user } = useAuth();
  const [site, setSite] = useState({ appName: 'Tool Social', operatorName: null, registrationOpen: true });

  useEffect(() => {
    let active = true;
    authApi.siteInfo()
      .then((info) => { if (active && info) setSite((prev) => ({ ...prev, ...info })); })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const startHref = site.registrationOpen === false ? '/login' : '/login?tab=register';
  const startLabel = site.registrationOpen === false ? 'Đăng nhập' : 'Dùng thử miễn phí';
  const email = supportEmail(site);
  const zalo = zaloLink(site.supportZalo);
  const telegram = telegramLink(site.supportTelegram);
  const contacts = [
    email && { icon: Mail, color: '#2563eb', name: 'Email hỗ trợ', handle: email, href: `mailto:${email}`, action: 'Gửi email' },
    zalo && { icon: MessageCircle, color: '#0068ff', name: 'Zalo hỗ trợ', handle: String(site.supportZalo), href: zalo, action: 'Nhắn Zalo' },
    telegram && { icon: MessageCircle, color: '#0088cc', name: 'Nhóm Telegram', handle: String(site.supportTelegram), href: telegram, action: 'Tham gia nhóm' }
  ].filter(Boolean);

  return (
    <div className="landing-modern">
      <Head>
        <title>{SEO.title}</title>
        <meta name="description" content={SEO.description} />
        <link rel="canonical" href={`${SITE_URL}/`} />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Tool Social" />
        <meta property="og:url" content={`${SITE_URL}/`} />
        <meta property="og:title" content={SEO.title} />
        <meta property="og:description" content={SEO.description} />
        <meta property="og:image" content={`${SITE_URL}/og-image.png`} />
        <meta property="og:image:width" content="1200" />
        <meta property="og:image:height" content="630" />
        <meta property="og:locale" content="vi_VN" />
        <meta property="og:locale:alternate" content="en_US" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta name="twitter:title" content={SEO.title} />
        <meta name="twitter:description" content={SEO.description} />
        <meta name="twitter:image" content={`${SITE_URL}/og-image.png`} />
      </Head>

      {/* ── THANH TRÊN CÙNG ── */}
      <header className="lm-header">
        <div className="lm-header-inner">
          <Link href="/" className="lm-brand" aria-label="Tool Social – trang chủ">
            <div className="lm-brand-mark">
              <img src="/logo.svg" alt="" width={40} height={40} />
            </div>
            <div>
              <div className="lm-brand-title" translate="no">Tool Social</div>
              <div className="lm-brand-subtitle">Quản lý Fanpage & Instagram</div>
            </div>
          </Link>

          <nav className="lm-menu-nav" aria-label="Mục trên trang">
            {NAV.map((item) => (
              <a key={item.href} href={item.href} className="lm-menu-link">{item.label}</a>
            ))}
          </nav>

          <div className="lm-nav-actions">
            <LanguageToggle />
            {user ? (
              <Link href="/dashboard" className="lm-btn lm-btn-primary">
                <LayoutDashboard size={15} /> Vào Workspace
              </Link>
            ) : (
              <div className="lm-auth-actions">
                <Link href="/login" className="lm-btn lm-btn-outline">Đăng nhập</Link>
                <Link href={startHref} className="lm-btn lm-btn-primary">{startLabel}</Link>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ── TIN MỚI ── */}
      <div className="lm-ticker-wrap">
        <div className="lm-ticker-pill">
          <span className="lm-ticker-live-dot" />
          <span className="lm-ticker-badge">MỚI</span>
          <span className="lm-ticker-text">Viết blog dài bằng AI và đăng hàng loạt Reels</span>
          <a href="#features" className="lm-ticker-action">Xem tính năng →</a>
        </div>
      </div>

      {/* ── PHẦN MỞ ĐẦU ── */}
      <section className="lm-hero">
        <div className="lm-hero-content">
          <h1 className="lm-hero-title">
            Quản lý Fanpage và Instagram <span className="lm-hero-gradient">trên một màn hình</span>
          </h1>

          <p className="lm-hero-desc">
            Lên lịch bài đăng, trả lời tin nhắn và bình luận, viết nội dung bằng AI. Kết nối bằng đăng nhập
            Facebook chính thức – Tool Social không bao giờ hỏi mật khẩu của bạn.
          </p>

          <div className="lm-hero-actions">
            {user ? (
              <Link href="/dashboard" className="lm-btn lm-btn-lg lm-btn-primary">
                Vào Workspace <ArrowRight size={17} />
              </Link>
            ) : (
              <Link href={startHref} className="lm-btn lm-btn-lg lm-btn-primary">
                {startLabel} <ArrowRight size={17} />
              </Link>
            )}
            <a href="#how" className="lm-btn lm-btn-lg lm-btn-secondary">Xem cách hoạt động</a>
          </div>

          <div className="lm-hero-trust">
            <div className="lm-trust-item"><CheckCircle2 size={14} color="#059669" /> Đăng nhập Facebook chính thức</div>
            <div className="lm-trust-item"><CheckCircle2 size={14} color="#059669" /> Token được mã hóa</div>
            <div className="lm-trust-item"><CheckCircle2 size={14} color="#059669" /> Xóa dữ liệu bất cứ lúc nào</div>
          </div>
        </div>

        {/* Minh họa giao diện Lịch đăng (dựng bằng HTML, không phải số liệu thật) */}
        <div className="lm-hero-preview">
          <div className="lm-preview-window">
            <div className="lm-preview-topbar">
              <div className="lm-window-dots">
                <span className="dot red" />
                <span className="dot yellow" />
                <span className="dot green" />
              </div>
              <div className="lm-window-status">Lịch đăng tuần này</div>
            </div>
            <div className="lm-mock">
              <div className="lm-mock-head">
                <span className="lm-mock-page">Fanpage của bạn</span>
                <span className="lm-mock-chip"><Clock size={12} /> Giờ Việt Nam</span>
              </div>
              <ul className="lm-mock-list">
                {PREVIEW_ROWS.map((row) => (
                  <li key={row.time + row.day} className="lm-mock-row">
                    <div className="lm-mock-time"><strong>{row.time}</strong><span>{row.day}</span></div>
                    <div className="lm-mock-body">
                      <span className="lm-mock-type">{row.type}</span>
                      <span className="lm-mock-line" />
                      <span className="lm-mock-line short" />
                    </div>
                    <span className={`lm-mock-status ${row.tone}`}>{row.status}</span>
                  </li>
                ))}
              </ul>
              <div className="lm-mock-note">Ảnh minh họa giao diện</div>
            </div>
          </div>
        </div>
      </section>

      {/* ── ĐỊNH DẠNG HỖ TRỢ ── */}
      <section className="lm-stats-section" aria-label="Định dạng hỗ trợ">
        <ul className="lm-formats">
          {FORMATS.map((format) => (
            <li key={format}><CheckCircle2 size={15} /> {format}</li>
          ))}
        </ul>
      </section>

      {/* ── TÍNH NĂNG ── */}
      <section className="lm-features-section" id="features">
        <div className="lm-section-head">
          <span className="lm-section-pill"><Layers size={13} /> Tính năng</span>
          <h2 className="lm-section-title">Mọi việc của Fanpage ở một chỗ</h2>
          <p className="lm-section-desc">Bớt việc đăng bài thủ công mỗi ngày. Kết nối nhiều Fanpage bằng một lần đăng nhập Facebook.</p>
        </div>

        <div className="lm-features-grid lm-features-grid--3">
          {FEATURES.map(({ icon: Icon, color, title, desc, bullets, link }) => (
            <div key={title} className="lm-feature-card">
              <div className="lm-feature-body">
                <span className="lm-feature-icon" style={{ color, background: `${color}14` }}>
                  <Icon size={22} />
                </span>
                <h3 className="lm-feature-title">{title}</h3>
                <p className="lm-feature-text">{desc}</p>
                <ul className="lm-feature-bullets">
                  {bullets.map((bullet) => (
                    <li key={bullet}><CheckCircle2 size={14} /> {bullet}</li>
                  ))}
                </ul>
                <Link href={user ? link : '/login'} className="lm-card-link">
                  {user ? 'Mở tính năng' : 'Dùng thử'} →
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* ── CÁCH HOẠT ĐỘNG ── */}
      <section className="lm-workflow-section" id="how">
        <div className="lm-section-head">
          <span className="lm-section-pill"><Clock size={13} /> Cách hoạt động</span>
          <h2 className="lm-section-title">Bắt đầu trong 3 bước</h2>
          <p className="lm-section-desc">Không cần cài đặt phần mềm, chỉ cần trình duyệt và tài khoản Facebook quản lý Fanpage.</p>
        </div>

        <ol className="lm-steps">
          {STEPS.map((step, index) => (
            <li key={step.title} className="lm-step">
              <span className="lm-step-num">{index + 1}</span>
              <h3 className="lm-wf-title">{step.title}</h3>
              <p className="lm-wf-desc">{step.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ── AN TOÀN & QUYỀN RIÊNG TƯ ── */}
      <section className="lm-workflow-section" id="safety">
        <div className="lm-section-head">
          <span className="lm-section-pill"><ShieldCheck size={13} /> An toàn & quyền riêng tư</span>
          <h2 className="lm-section-title">Dữ liệu của bạn, bạn quyết định</h2>
        </div>
        <div className="lm-safety">
          <ul className="lm-safety-list">
            {SAFETY.map(({ icon: Icon, text }) => (
              <li key={text}><Icon size={18} /> <span>{text}</span></li>
            ))}
          </ul>
          <div className="lm-safety-links">
            <Link href="/privacy">Chính sách quyền riêng tư</Link>
            <Link href="/data-deletion">Hướng dẫn xóa dữ liệu</Link>
          </div>
        </div>
      </section>

      {/* ── BẢNG GIÁ ── */}
      <section className="lm-workflow-section" id="pricing">
        <div className="lm-section-head">
          <span className="lm-section-pill"><Wallet size={13} /> Bảng giá</span>
          <h2 className="lm-section-title">Miễn phí trong giai đoạn thử nghiệm</h2>
          <p className="lm-section-desc">Dùng đầy đủ tính năng trong thời gian Tool Social đang thử nghiệm.</p>
        </div>
        <div className="lm-pricing">
          <div className="lm-plan is-featured">
            <div className="lm-plan-name">Thử nghiệm</div>
            <div className="lm-plan-price">0đ</div>
            <ul className="lm-feature-bullets">
              {PLAN_FEATURES.map((item) => (
                <li key={item}><CheckCircle2 size={14} /> {item}</li>
              ))}
            </ul>
            <Link href={user ? '/dashboard' : startHref} className="lm-btn lm-btn-primary">
              {user ? 'Vào Workspace' : startLabel}
            </Link>
          </div>
          <div className="lm-plan">
            <div className="lm-plan-name">Doanh nghiệp / Agency</div>
            <div className="lm-plan-price small">Liên hệ</div>
            <p className="lm-feature-text">Quản lý nhiều Fanpage cho khách hàng, cần thêm thành viên hoặc hỗ trợ cài đặt riêng trên máy chủ của bạn.</p>
            <a href="#contact" className="lm-btn lm-btn-outline">Liên hệ đội hỗ trợ</a>
          </div>
        </div>
      </section>

      {/* ── CÂU HỎI THƯỜNG GẶP ── */}
      <section className="lm-workflow-section" id="faq">
        <div className="lm-section-head">
          <span className="lm-section-pill"><LifeBuoy size={13} /> Câu hỏi thường gặp</span>
          <h2 className="lm-section-title">Câu hỏi thường gặp</h2>
        </div>
        <div className="lm-faq">
          {FAQ.map((item) => (
            <details key={item.q} className="lm-faq-item">
              <summary>{item.q} <ChevronDown size={16} aria-hidden="true" /></summary>
              <p>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ── LIÊN HỆ (lấy từ PUBLIC_SUPPORT_* trên server) ── */}
      <section className="lm-contact-section" id="contact">
        <div className="lm-section-head">
          <span className="lm-section-pill"><MessageCircle size={13} /> Liên hệ</span>
          <h2 className="lm-section-title">Liên hệ đội hỗ trợ Tool Social</h2>
          <p className="lm-section-desc">
            Cần hỗ trợ kết nối Fanpage hoặc góp ý tính năng? Gửi cho chúng tôi qua các kênh dưới đây.
            {site.supportHours ? <> Giờ hỗ trợ: <strong>{site.supportHours}</strong>.</> : null}
          </p>
        </div>

        {contacts.length > 0 ? (
          <div className="lm-contact-grid lm-contact-grid--compact">
            {contacts.map(({ icon: Icon, color, name, handle, href, action }) => (
              <a key={name} href={href} target={href.startsWith('mailto:') ? undefined : '_blank'} rel="noreferrer" className="lm-contact-card">
                <div className="lm-contact-body">
                  <span className="lm-feature-icon" style={{ color, background: `${color}14` }}><Icon size={20} /></span>
                  <div className="lm-contact-name">{name}</div>
                  <div className="lm-contact-handle" translate="no">{handle}</div>
                  <div className="lm-contact-action">{action} →</div>
                </div>
              </a>
            ))}
          </div>
        ) : (
          <p className="lm-contact-empty">
            Thông tin liên hệ có trong <Link href="/privacy">Chính sách quyền riêng tư</Link>.
          </p>
        )}
      </section>

      {/* ── CHÂN TRANG ── */}
      <footer className="lm-footer">
        <div className="lm-footer-inner">
          <div className="lm-footer-brand">
            <strong translate="no">Tool Social</strong> – công cụ lên lịch và quản lý Fanpage.
            {site.operatorName ? <> Vận hành bởi <span translate="no">{site.operatorName}</span>.</> : null}
          </div>
          <nav className="lm-footer-links" aria-label="Chính sách">
            <Link href="/privacy">Chính sách quyền riêng tư</Link>
            <Link href="/terms">Điều khoản sử dụng</Link>
            <Link href="/data-deletion">Xóa dữ liệu</Link>
            <a href="#contact">Liên hệ</a>
            <span className="lm-footer-copy">© 2026</span>
          </nav>
        </div>
      </footer>
    </div>
  );
}
