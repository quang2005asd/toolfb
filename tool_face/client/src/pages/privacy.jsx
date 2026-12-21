import LegalPage from '../components/legal/LegalPage';

const CONTENT = {
  vi: {
    title: 'Chính sách quyền riêng tư',
    intro: '{appName} ("Dịch vụ") do {operator} vận hành tại {siteUrl}. Dịch vụ giúp người quản lý Fanpage Facebook và tài khoản Instagram chuyên nghiệp lên lịch đăng bài, xem và trả lời tin nhắn của khách hàng. Chính sách này giải thích dữ liệu nào được thu thập, dùng để làm gì, chia sẻ với ai và cách bạn yêu cầu xóa.',
    sections: [
      {
        h: '1. Dữ liệu chúng tôi thu thập',
        ul: [
          'Tài khoản Dịch vụ: tên đăng nhập, Gmail, mật khẩu (chỉ lưu dạng băm, không lưu bản gốc), vai trò và thời điểm đăng nhập.',
          'Nhật ký đăng ký / đăng nhập: mỗi lần đăng ký hoặc đăng nhập (thành công hay thất bại), Dịch vụ ghi lại tên đăng nhập, Gmail, vai trò, thời điểm, kết quả và mã lỗi nếu có, để phát hiện truy cập bất thường. Nhật ký không chứa mật khẩu.',
          'Kết nối Facebook / Instagram (khi bạn đăng nhập Facebook và cấp quyền): ID, tên và ảnh đại diện tài khoản Facebook; ID, tên và mã truy cập (access token) của các Fanpage bạn quản lý; thông tin tài khoản Instagram chuyên nghiệp liên kết với Fanpage (ID, tên người dùng, ảnh đại diện, số người theo dõi). Mã truy cập được mã hóa AES-256-GCM trước khi lưu.',
          'Nội dung bạn tạo: bài viết, lịch đăng, ảnh / video tải lên, bình luận bổ sung của Page, bản nháp và yêu cầu gửi cho trợ lý AI.',
          'Tin nhắn: hội thoại Messenger và Instagram Direct của Fanpage / tài khoản Instagram bạn kết nối (tên và ID người gửi do Meta cung cấp, nội dung, tệp đính kèm, thời gian) để hiển thị hộp thư, trả lời và trả lời tự động.',
          'Bình luận trên Fanpage (khi bạn bật AI Bình luận): nội dung bình luận, tên và ID người bình luận do Meta cung cấp, và câu trả lời Dịch vụ đã gửi. Dịch vụ tự lập hồ sơ khách hàng riêng cho từng Fanpage gồm tên, ID, số lần bình luận, cảm xúc của bình luận gần nhất và số điện thoại nếu khách tự ghi trong bình luận, để chủ Page chăm sóc khách. Chủ Page sửa hoặc xóa được từng hồ sơ.',
          'Bài từ nhóm Facebook do bạn tự nhập bằng file Excel / CSV (mục Khách tiềm năng): tên hoặc ID nhóm, nội dung bài, link bài và thời gian đăng. Dịch vụ không lưu link hồ sơ cá nhân của người đăng, không tự truy cập hay bình luận vào nhóm.',
          'TikTok (tính năng thử nghiệm, chỉ khi bạn tự liên kết): cookie phiên đăng nhập TikTok bạn dán vào, tên hiển thị và ảnh đại diện tài khoản TikTok. Cookie được mã hóa AES-256-GCM trước khi lưu, mã phiên chỉ lưu dạng băm. Dịch vụ dùng cookie này để mở trình duyệt tự động và đăng video bạn đã hẹn; cách đăng này không dùng API chính thức của TikTok và có thể bị quản trị viên tạm dừng.',
          'Kỹ thuật: cookie phiên đăng nhập bắt buộc. Dịch vụ không dùng cookie quảng cáo hay công cụ theo dõi của bên thứ ba.'
        ]
      },
      {
        h: '2. Mục đích sử dụng',
        p: ['Dữ liệu chỉ được dùng để cung cấp các tính năng bạn yêu cầu:'],
        ul: [
          'Đăng và hẹn giờ bài viết, bình luận lên Fanpage của bạn.',
          'Hiển thị tin nhắn của khách trong hộp thư, gửi câu trả lời của bạn và trả lời tự động theo cài đặt bạn bật.',
          'Trả lời bình luận theo mẫu hoặc AI bạn bật, giúp chủ Page theo dõi khách hàng và khách tiềm năng của chính Fanpage đó.',
          'Gửi cảnh báo Telegram (nếu quản trị viên bật) khi bài đăng lỗi, đăng thành công hoặc token Fanpage hết hạn.',
          'Thống kê hoạt động đăng bài, bảo mật tài khoản và hỗ trợ kỹ thuật.'
        ]
      },
      {
        h: '3. Những điều chúng tôi không làm',
        ul: [
          'Không bán, cho thuê hay trao đổi dữ liệu cá nhân.',
          'Không dùng dữ liệu nhận từ Meta cho quảng cáo hoặc huấn luyện mô hình AI. Hồ sơ khách hàng chỉ dùng trong chính Fanpage đã tạo ra nó, không chia sẻ cho Fanpage hay bên nào khác.',
          'Không gửi tin nhắn cho khách hàng ngoài những tin bạn gửi hoặc trả lời tự động bạn đã bật, và luôn tuân thủ chính sách nhắn tin của Meta (khung 24 giờ).'
        ]
      },
      {
        h: '4. Chia sẻ dữ liệu',
        ul: [
          'Meta Platforms (Facebook / Instagram Graph API): để đăng bài, đọc và gửi tin nhắn theo yêu cầu của bạn.',
          'Nhà cung cấp AI do quản trị viên cấu hình (ví dụ Google Gemini, Groq) và dịch vụ tạo ảnh Pollinations.ai: chỉ khi bạn dùng tính năng AI. Dịch vụ gửi nội dung yêu cầu viết bài hoặc mô tả ảnh, và với trả lời tự động bằng AI là nội dung tin nhắn / bình luận của khách, để tạo câu trả lời. Không gửi mã truy cập, cookie hay mật khẩu.',
          'TikTok: chỉ khi bạn liên kết tài khoản TikTok — video và nội dung bài bạn hẹn đăng.',
          'Telegram: nếu quản trị viên bật cảnh báo, Dịch vụ gửi tên Fanpage, mã bài, trạng thái, link bài và lý do lỗi tới nhóm / bot Telegram do quản trị viên cấu hình. Không gửi nội dung tin nhắn hay bình luận của khách.',
          'Google (Google Sheets qua Google Apps Script): nơi lưu nhật ký đăng ký / đăng nhập nêu ở mục 1; chỉ quản trị viên Dịch vụ xem được.',
          'Nhà cung cấp máy chủ lưu trữ Dịch vụ.',
          'Cơ quan nhà nước có thẩm quyền khi pháp luật yêu cầu.'
        ]
      },
      {
        h: '5. Lưu trữ và bảo mật',
        ul: [
          'Kết nối HTTPS; mã truy cập được mã hóa; mật khẩu được băm; phân quyền Quản trị viên / Quản lý / Thành viên.',
          'Dữ liệu được giữ khi tài khoản còn hoạt động hoặc Fanpage còn kết nối. Khi bạn gỡ kết nối hoặc yêu cầu xóa, dữ liệu liên quan bị xóa trong tối đa 30 ngày; bản sao lưu tự xóa sau 30 ngày.',
          'Tin nhắn, bình luận, hồ sơ khách hàng và bài nhập từ nhóm của một Fanpage bị xóa khi Fanpage đó không còn tài khoản nào kết nối với Dịch vụ.',
          'Khi bạn tự xóa tài khoản (Cài đặt → Dữ liệu của tôi), tài khoản, bài đăng, bản nháp AI, kết nối Facebook và TikTok của bạn bị xóa ngay; dữ liệu của Fanpage còn người khác cùng quản lý được giữ cho tới khi không còn ai kết nối.'
        ]
      },
      {
        h: '6. Quyền của bạn',
        ul: [
          'Xem, sửa, tải về (Cài đặt → Dữ liệu của tôi) hoặc xóa dữ liệu của bạn; gỡ kết nối Fanpage, tài khoản Facebook hoặc TikTok ngay trong trang Kênh.',
          'Khách hàng của Fanpage muốn xóa hồ sơ hoặc số điện thoại của mình có thể liên hệ chủ Fanpage hoặc chúng tôi qua email bên dưới.',
          'Thu hồi quyền của Dịch vụ bất cứ lúc nào trong cài đặt Facebook. Hướng dẫn chi tiết ở trang Xóa dữ liệu.'
        ]
      },
      {
        h: '7. Trẻ em',
        p: ['Dịch vụ dành cho người quản lý Fanpage và doanh nghiệp, không dành cho người dưới 18 tuổi.']
      },
      {
        h: '8. Thay đổi chính sách',
        p: ['Khi chính sách thay đổi, ngày cập nhật ở đầu trang sẽ thay đổi và thay đổi quan trọng sẽ được thông báo trong Dịch vụ.']
      }
    ]
  },
  en: {
    title: 'Privacy Policy',
    intro: '{appName} (the "Service") is operated by {operator} at {siteUrl}. The Service helps people who manage Facebook Pages and Instagram professional accounts schedule posts and read and reply to customer messages. This policy explains what data we collect, why, who we share it with and how to request deletion.',
    sections: [
      {
        h: '1. Data we collect',
        ul: [
          'Service account: username, email, password (stored only as a salted hash), role and sign-in time.',
          'Sign-up / sign-in log: for every sign-up or sign-in attempt (successful or not), the Service records the username, email, role, time, result and error code if any, to detect unusual access. The log never contains passwords.',
          'Facebook / Instagram connection (when you log in with Facebook and grant permissions): your Facebook user ID, name and profile picture; the IDs, names and access tokens of the Pages you manage; details of the Instagram professional account linked to each Page (ID, username, profile picture, follower counts). Access tokens are encrypted with AES-256-GCM before storage.',
          'Content you create: posts, schedules, uploaded images and videos, the Page\'s follow-up comments, drafts and prompts sent to the AI assistant.',
          'Messages: Messenger and Instagram Direct conversations of the Pages and Instagram accounts you connect (sender name and ID provided by Meta, message text, attachments, timestamps), used to show the inbox, send your replies and send auto-replies.',
          'Page comments (when you turn on AI Comments): comment text, the commenter\'s name and ID provided by Meta, and the replies the Service sent. The Service builds a customer record per Page with the name, ID, number of comments, sentiment of the latest comment and a phone number if the customer wrote one in a comment, so the Page owner can follow up. Page owners can edit or delete each record.',
          'Facebook group posts that you import yourself from an Excel / CSV file (Leads section): group name or ID, post text, post link and posting time. The Service does not store links to the authors\' personal profiles and never visits or comments in groups on its own.',
          'TikTok (experimental, only if you link an account yourself): the TikTok session cookie you paste, plus the TikTok display name and profile picture. Cookies are encrypted with AES-256-GCM before storage and the session ID is stored only as a hash. The Service uses the cookie to open an automated browser and publish the videos you scheduled; this does not use TikTok\'s official API and may be paused by the administrator.',
          'Technical: a required session cookie. The Service uses no advertising cookies or third-party trackers.'
        ]
      },
      {
        h: '2. How we use data',
        p: ['Data is used only to provide the features you request:'],
        ul: [
          'Publishing and scheduling posts and comments on your Pages.',
          'Showing customer messages in the inbox, sending your replies and sending auto-replies according to the settings you enable.',
          'Replying to comments with the templates or AI you enable, and helping the Page owner keep track of that Page\'s customers and leads.',
          'Sending Telegram alerts (if the administrator enables them) when a post fails, is published, or a Page token expires.',
          'Posting statistics, account security and technical support.'
        ]
      },
      {
        h: '3. What we never do',
        ul: [
          'We do not sell, rent or trade personal data.',
          'We do not use data received from Meta for advertising or for training AI models. Customer records are used only within the Page that created them and are never shared with other Pages or third parties.',
          'We do not message customers except for replies you send or auto-replies you enable, always within Meta messaging policies (24-hour window).'
        ]
      },
      {
        h: '4. Sharing',
        ul: [
          'Meta Platforms (Facebook / Instagram Graph API): to publish posts and read and send messages on your behalf.',
          'The AI provider configured by the administrator (for example Google Gemini or Groq) and the Pollinations.ai image service: only when you use AI features. The Service sends your writing prompt or image description and, for AI auto-replies, the customer\'s message or comment text in order to generate a reply. Access tokens, cookies and passwords are never sent.',
          'TikTok: only if you link a TikTok account — the videos and captions you schedule.',
          'Telegram: if the administrator enables alerts, the Service sends the Page name, post number, status, post link and error reason to the Telegram group / bot configured by the administrator. Customer messages and comments are never sent.',
          'Google (Google Sheets via Google Apps Script): stores the sign-up / sign-in log described in section 1; only Service administrators can view it.',
          'The hosting provider that runs the Service.',
          'Competent authorities when required by law.'
        ]
      },
      {
        h: '5. Retention and security',
        ul: [
          'HTTPS connections, encrypted access tokens, hashed passwords and role-based access (Admin / Manager / Member).',
          'Data is kept while your account is active or the Page stays connected. When you disconnect or request deletion, related data is deleted within 30 days; backups expire after 30 days.',
          'Messages, comments, customer records and imported group posts of a Page are deleted once no account is connected to that Page any more.',
          'When you delete your account (Settings → My data), your account, posts, AI drafts and Facebook and TikTok connections are deleted immediately; data of Pages still managed by other people is kept until nobody is connected to them.'
        ]
      },
      {
        h: '6. Your rights',
        ul: [
          'Access, correct, download (Settings → My data) or delete your data; disconnect Pages, Facebook accounts or TikTok accounts at any time on the Channels page.',
          'Customers of a Page who want their record or phone number removed can contact the Page owner or us at the email below.',
          'Revoke the Service\'s permissions at any time in your Facebook settings. See the Data Deletion page for step-by-step instructions.'
        ]
      },
      {
        h: '7. Children',
        p: ['The Service is intended for Page managers and businesses and is not directed to anyone under 18.']
      },
      {
        h: '8. Changes',
        p: ['When this policy changes, the date at the top of the page is updated and significant changes are announced inside the Service.']
      }
    ]
  }
};

export default function PrivacyPage() {
  return <LegalPage path="/privacy" content={CONTENT} />;
}
