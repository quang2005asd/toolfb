import Link from 'next/link';
import MainLayout from '../components/layout/MainLayout';

// (L07) Trung tâm trợ giúp: câu hỏi thường gặp cho người dùng (không gồm hướng dẫn cài đặt máy chủ)
const FAQ = [
  {
    q: 'Có cần đưa mật khẩu Facebook cho Tool Social không?',
    a: 'Không. Bạn kết nối bằng nút Đăng nhập Facebook chính thức ở mục Kênh. Tool Social chỉ nhận token do Facebook cấp, token được mã hóa trước khi lưu và bạn có thể gỡ kết nối bất cứ lúc nào.'
  },
  {
    q: 'Vì sao phải chọn quyền khi kết nối Facebook?',
    a: 'Quyền đầy đủ cho phép đăng bài, xem báo cáo, đọc và trả lời tin nhắn, bình luận. Quyền tối giản chỉ cho đăng bài và xem báo cáo. Tính năng nào thiếu quyền sẽ không chạy cho tới khi bạn bấm Cấp thêm quyền ở mục Kênh.'
  },
  {
    q: 'Token Fanpage có hết hạn không?',
    a: 'Tool tự đổi sang token dài hạn và kiểm tra định kỳ. Token có thể mất hiệu lực khi bạn đổi mật khẩu Facebook, gỡ quyền của ứng dụng hoặc mất vai trò quản trị trên Page — khi đó chuông Thông báo sẽ báo và bạn chỉ cần kết nối lại ở mục Kênh.'
  },
  {
    q: 'Vì sao Báo cáo chưa có số liệu?',
    a: 'Facebook có thể trả số liệu chậm tới 48 giờ, và Page cần quyền xem thống kê. Với Page mới hoặc ít tương tác, phần trăm thay đổi giữa các kỳ có thể không có ý nghĩa nên Tool Social sẽ không hiện.'
  },
  {
    q: 'Vì sao chỉ trả lời được tin nhắn trong 24 giờ?',
    a: 'Đây là quy định của Meta: Page chỉ được nhắn cho khách trong vòng 24 giờ kể từ tin nhắn gần nhất của khách.'
  },
  {
    q: 'Vì sao bài AI của tôi nằm ở mục "Chờ duyệt"?',
    a: 'Bài thuộc ngành nhạy cảm (mỹ phẩm, sức khỏe, tài chính…) hoặc có câu cần kiểm tra (cam kết hiệu quả, số lượng còn lại, lời khen khách hàng) phải được Quản lý hoặc Quản trị viên duyệt trước khi đăng. Bạn xem lý do ngay dưới trạng thái bài ở mục Bài đăng.'
  },
  {
    q: 'AI để chỗ trống [SĐT shop], [giá]… là sao?',
    a: 'AI không được tự bịa số điện thoại, website, mã giảm giá, giá hay ưu đãi. Hãy điền thông tin thật của bạn vào các chỗ trống trước khi đăng, hoặc ghi sẵn thông tin đó trong yêu cầu gửi AI.'
  },
  {
    q: 'Trả lời bình luận tự động có trả lời bình luận chửi bới không?',
    a: 'Mặc định là không: bình luận tục tĩu hoặc tiêu cực được bỏ qua để bạn tự xử lý (xem ở mục "Cần chủ Page xem"). Bạn có thể đổi sang ẩn bình luận hoặc vẫn trả lời ở mục Trả lời bình luận → Cài đặt.'
  },
  {
    q: 'Làm sao xuất hoặc xóa dữ liệu của tôi?',
    a: 'Vào Cài đặt → Hồ sơ & bảo mật → Dữ liệu của tôi để tải file dữ liệu hoặc xóa vĩnh viễn tài khoản. Bạn cũng có thể gửi yêu cầu theo hướng dẫn ở trang Xóa dữ liệu.'
  }
];

export default function HelpPage() {
  return (
    <MainLayout title="Trợ giúp">
      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-heading"><h2>Bắt đầu trong 3 bước</h2></div>
        <div className="panel-body" style={{ display: 'grid', gap: 10, fontSize: 13.5, lineHeight: 1.6 }}>
          <div><strong>1. Kết nối Facebook</strong> — vào <Link href="/channels">Kênh</Link>, bấm Kết nối Facebook, chọn quyền và chọn Fanpage.</div>
          <div><strong>2. Soạn bài</strong> — tự viết ở <Link href="/post-planner/write">Viết bài</Link>, nhập file Excel, hoặc để <Link href="/ai-studio">AI Studio</Link> gợi ý rồi bạn chỉnh sửa.</div>
          <div><strong>3. Lên lịch &amp; theo dõi</strong> — xem bài ở <Link href="/post-planner/list">Bài đăng</Link> và số liệu ở <Link href="/post-planner/dashboard">Báo cáo</Link>.</div>
        </div>
      </section>

      <section className="panel" style={{ marginBottom: 18 }}>
        <div className="panel-heading"><h2>Câu hỏi thường gặp</h2></div>
        <div className="panel-body" style={{ display: 'grid', gap: 8 }}>
          {FAQ.map((item) => (
            <details key={item.q} style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--ink)' }}>{item.q}</summary>
              <p className="muted" style={{ margin: '8px 0 4px', lineHeight: 1.6, fontSize: 13.5 }}>{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading"><h2>Chính sách</h2></div>
        <div className="panel-body" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Link href="/privacy" className="button button-secondary">Chính sách quyền riêng tư</Link>
          <Link href="/terms" className="button button-secondary">Điều khoản sử dụng</Link>
          <Link href="/data-deletion" className="button button-secondary">Xóa dữ liệu</Link>
        </div>
      </section>
    </MainLayout>
  );
}
