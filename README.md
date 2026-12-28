# Ví QR Cá Nhân — Offline QR Wallet PWA

Ứng dụng web cài đặt được (PWA) giúp lưu sẵn và trình chiếu siêu nhanh các mã QR thường dùng (**VietQR nhận tiền**, **Wi-Fi nhà**, **Danh thiếp vCard 3.0**, **Zalo / Facebook / MXH**, **Mã tùy chỉnh**). Hoạt động **100% offline** trên trình duyệt và hỗ trợ **đồng bộ đa thiết bị** qua **Cloudflare Workers + D1** không cần đăng nhập tài khoản.

## Tính năng nổi bật

- **VietQR chuẩn EMVCo / Napas**: danh sách 40 ngân hàng VN kèm mã BIN 6 số (hoặc nhập BIN tùy chỉnh), tính CRC-16/CCITT-FALSE chuẩn, đổi nhanh số tiền (`50k`, `100k`, `200k`, `500k`) và nội dung không dấu ngay khi trình chiếu.
- **Wi-Fi QR tự kết nối**: hỗ trợ WPA/WPA2/WPA3, WEP, mạng mở (`nopass`) và mạng ẩn (`H:true`). Ẩn mật khẩu mặc định trong chế độ trình chiếu (không in mật khẩu lên ảnh PNG xuất ra).
- **Danh thiếp vCard 3.0 & Link MXH**: tự chuẩn hóa số Zalo, Facebook, Messenger, Instagram, TikTok, Telegram, LinkedIn, YouTube, Website.
- **Trình chiếu siêu nhanh & Tăng sáng**: nền mã QR luôn là trắng tinh (`#FFFFFF`) ngay cả ở Dark Mode; chế độ **Tăng sáng** giữ sáng màn hình (`WakeLock`), hỗ trợ vuốt trái/phải đổi mã, xuất ảnh PNG chất lượng cao.
- **Offline-first + Đồng bộ Cloudflare D1**:
  - Service Worker (`public/sw.js`) lưu sẵn app shell để mở tức thì khi mất mạng (bỏ qua `/api/*` để phát hiện trạng thái mạng thật).
  - Đồng bộ đa thiết bị bằng **Mã đồng bộ (Bearer Sync Key)** hoặc **quét QR ghép máy** trong mục Cài đặt.
  - Máy chủ Cloudflare Worker chỉ lưu **SHA-256 hash** của Mã đồng bộ làm `workspace_id` — không lưu key gốc.
  - Hợp nhất xung đột **Last-Write-Wins (LWW)** kết hợp **soft-delete tombstone (`deleted_at`)** và đồng bộ delta (`since`).
- **Sao lưu JSON**: xuất / nhập (gộp thêm hoặc thay thế) dữ liệu ngay trên máy.

## Kiến trúc & Cơ sở dữ liệu D1

- **Database**: `vi-qr-wallet-db` (`03c18794-3e15-4c8e-93c0-054051388707`)
- **Schema** ([migrations/0001_init.sql](./migrations/0001_init.sql)):
  - `sync_workspaces (id, created_at, updated_at)`
  - `qr_cards (id, workspace_id, type, title, pinned, sort_order, accent_color, data_json, created_at, updated_at, deleted_at)` với khóa chính ghép `(workspace_id, id)`
- **Worker API** ([worker/index.ts](./worker/index.ts)):
  - `GET /api/health` — kiểm tra kết nối D1
  - `GET /api/sync?since=<ms>` — tải thay đổi delta của workspace
  - `POST /api/sync` — đẩy thay đổi local (LWW upsert qua `env.DB.batch`) và nhận delta mới nhất
  - `DELETE /api/sync/workspace` — xóa bản sao dữ liệu trên Cloud D1

## Phát triển & Triển khai

```powershell
# Cài đặt thư viện
npm install

# Chạy migration D1 local
npm run db:migrate:local

# Chạy dev full-stack (Vite + Worker + D1 local)
npm run dev

# Kiểm tra TypeScript (client + worker) & unit tests
npm run typecheck
npm test

# Build bản production (Cloudflare / Vercel)
npm run build
npm run build:vercel

# Triển khai lên Cloudflare Workers (yêu cầu đăng nhập `cf auth login`)
npm run db:migrate:remote
npm run deploy
```

## Cấu trúc thư mục

```text
├── cloudflare.config.ts     # Cấu hình Cloudflare Worker + D1 binding (cf CLI)
├── migrations/
│   └── 0001_init.sql        # Schema SQLite D1 (sync_workspaces, qr_cards)
├── public/
│   ├── icons/               # Bộ icon SVG & PNG PWA (192, 512, maskable, apple)
│   ├── manifest.webmanifest # PWA manifest + shortcuts
│   └── sw.js                # Service Worker offline-first (bỏ qua /api/*)
├── scripts/
│   └── generate-icons.mjs   # Script Node thuần sinh icon PNG
├── src/
│   ├── data/banks.ts        # Danh sách 40 ngân hàng VN + Napas BIN
│   ├── lib/
│   │   ├── icons.ts         # Inline SVG icons
│   │   ├── payloads.ts      # Builder Wi-Fi, vCard 3.0, MXH
│   │   ├── qrRender.ts      # Render QR SVG & xuất PNG canvas
│   │   ├── storage.ts       # Lưu localStorage + export/import JSON
│   │   ├── sync.ts          # LWW merge, tombstone, outbox & sync key
│   │   ├── syncClient.ts    # Client đồng bộ nền (debounce, retry, online)
│   │   └── vietqr.ts        # EMVCo TLV & CRC-16/CCITT-FALSE
│   ├── styles/main.css      # Giao diện Light/Dark mobile-first
│   ├── main.ts              # Điều khiển UI & modal trình chiếu/cài đặt
│   └── types.ts             # Định nghĩa TypeScript
├── tests/
│   ├── payloads.test.ts     # Unit test CRC-16, VietQR, Wi-Fi, vCard, MXH
│   └── sync.test.ts         # Unit test LWW sync, tombstone & outbox
└── worker/
    └── index.ts             # Cloudflare Worker Sync API + static assets fallback
```
