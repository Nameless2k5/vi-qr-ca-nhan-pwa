import QRCode from 'qrcode';
import type { QrCard, VietQrRuntimeOverride } from '../types.ts';
import { isMomoEmvPayload } from './momo.ts';
import { formatVnd, getCardAccentColor, getCardSubtitle, getCardTypeLabel } from './payloads.ts';

export async function renderQrSvg(payload: string): Promise<string> {
  return QRCode.toString(payload, {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export async function exportCardAsPng(
  card: QrCard,
  payload: string,
  override?: VietQrRuntimeOverride
): Promise<Blob> {
  const width = 900;
  const height = 1140;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Không thể tạo canvas xuất ảnh.');

  const accent = getCardAccentColor(card);

  // Outer light background
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, width, height);

  // Main card container
  ctx.save();
  ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
  ctx.shadowBlur = 32;
  ctx.shadowOffsetY = 12;
  drawRoundedRect(ctx, 48, 48, width - 96, height - 96, 40);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.restore();

  // Colored top band
  ctx.save();
  drawRoundedRect(ctx, 48, 48, width - 96, 178, 40);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(48, 48, width - 96, 178);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.arc(width - 100, 70, 140, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  // Square off bottom corners of header band
  ctx.fillStyle = accent;
  ctx.fillRect(48, 176, width - 96, 50);

  // Badge label
  const badgeText = getCardTypeLabel(card.type).toUpperCase();
  ctx.font = '700 22px system-ui, -apple-system, Segoe UI, sans-serif';
  const badgeW = ctx.measureText(badgeText).width + 44;
  drawRoundedRect(ctx, (width - badgeW) / 2, 78, badgeW, 46, 23);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(badgeText, width / 2, 101);

  // Title inside header
  ctx.font = '700 40px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(truncateText(ctx, card.title, width - 160), width / 2, 168);

  // QR Canvas
  const qrSize = 560;
  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, payload, {
    width: qrSize,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });

  // White frame behind QR
  const qrX = (width - qrSize) / 2;
  const qrY = 276;
  drawRoundedRect(ctx, qrX - 24, qrY - 24, qrSize + 48, qrSize + 48, 28);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.drawImage(qrCanvas, qrX, qrY, qrSize, qrSize);

  // Subtitle (safe: does NOT print Wi-Fi password on exported PNG)
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#0f172a';
  ctx.font = '600 32px system-ui, -apple-system, Segoe UI, sans-serif';
  const subtitle = getCardSubtitle(card);
  ctx.fillText(truncateText(ctx, subtitle, width - 160), width / 2, 922);

  // Secondary detail line
  let detailLine = '';
  if (card.type === 'vietqr') {
    const amount = override?.amount !== undefined ? override.amount : card.data.amount;
    const formatted = formatVnd(amount);
    const parts = [card.data.accountName.toUpperCase(), formatted ? `Số tiền: ${formatted}` : ''].filter(Boolean);
    detailLine = parts.join(' • ');
  } else if (card.type === 'momo') {
    if (card.data.mode === 'momo_link') {
      const formatted = formatVnd(override?.amount);
      const parts = [card.data.accountName.toUpperCase(), formatted ? `Số tiền: ${formatted}` : ''].filter(Boolean);
      detailLine =
        parts.join(' • ') ||
        (isMomoEmvPayload(card.data.rawPayload)
          ? 'Quét bằng MoMo hoặc app ngân hàng'
          : 'Quét bằng app MoMo để chuyển tiền');
    } else {
      const amount = override?.amount !== undefined ? override.amount : card.data.amount;
      const formatted = formatVnd(amount);
      const parts = [card.data.accountName.toUpperCase(), formatted ? `Số tiền: ${formatted}` : ''].filter(Boolean);
      detailLine =
        parts.join(' • ') ||
        (card.data.mode === 'momo_vietqr'
          ? 'Quét bằng app ngân hàng / ZaloPay'
          : 'Quét bằng app MoMo để chuyển tiền');
    }
  } else if (card.type === 'wifi') {
    detailLine = card.data.encryption === 'nopass' ? 'Mạng mở — Quét để kết nối' : 'Quét bằng camera để tự kết nối Wi-Fi';
  } else if (card.type === 'vcard') {
    detailLine = [card.data.title, card.data.org].filter(Boolean).join(' — ');
  } else if (card.type === 'social') {
    detailLine = 'Quét để mở liên kết nhanh';
  }

  if (detailLine) {
    ctx.fillStyle = '#475569';
    ctx.font = '500 25px system-ui, -apple-system, Segoe UI, sans-serif';
    ctx.fillText(truncateText(ctx, detailLine, width - 160), width / 2, 972);
  }

  // Footer
  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 22px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('Tạo bằng Ví QR Cá Nhân (Offline QR Wallet)', width / 2, 1044);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Không thể xuất file ảnh PNG.'));
    }, 'image/png');
  });
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 3 && ctx.measureText(`${clipped}…`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}…`;
}
