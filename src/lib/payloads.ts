import type {
  QrCard,
  QrCardType,
  SocialPlatform,
  VCardData,
  VietQrRuntimeOverride,
  WifiData,
} from '../types.ts';
import {
  MOMO_ACCENT_COLOR,
  buildMomoPayload,
  formatMomoPhone,
  isMomoEmvPayload,
  isMomoP2pPayload,
} from './momo.ts';
import { buildVietQrPayload, sanitizeAmount } from './vietqr.ts';

export interface SocialPlatformMeta {
  id: SocialPlatform;
  label: string;
  placeholder: string;
  hint: string;
  color: string;
  prefix: string;
}

export const SOCIAL_PLATFORMS: readonly SocialPlatformMeta[] = [
  { id: 'zalo', label: 'Zalo', placeholder: '0901234567 hoặc link Zalo', hint: 'Nhập số điện thoại Zalo hoặc URL đầy đủ', color: '#0068ff', prefix: 'https://zalo.me/' },
  { id: 'facebook', label: 'Facebook', placeholder: 'username hoặc profile URL', hint: 'VD: nguyenvanan hoặc https://facebook.com/...', color: '#1877f2', prefix: 'https://facebook.com/' },
  { id: 'messenger', label: 'Messenger', placeholder: 'username Messenger', hint: 'VD: nguyenvanan', color: '#0084ff', prefix: 'https://m.me/' },
  { id: 'instagram', label: 'Instagram', placeholder: '@username', hint: 'VD: @nguyenvanan', color: '#e1306c', prefix: 'https://instagram.com/' },
  { id: 'tiktok', label: 'TikTok', placeholder: '@username', hint: 'VD: @nguyenvanan', color: '#111827', prefix: 'https://tiktok.com/@' },
  { id: 'telegram', label: 'Telegram', placeholder: '@username', hint: 'VD: @nguyenvanan', color: '#229ed9', prefix: 'https://t.me/' },
  { id: 'linkedin', label: 'LinkedIn', placeholder: 'username', hint: 'VD: nguyenvanan', color: '#0a66c2', prefix: 'https://linkedin.com/in/' },
  { id: 'youtube', label: 'YouTube', placeholder: '@channel', hint: 'VD: @mychannel', color: '#ff0000', prefix: 'https://youtube.com/@' },
  { id: 'website', label: 'Website', placeholder: 'example.com', hint: 'VD: portfolio.example.com', color: '#0f766e', prefix: 'https://' },
];

export function getSocialPlatformMeta(platform: SocialPlatform): SocialPlatformMeta {
  return SOCIAL_PLATFORMS.find((p) => p.id === platform) ?? SOCIAL_PLATFORMS[0];
}

export function getCardTypeLabel(type: QrCardType): string {
  switch (type) {
    case 'vietqr':
      return 'VietQR';
    case 'momo':
      return 'MoMo';
    case 'wifi':
      return 'Wi-Fi';
    case 'vcard':
      return 'Danh thiếp';
    case 'social':
      return 'Zalo / MXH';
    case 'custom':
      return 'Khác';
  }
}

export function getCardAccentColor(card: QrCard): string {
  if (card.accentColor) return card.accentColor;
  switch (card.type) {
    case 'vietqr':
      return '#0f766e';
    case 'momo':
      return MOMO_ACCENT_COLOR;
    case 'wifi':
      return '#0284c7';
    case 'vcard':
      return '#4f46e5';
    case 'social':
      return getSocialPlatformMeta(card.data.platform).color;
    case 'custom':
      return '#64748b';
  }
}

export function escapeWifiField(value: string): string {
  return value.replace(/([\\;,:"])/g, '\\$1');
}

export function buildWifiPayload(data: WifiData): string {
  const ssid = data.ssid.trim();
  if (!ssid) {
    throw new Error('Vui lòng nhập tên mạng Wi-Fi (SSID).');
  }
  const enc = data.encryption === 'WEP' || data.encryption === 'nopass' ? data.encryption : 'WPA';
  const parts = [`T:${enc}`, `S:${escapeWifiField(ssid)}`];
  if (enc !== 'nopass') {
    parts.push(`P:${escapeWifiField(data.password)}`);
  }
  if (data.hidden) {
    parts.push('H:true');
  }
  return `WIFI:${parts.join(';')};;`;
}

export function escapeVCardField(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function buildVCardPayload(data: VCardData): string {
  const fullName = data.fullName.trim();
  if (!fullName) {
    throw new Error('Vui lòng nhập họ tên danh thiếp.');
  }
  const tokens = fullName.split(/\s+/).filter(Boolean);
  const lastName = tokens.length > 1 ? tokens[0] : '';
  const firstName = tokens.length > 1 ? tokens.slice(1).join(' ') : tokens[0];

  const lines: string[] = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${escapeVCardField(lastName)};${escapeVCardField(firstName)};;;`,
    `FN:${escapeVCardField(fullName)}`,
  ];

  const phone = data.phone.trim();
  if (phone) lines.push(`TEL;TYPE=CELL:${escapeVCardField(phone)}`);

  const email = data.email.trim();
  if (email) lines.push(`EMAIL:${escapeVCardField(email)}`);

  const org = data.org.trim();
  if (org) lines.push(`ORG:${escapeVCardField(org)}`);

  const title = data.title.trim();
  if (title) lines.push(`TITLE:${escapeVCardField(title)}`);

  const url = data.url.trim();
  if (url) {
    const normalized = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    lines.push(`URL:${normalized}`);
  }

  const note = data.note.trim();
  if (note) lines.push(`NOTE:${escapeVCardField(note)}`);

  lines.push('END:VCARD');
  return lines.join('\r\n');
}

export function normalizeSocialUrl(platform: SocialPlatform, handle: string): string {
  const raw = handle.trim();
  if (!raw) {
    throw new Error('Vui lòng nhập số điện thoại, username hoặc liên kết.');
  }
  if (/^https?:\/\//i.test(raw)) {
    return raw;
  }

  switch (platform) {
    case 'zalo': {
      const cleaned = raw.replace(/[\s().-]/g, '');
      return `https://zalo.me/${cleaned}`;
    }
    case 'facebook':
      return `https://facebook.com/${raw.replace(/^@+/, '').replace(/^\/+/, '')}`;
    case 'messenger':
      return `https://m.me/${raw.replace(/^@+/, '').replace(/^\/+/, '')}`;
    case 'instagram':
      return `https://instagram.com/${raw.replace(/^@+/, '').replace(/^\/+/, '')}`;
    case 'tiktok': {
      const clean = raw.replace(/^@+/, '').replace(/^\/+/, '');
      return `https://tiktok.com/@${clean}`;
    }
    case 'telegram':
      return `https://t.me/${raw.replace(/^@+/, '').replace(/^\/+/, '')}`;
    case 'linkedin':
      return `https://linkedin.com/in/${raw.replace(/^@+/, '').replace(/^\/+/, '')}`;
    case 'youtube': {
      const clean = raw.replace(/^@+/, '').replace(/^\/+/, '');
      return `https://youtube.com/@${clean}`;
    }
    case 'website':
      return `https://${raw.replace(/^\/+/, '')}`;
  }
}

export function buildCardPayload(card: QrCard, override?: VietQrRuntimeOverride): string {
  switch (card.type) {
    case 'vietqr':
      return buildVietQrPayload({
        bin: card.data.bankBin,
        accountNumber: card.data.accountNumber,
        amount: override?.amount !== undefined ? override.amount : card.data.amount,
        note: override?.note !== undefined ? override.note : card.data.note,
        serviceCode: card.data.serviceCode,
      });
    case 'momo':
      return buildMomoPayload(card.data, override);
    case 'wifi':
      return buildWifiPayload(card.data);
    case 'vcard':
      return buildVCardPayload(card.data);
    case 'social':
      return normalizeSocialUrl(card.data.platform, card.data.handle);
    case 'custom': {
      const text = card.data.content.trim();
      if (!text) throw new Error('Vui lòng nhập nội dung mã QR.');
      return text;
    }
  }
}

export function formatAccountNumber(accountNumber: string): string {
  const clean = accountNumber.replace(/\s+/g, '');
  return clean.replace(/(.{4})/g, '$1 ').trim();
}

export function formatVnd(amountStr?: string): string {
  const clean = sanitizeAmount(amountStr);
  if (!clean) return '';
  const num = Number(clean);
  if (!Number.isFinite(num) || num <= 0) return '';
  return `${num.toLocaleString('vi-VN')} ₫`;
}

export function getCardSubtitle(card: QrCard): string {
  switch (card.type) {
    case 'vietqr':
      return `${card.data.bankShortName || card.data.bankBin} • ${formatAccountNumber(card.data.accountNumber)}`;
    case 'momo': {
      if (card.data.mode === 'momo_link') {
        const kindLabel = isMomoEmvPayload(card.data.rawPayload)
          ? 'QR Đa năng gốc'
          : isMomoP2pPayload(card.data.rawPayload)
            ? 'QR MoMo gốc'
            : 'Link / QR gốc';
        return card.data.accountName?.trim()
          ? `MoMo • ${card.data.accountName.trim()}`
          : `MoMo • ${kindLabel}`;
      }
      const modeLabel = card.data.mode === 'momo_vietqr' ? 'MoMo VietQR (Bank)' : 'MoMo';
      return `${modeLabel} • ${formatMomoPhone(card.data.phone)}`;
    }
    case 'wifi': {
      const encLabel = card.data.encryption === 'nopass' ? 'Mở' : card.data.encryption;
      return `${card.data.ssid} • ${encLabel}`;
    }
    case 'vcard':
      return [card.data.phone, card.data.org || card.data.title].filter(Boolean).join(' • ') || card.data.email || card.data.fullName;
    case 'social': {
      const meta = getSocialPlatformMeta(card.data.platform);
      return `${meta.label} • ${card.data.displayLabel || card.data.handle}`;
    }
    case 'custom':
      return card.data.description?.trim() || card.data.content.slice(0, 48);
  }
}

export function getCardCopyText(card: QrCard, override?: VietQrRuntimeOverride): string {
  switch (card.type) {
    case 'vietqr': {
      const lines = [
        `${card.data.bankShortName} - ${card.data.accountNumber}`,
        card.data.accountName ? `Chủ TK: ${card.data.accountName}` : '',
      ];
      const amount = override?.amount !== undefined ? override.amount : card.data.amount;
      const note = override?.note !== undefined ? override.note : card.data.note;
      if (amount && sanitizeAmount(amount)) lines.push(`Số tiền: ${formatVnd(amount)}`);
      if (note?.trim()) lines.push(`Nội dung: ${note.trim()}`);
      return lines.filter(Boolean).join('\n');
    }
    case 'momo': {
      if (card.data.mode === 'momo_link') {
        return (card.data.rawPayload || '').trim();
      }
      const lines = [
        `MoMo - ${card.data.phone}`,
        card.data.accountName ? `Chủ ví: ${card.data.accountName}` : '',
      ];
      const amount = override?.amount !== undefined ? override.amount : card.data.amount;
      const note = override?.note !== undefined ? override.note : card.data.note;
      if (amount && sanitizeAmount(amount)) lines.push(`Số tiền: ${formatVnd(amount)}`);
      if (note?.trim()) lines.push(`Lời nhắn: ${note.trim()}`);
      return lines.filter(Boolean).join('\n');
    }
    case 'wifi':
      return card.data.encryption === 'nopass'
        ? `Wi-Fi: ${card.data.ssid} (Không mật khẩu)`
        : `Wi-Fi: ${card.data.ssid}\nMật khẩu: ${card.data.password}`;
    case 'vcard':
      return [card.data.fullName, card.data.phone, card.data.email, card.data.org].filter(Boolean).join('\n');
    case 'social':
      return normalizeSocialUrl(card.data.platform, card.data.handle);
    case 'custom':
      return card.data.content;
  }
}
