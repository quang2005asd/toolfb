# Hướng dẫn đưa Tool Social lên VPS

Tài liệu này mô tả đúng cách tool đang chạy trên VPS **dùng chung** với các website khác. Mọi thay đổi trên máy chủ phải tuân thủ quy tắc ở mục 0.

## 0. Quy tắc bắt buộc khi làm việc trên VPS dùng chung

- **Không đụng vào site khác** trên cùng máy chủ. Chỉ thao tác trong `/opt/toolsocial` và project Docker `toolsocial`.
- **Trước và sau mỗi thay đổi**, kiểm tra mã HTTP của các site khác (danh sách ở mục 3.3).
- **Luôn chạy `nginx -t` trước `systemctl reload nginx`.**
- **Không đưa bí mật lên Git.** Repo là công khai: `.env`, khóa AI, App Secret, token không bao giờ được commit.
- **Khi restart server, cũng restart client.** Container client giữ địa chỉ IP cũ của server; nếu không restart sẽ báo lỗi 503 `server_down`.

## 1. Chuẩn bị

| Việc | Ghi chú |
|---|---|
| VPS Ubuntu 24.04, có Docker và Docker Compose | Cần tối thiểu 4 GB RAM (kèm swap khi build) |
| Nginx trên máy chủ (đã phục vụ các site khác) | Tool KHÔNG dùng Caddy, không chiếm cổng 80/443 |
| Tên miền có bản ghi A trỏ về IP VPS | Ví dụ `toolsocial.store` và `www.toolsocial.store` |
| Certbot (Let's Encrypt, chế độ webroot) | Thư mục xác thực: `/var/www/letsencrypt` |

## 2. Cấu trúc trên máy chủ

```
/opt/toolsocial/
├── repo/                      # bản clone của GitHub (nhánh main), dùng cho tự động deploy
├── bin/auto-deploy.sh         # script tự động deploy
├── .env                       # cấu hình thật (KHÔNG đưa lên Git)
├── .deploy.conf               # danh sách site cần bảo vệ (KHÔNG đưa lên Git)
├── docker-compose.shared.yml  # file compose đang dùng
├── deploy/nginx/              # cấu hình nginx
└── .deployed-commit           # commit đã deploy thành công
```

Nhật ký tự động deploy: `/var/log/toolsocial-deploy.log`.

## 3. Lần đầu cài đặt

### 3.1. Đưa code và tạo file cấu hình

```bash
mkdir -p /opt/toolsocial && cd /opt/toolsocial
git clone https://github.com/quang2005asd/toolfb.git repo
cp -r repo/tool_face/. /opt/toolsocial/          # lần đầu: sao chép toàn bộ tool_face
mkdir -p bin && cp deploy/auto-deploy/auto-deploy.sh bin/ && chmod +x bin/auto-deploy.sh
cp .env.production.example .env                  # rồi điền giá trị thật (xem 3.2)
```

Tạo các giá trị bí mật:

```bash
openssl rand -hex 32   # dùng cho SESSION_SECRET (chỉ đặt MỘT LẦN, không đổi sau khi đã kết nối Fanpage)
openssl rand -hex 16   # dùng cho MESSENGER_VERIFY_TOKEN
```

### 3.2. Điền file `.env`

Các biến bắt buộc:

| Biến | Ý nghĩa |
|---|---|
| `DOMAIN` | Tên miền, không có `https://` và không có `/` ở cuối |
| `SESSION_SECRET` | Khóa ký phiên đăng nhập và mã hóa token Facebook. Tối thiểu 32 ký tự |
| `ADMIN_PASSWORD` | Mật khẩu tài khoản admin (tối thiểu 8 ký tự). Đổi ngay sau lần đăng nhập đầu tiên |
| `MESSENGER_VERIFY_TOKEN` | Chuỗi tự đặt, nhập giống hệt vào Meta App → Webhooks |
| `PUBLIC_CONTACT_EMAIL` | Email liên hệ hiển thị trên trang Chính sách |

Các biến tùy chọn (để trống nếu không dùng): `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` (app chung, xem mục 5), `FACEBOOK_LOGIN_CONFIG_FULL` và `FACEBOOK_LOGIN_CONFIG_MINIMAL` (Configuration ID), `GEMINI_API_KEYS`, `GROQ_API_KEYS`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `APPS_SCRIPT_URL`.

> **Quan trọng:** giữ `FACEBOOK_LOGIN_SCOPES` để trống. Đặt danh sách rút gọn sẽ làm mất quyền tin nhắn và webhook.

Các khóa AI cũng có thể nhập trong **Cài đặt → Cấu hình AI Studio** của tool. Khóa nhập ở đó được lưu mã hóa.

### 3.3. Danh sách site khác cần bảo vệ

Tạo `/opt/toolsocial/.deploy.conf` từ `deploy.conf.example`. Mỗi dòng là một địa chỉ kèm mã HTTP mong đợi. Ví dụ (thay bằng các site thật trên máy chủ):

```
PUBLIC_URL=https://toolsocial.store
GUARD_URLS="https://site-khac-1.example 200
https://www.site-khac-1.example 301
http://site-khac-1.example 301"
```

Ghi **mã HTTP hiện tại** của từng site (kiểm tra bằng `curl -s -o /dev/null -w "%{http_code}" <URL>`), không phải mã "đúng về lý thuyết". Nếu một site đổi mã, tự động deploy sẽ bị hoãn (trước deploy) hoặc tự quay về bản cũ (sau deploy). Nếu đổi có chủ ý, cập nhật lại dòng tương ứng.

### 3.4. Chạy tool lần đầu

```bash
cd /opt/toolsocial
docker compose -f docker-compose.shared.yml up -d --build
docker compose -f docker-compose.shared.yml ps
curl -s http://127.0.0.1:3100/api/health    # phải trả về ok
```

Cổng `HOST_PORT` mặc định là `3100`, chỉ lắng nghe trên `127.0.0.1`. Build lần đầu mất 5–10 phút vì image server có Chromium (dùng cho đăng TikTok). Client cần khoảng 2 GB RAM khi build; nếu thiếu RAM, thêm swap trước.

### 3.5. Nginx và HTTPS

1. Sao chép `deploy/nginx/toolsocial.http.conf` vào `/etc/nginx/sites-available/toolsocial.conf` (giai đoạn 1: chỉ HTTP, để xin chứng chỉ).
2. Bật site và kiểm tra:
   ```bash
   ln -s /etc/nginx/sites-available/toolsocial.conf /etc/nginx/sites-enabled/
   nginx -t && systemctl reload nginx
   ```
3. Xin chứng chỉ:
   ```bash
   certbot certonly --webroot -w /var/www/letsencrypt -d toolsocial.store -d www.toolsocial.store \
     --deploy-hook "nginx -t && systemctl reload nginx"
   ```
4. Thay bằng `deploy/nginx/toolsocial.conf` (giai đoạn 2: HTTPS), kiểm tra `nginx -t` rồi reload.

Sau khi xong, kiểm tra: `https://<tên-miền>/api/health`, `/privacy/`, `/login/` đều trả về 200, và các site khác vẫn đúng mã như mục 3.3.

## 4. Tự động deploy khi có commit mới trên `main`

Timer systemd kiểm tra GitHub mỗi 3 phút. Khi có commit mới, script chạy các bước sau:

1. Kiểm tra không có dấu xung đột còn sót trong mã.
2. Build image (giới hạn 2 CPU và 3 GB RAM để không ảnh hưởng site khác).
3. Kiểm tra cú pháp JavaScript.
4. Kiểm tra các site khác (mục 3.3). Nếu lệch, **hoãn deploy** và thử lại sau.
5. Sao lưu CSDL.
6. Chạy bản mới, rồi kiểm tra `/api/health` và các site khác.

Nếu lỗi ở bước 6, script **tự quay về bản trước** và đánh dấu commit lỗi trong `.failed-commit`. Script không thử lại commit đó cho đến khi bạn xóa file này.

Cài đặt:

```bash
cp /opt/toolsocial/deploy/auto-deploy/toolsocial-deploy.service /etc/systemd/system/
cp /opt/toolsocial/deploy/auto-deploy/toolsocial-deploy.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now toolsocial-deploy.timer
```

Lệnh thường dùng:

```bash
tail -f /var/log/toolsocial-deploy.log          # xem nhật ký deploy
systemctl list-timers toolsocial-deploy.timer   # lần kiểm tra kế tiếp
/opt/toolsocial/bin/auto-deploy.sh --build-only # build thử commit mới nhất, không deploy
systemctl stop toolsocial-deploy.timer          # tạm dừng tự động deploy
systemctl start toolsocial-deploy.timer         # bật lại
rm /opt/toolsocial/.failed-commit               # cho phép thử lại commit đã bị đánh dấu lỗi
```

Sau mỗi lần deploy, kiểm tra `cat /opt/toolsocial/.deployed-commit` xem đã đúng commit mới nhất chưa.

## 5. Kết nối Facebook sau khi tool chạy

Tool dùng **một Meta App chung** cho mọi người dùng. Admin chỉ cần làm một lần:

1. Đăng nhập tool bằng tài khoản admin.
2. Vào **Cài đặt → Meta App chung**, nhập App ID và App Secret của app. App Secret được lưu mã hóa.
3. Làm theo `deploy/META-APP-REVIEW.md` để cấu hình app trên developers.facebook.com (miền, URL chính sách, webhook, quyền).
4. Người dùng vào **Kênh → Kết nối Facebook** và làm theo hướng dẫn trên màn hình.

Trong thời gian app chưa được Meta duyệt, chỉ những tài khoản có vai trò trong app (quản trị viên, nhà phát triển, người thử nghiệm) đăng nhập được. Xem `META-APP-REVIEW.md` để biết trạng thái duyệt quyền.

## 6. Sao lưu và khôi phục

### 6.1. Sao lưu tự động hằng ngày

Tạo `/etc/cron.d/toolsocial-backup`:

```
0 3 * * * root cd /opt/toolsocial && docker compose -f docker-compose.shared.yml exec -T server node scripts/backup-db.js </dev/null >> /var/log/toolsocial-backup.log 2>&1
```

Bản sao nằm trong volume `server_data` tại `/app/data/backups`. Script giữ bản sao trong `BACKUP_KEEP_DAYS` ngày (mặc định 14).

Lưu ý: `</dev/null` bắt buộc khi chạy `docker compose exec` trong script không tương tác. Nếu thiếu, lệnh có thể nuốt phần còn lại của script.

### 6.2. Sao chép bản sao lưu về máy

```bash
docker compose -f docker-compose.shared.yml cp server:/app/data/backups ./backups
```

Trên Windows: `scp -r root@IP_VPS:/opt/toolsocial/backups D:\SaoLuu\`.

### 6.3. Khôi phục CSDL

```bash
cd /opt/toolsocial
docker compose -f docker-compose.shared.yml stop server worker
docker compose -f docker-compose.shared.yml cp <file-sao-luu>.sqlite server:/app/data/tool_face.sqlite
docker compose -f docker-compose.shared.yml start server worker
docker compose -f docker-compose.shared.yml restart client
```

## 7. Đặt lại toàn bộ dữ liệu (chỉ khi cần thiết)

Script `deploy/auto-deploy/reset-toolsocial.sh` xóa dữ liệu tool, sao lưu trước, đổi `SESSION_SECRET`, và để trống Meta App trong `.env`. Chạy trên VPS bằng root:

```bash
scp deploy/auto-deploy/reset-toolsocial.sh root@IP_VPS:/root/
bash /root/reset-toolsocial.sh
```

Script yêu cầu gõ đúng `XOA TOAN BO` để xác nhận. Không đụng đến các site khác. Sau khi chạy, đăng nhập lại bằng `admin` và mật khẩu `ADMIN_PASSWORD`, rồi nhập lại Meta App chung.

## 8. Sự cố thường gặp

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
|---|---|---|
| Deploy bị hoãn, nhật ký ghi "Site khác đang khác bình thường" | Một site khác trả về mã khác với `.deploy.conf` | Kiểm tra site đó với `curl -sI <URL>`. Nếu đổi có chủ ý, cập nhật `.deploy.conf` |
| Trang báo "máy chủ API đang tắt" (503 `server_down`) | Container client giữ IP cũ của server | `docker compose -f docker-compose.shared.yml restart client` |
| Certbot không xin được chứng chỉ | Bản ghi A chưa trỏ đúng IP, hoặc cổng 80 bị chặn | Kiểm tra DNS và `ufw status` |
| Build bị `Killed` | Thiếu RAM | Thêm swap 2 GB rồi build lại |
| Tool báo thiếu biến khi khởi động | `.env` thiếu biến bắt buộc | Đối chiếu với mục 3.2 |
| Fanpage báo "token không giải mã được" | `SESSION_SECRET` đã đổi | Khôi phục đúng khóa cũ, hoặc kết nối lại Facebook trong tool |
| Tin nhắn không tự về | Fanpage thiếu quyền tin nhắn | Xem `META-APP-REVIEW.md` và kết nối lại Facebook |

Xem log khi có sự cố:

```bash
docker compose -f docker-compose.shared.yml logs --tail 100 server
docker compose -f docker-compose.shared.yml logs --tail 100 worker
tail -60 /var/log/toolsocial-deploy.log
```
