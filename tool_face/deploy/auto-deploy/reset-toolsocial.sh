#!/usr/bin/env bash
# ==========================================================================================
# XÓA TOÀN BỘ DỮ LIỆU TOOL SOCIAL trên VPS dùng chung để thiết lập lại từ đầu.
# Chỉ đụng tới project Docker "toolsocial" trong /opt/toolsocial — không đụng các site khác trên cùng máy chủ (script kiểm tra chúng trước và sau khi chạy).
#
# Xóa:  mọi tài khoản tool, nick Facebook, Fanpage, Instagram, TikTok, bài đăng & lịch đăng, tin nhắn,
#       AI Bình luận, Kho kiến thức, cài đặt trong tool (Meta App chung, AI, Telegram…),
#       file đã tải lên, hàng đợi Redis.
# Đổi:  SESSION_SECRET mới (mọi phiên đăng nhập cũ hết hiệu lực — ID tài khoản mới sẽ đánh lại từ 1);
#       FACEBOOK_APP_ID / FACEBOOK_APP_SECRET trong .env để trống (cấu hình lại ở Cài đặt → Meta App chung).
# Giữ:  tài khoản admin được tạo lại với mật khẩu ADMIN_PASSWORD trong .env; các khóa khác trong .env;
#       bản sao lưu trước khi xóa ở /opt/toolsocial/reset-backup-<thời gian>/.
#
# Chạy bằng root trên VPS:  bash /root/reset-toolsocial.sh
# ==========================================================================================
set -Eeuo pipefail

APP_DIR=/opt/toolsocial
ENV_FILE=$APP_DIR/.env
STAMP=$(TZ=Asia/Ho_Chi_Minh date +%Y%m%d-%H%M%S)
BACKUP_DIR=$APP_DIR/reset-backup-$STAMP
DISK_MARGIN_MB=2048   # luôn chừa trống ít nhất 2 GB cho các site khác trên máy chủ
GUARD_URLS=""
PUBLIC_URL=""
[ -f "$APP_DIR/.deploy.conf" ] && . "$APP_DIR/.deploy.conf"
COMPOSE=(docker compose --project-directory "$APP_DIR" -f "$APP_DIR/docker-compose.shared.yml")
HOST_PORT=$(grep -E '^HOST_PORT=' "$ENV_FILE" 2>/dev/null | cut -d= -f2 || true)
HOST_PORT=${HOST_PORT:-3100}

say() { echo; echo "== $*"; }
die() { echo "❌ $*" >&2; exit 1; }

# Site khác trên máy chủ phải giữ đúng mã HTTP như trong .deploy.conf
guard_ok() {
  local url want got bad=0
  while read -r url want; do
    [ -z "${url:-}" ] && continue
    got=$(curl -s -o /dev/null -m 25 -w '%{http_code}' "$url" || true)
    if [ "$got" = "$want" ]; then echo "  ✔ $url → $got"; else echo "  ✘ $url → $got (mong đợi $want)"; bad=1; fi
  done <<< "$GUARD_URLS"
  return $bad
}

# ---------- Điều kiện trước khi làm ----------
[ "$(id -u)" -eq 0 ] || die "Hãy chạy bằng root."
[ -f "$ENV_FILE" ] && [ -f "$APP_DIR/docker-compose.shared.yml" ] || die "Không thấy $ENV_FILE hoặc docker-compose.shared.yml."
[ -n "$GUARD_URLS" ] || die "Không đọc được danh sách site khác (GUARD_URLS) trong $APP_DIR/.deploy.conf — dừng để an toàn."
ADMIN_PW=$(grep -E '^ADMIN_PASSWORD=' "$ENV_FILE" | tail -1 | cut -d= -f2- || true)
ADMIN_PW=${ADMIN_PW%\"}; ADMIN_PW=${ADMIN_PW#\"}
[ ${#ADMIN_PW} -ge 8 ] || die "ADMIN_PASSWORD trong .env phải có ít nhất 8 ký tự (admin mới dùng mật khẩu này)."
"${COMPOSE[@]}" ps --status running --services </dev/null | grep -qx server \
  || die "Container server của tool đang không chạy — cần chạy để sao lưu trước khi xóa."
command -v openssl >/dev/null || die "Thiếu openssl để tạo SESSION_SECRET mới."

cat <<EOF

Sẽ XÓA TOÀN BỘ dữ liệu của Tool Social ${PUBLIC_URL}:
  - mọi tài khoản trong tool (admin được tạo lại, mật khẩu = ADMIN_PASSWORD trong .env)
  - nick Facebook, Fanpage, Instagram, TikTok, bài đăng & lịch đăng, tin nhắn, AI Bình luận, Kho kiến thức
  - cài đặt trong tool (Meta App chung, AI, Telegram…), file đã tải lên, hàng đợi Redis
  - để trống FACEBOOK_APP_ID / FACEBOOK_APP_SECRET trong .env, tạo SESSION_SECRET mới
Sao lưu trước khi xóa vào: $BACKUP_DIR
Không đụng tới container hay cấu hình nào ngoài project "toolsocial".

EOF
read -r -p 'Gõ đúng  XOA TOAN BO  để tiếp tục: ' answer
[ "$answer" = "XOA TOAN BO" ] || die "Đã hủy, không thay đổi gì."

# Không cho auto-deploy chạy xen vào giữa (dùng chung khóa với auto-deploy.sh)
exec 9>/run/lock/toolsocial-deploy.lock
flock -w 600 9 || die "Auto-deploy đang chạy quá lâu — thử lại sau vài phút."

say "1/7 Kiểm tra các site khác trước khi làm"
guard_ok || die "Có site khác đang không bình thường — dừng lại, chưa xóa gì."

say "2/7 Sao lưu"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
cp -p "$ENV_FILE" "$BACKUP_DIR/env.before-reset"
"${COMPOSE[@]}" exec -T server node scripts/backup-db.js </dev/null
LATEST=$("${COMPOSE[@]}" exec -T server sh -c 'ls -t /app/data/backups/tool_face-*.sqlite | head -1' </dev/null | tr -d '\r')
[ -n "$LATEST" ] || die "Không tìm thấy bản sao lưu CSDL vừa tạo."
SERVER_CID=$("${COMPOSE[@]}" ps -q server </dev/null)
docker cp "$SERVER_CID:$LATEST" "$BACKUP_DIR/tool_face.sqlite"
echo "  CSDL: $BACKUP_DIR/tool_face.sqlite ($(du -h "$BACKUP_DIR/tool_face.sqlite" | cut -f1))"
UP_MB=$("${COMPOSE[@]}" exec -T server sh -c 'du -sm /app/uploads | cut -f1' </dev/null | tr -d '\r')
FREE_MB=$(df -Pm "$APP_DIR" | awk 'NR==2 {print $4}')
if [ $(( ${UP_MB:-0} + DISK_MARGIN_MB )) -lt "${FREE_MB:-0}" ]; then
  docker cp "$SERVER_CID:/app/uploads" "$BACKUP_DIR/uploads"
  echo "  File tải lên: $BACKUP_DIR/uploads (${UP_MB} MB)"
else
  echo "  ⚠️ File tải lên ${UP_MB} MB, ổ đĩa còn ${FREE_MB} MB — sao lưu sẽ lấn chỗ của site khác nên KHÔNG sao lưu file tải lên."
  read -r -p '  Vẫn xóa file tải lên mà không sao lưu? Gõ  co  để tiếp tục: ' answer
  [ "$answer" = "co" ] || die "Đã dừng. CSDL đã sao lưu ở $BACKUP_DIR, tool vẫn chạy bình thường, chưa xóa gì."
fi

# Từ đây tool tạm dừng; lỗi ở bước nào cũng bật lại tool rồi mới thoát
on_error() {
  echo "❌ Lỗi ở dòng $1. Đang bật lại tool…" >&2
  "${COMPOSE[@]}" up -d --no-build server worker </dev/null || true
  "${COMPOSE[@]}" restart client </dev/null || true
  echo "Dữ liệu trước khi xóa nằm ở $BACKUP_DIR (CSDL + .env cũ). Gửi nội dung lỗi phía trên để được hướng dẫn khôi phục." >&2
}
trap 'on_error $LINENO' ERR

say "3/7 Dừng server và worker của tool"
"${COMPOSE[@]}" stop server worker </dev/null

say "4/7 Xóa CSDL, file tải lên và hàng đợi Redis"
# Giữ /app/data/backups (bản sao lưu hằng ngày, tự xóa sau 14 ngày)
"${COMPOSE[@]}" run --rm --no-deps -T --entrypoint sh server -c '
  find /app/data -mindepth 1 -maxdepth 1 ! -name backups -exec rm -rf {} +
  find /app/uploads -mindepth 1 -delete
  echo "  /app/data còn: $(ls -A /app/data | tr "\n" " ")"
  echo "  /app/uploads còn: $(ls -A /app/uploads | wc -l) mục"' </dev/null
"${COMPOSE[@]}" exec -T redis redis-cli FLUSHALL </dev/null

say "5/7 Tạo SESSION_SECRET mới, để trống Meta App trong .env"
NEW_SECRET=$(openssl rand -hex 32)
sed -i -E "s#^SESSION_SECRET=.*#SESSION_SECRET=$NEW_SECRET#" "$ENV_FILE"
sed -i -E 's#^(FACEBOOK_APP_ID|FACEBOOK_APP_SECRET|FACEBOOK_LOGIN_CONFIG_FULL|FACEBOOK_LOGIN_CONFIG_MINIMAL)=.*#\1=#' "$ENV_FILE"
if ! grep -qx "SESSION_SECRET=$NEW_SECRET" "$ENV_FILE"; then
  echo "❌ Không ghi được SESSION_SECRET mới vào .env (.env cũ: $BACKUP_DIR/env.before-reset)." >&2
  on_error $LINENO
  exit 1
fi

say "6/7 Bật lại tool"
"${COMPOSE[@]}" up -d --no-build server worker </dev/null
# nginx trong container client giữ địa chỉ cũ của server → khởi động lại để khỏi báo 503
"${COMPOSE[@]}" restart client </dev/null
trap - ERR
healthy=0
for _ in $(seq 1 40); do
  if curl -sf -m 5 "http://127.0.0.1:$HOST_PORT/api/health" >/dev/null; then healthy=1; break; fi
  sleep 3
done

say "7/7 Kiểm tra"
[ "$healthy" = 1 ] && echo "  ✔ Tool phản hồi /api/health" || echo "  ✘ Tool chưa phản hồi /api/health — xem: docker compose -p toolsocial logs --tail 80 server"
if [ -n "$PUBLIC_URL" ]; then
  for path in /api/health /login/; do
    echo "  $PUBLIC_URL$path → $(curl -s -o /dev/null -m 20 -w '%{http_code}' "$PUBLIC_URL$path" || true)"
  done
fi
guard_ok && echo "  ✔ Các site khác bình thường" || echo "  ⚠️ CÓ SITE KHÁC KHÁC THƯỜNG — kiểm tra ngay"

cat <<EOF

Xong. Đăng nhập ${PUBLIC_URL:-tool}/login bằng tài khoản  admin  và mật khẩu ADMIN_PASSWORD trong $ENV_FILE,
rồi vào Cài đặt → Meta App chung để thiết lập lại.
Bản sao lưu trước khi xóa: $BACKUP_DIR
Khi chắc chắn không cần nữa:  rm -rf $BACKUP_DIR
EOF
