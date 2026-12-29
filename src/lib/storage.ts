import type { MomoQrMode, QrCard, QrCardType, SocialPlatform, WifiEncryption } from '../types.ts';

export const STORAGE_KEY = 'vi_qr_wallet_v1';
export const THEME_KEY = 'vi_qr_wallet_theme';

export type ThemeMode = 'light' | 'dark';

const VALID_TYPES = new Set<QrCardType>(['vietqr', 'momo', 'wifi', 'vcard', 'social', 'custom']);
const VALID_MOMO_MODES = new Set<MomoQrMode>(['momo_p2p', 'momo_vietqr', 'momo_link']);
const VALID_WIFI_ENC = new Set<WifiEncryption>(['WPA', 'WEP', 'nopass']);
const VALID_SOCIAL = new Set<SocialPlatform>([
  'zalo',
  'facebook',
  'messenger',
  'instagram',
  'tiktok',
  'telegram',
  'linkedin',
  'youtube',
  'website',
]);

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `qr-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function createDemoCards(): QrCard[] {
  const now = Date.now();
  return [
    {
      id: 'demo-vietqr-vcb',
      type: 'vietqr',
      title: 'VietQR Nhận Tiền',
      pinned: true,
      isDemo: true,
      createdAt: now,
      updatedAt: now,
      order: 0,
      accentColor: '#007a3d',
      data: {
        bankBin: '970436',
        bankShortName: 'Vietcombank',
        accountNumber: '0123456789',
        accountName: 'NGUYEN VAN AN',
        amount: '',
        note: '',
        serviceCode: 'QRIBFTTA',
      },
    },
    {
      id: 'demo-momo-an',
      type: 'momo',
      title: 'MoMo Nhận Tiền',
      pinned: false,
      isDemo: true,
      createdAt: now - 500,
      updatedAt: now - 500,
      order: 1,
      accentColor: '#ae2070',
      data: {
        mode: 'momo_p2p',
        phone: '0901234567',
        accountName: 'NGUYEN VAN AN',
        amount: '',
        note: '',
      },
    },
    {
      id: 'demo-wifi-home',
      type: 'wifi',
      title: 'Wi-Fi Nhà',
      pinned: true,
      isDemo: true,
      createdAt: now - 1000,
      updatedAt: now - 1000,
      order: 2,
      accentColor: '#0284c7',
      data: {
        ssid: 'Home_WiFi_5G',
        password: 'matkhau123456',
        encryption: 'WPA',
        hidden: false,
      },
    },
    {
      id: 'demo-vcard-an',
      type: 'vcard',
      title: 'Danh thiếp cá nhân',
      pinned: false,
      isDemo: true,
      createdAt: now - 2000,
      updatedAt: now - 2000,
      order: 3,
      accentColor: '#4f46e5',
      data: {
        fullName: 'Nguyễn Văn An',
        phone: '0901234567',
        email: 'an.nguyen@example.com',
        org: 'Studio Thiết Kế',
        title: 'Product Designer',
        url: 'https://example.com',
        note: 'Lưu sẵn số để tiện liên hệ nhé!',
      },
    },
    {
      id: 'demo-social-zalo',
      type: 'social',
      title: 'Zalo Cá Nhân',
      pinned: false,
      isDemo: true,
      createdAt: now - 3000,
      updatedAt: now - 3000,
      order: 4,
      accentColor: '#0068ff',
      data: {
        platform: 'zalo',
        handle: '0901234567',
        displayLabel: '0901 234 567',
      },
    },
  ];
}

export function sortCards(cards: QrCard[]): QrCard[] {
  return [...cards].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (a.order !== b.order) return a.order - b.order;
    return b.createdAt - a.createdAt;
  });
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function sanitizeCard(raw: unknown, fallbackOrder: number): QrCard | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const type = asString(obj.type) as QrCardType;
  if (!VALID_TYPES.has(type)) return null;
  if (!obj.data || typeof obj.data !== 'object') return null;

  const data = obj.data as Record<string, unknown>;
  const base = {
    id: asString(obj.id) || generateId(),
    title: asString(obj.title).trim() || 'Mã QR',
    pinned: Boolean(obj.pinned),
    isDemo: obj.isDemo === true ? true : undefined,
    createdAt: typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) ? obj.createdAt : Date.now(),
    updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
    order: typeof obj.order === 'number' && Number.isFinite(obj.order) ? obj.order : fallbackOrder,
    accentColor: asString(obj.accentColor) || undefined,
  };

  switch (type) {
    case 'vietqr': {
      const bankBin = asString(data.bankBin).replace(/\D/g, '');
      const accountNumber = asString(data.accountNumber).trim();
      if (!/^\d{6}$/.test(bankBin) || !accountNumber) return null;
      return {
        ...base,
        type: 'vietqr',
        data: {
          bankBin,
          bankShortName: asString(data.bankShortName) || bankBin,
          accountNumber,
          accountName: asString(data.accountName).trim(),
          amount: asString(data.amount).replace(/\D/g, ''),
          note: asString(data.note).trim(),
          serviceCode: data.serviceCode === 'QRIBFTTC' ? 'QRIBFTTC' : 'QRIBFTTA',
        },
      };
    }
    case 'momo': {
      const modeRaw = asString(data.mode, 'momo_p2p') as MomoQrMode;
      const mode: MomoQrMode = VALID_MOMO_MODES.has(modeRaw) ? modeRaw : 'momo_p2p';
      const phone = asString(data.phone).trim();
      const rawPayload = asString(data.rawPayload).trim();
      if (mode === 'momo_link' ? !rawPayload : !phone) return null;
      return {
        ...base,
        type: 'momo',
        data: {
          mode,
          phone,
          accountName: asString(data.accountName).trim(),
          amount: asString(data.amount).replace(/\D/g, ''),
          note: asString(data.note).trim(),
          rawPayload: rawPayload || undefined,
        },
      };
    }
    case 'wifi': {
      const ssid = asString(data.ssid).trim();
      if (!ssid) return null;
      const encRaw = asString(data.encryption, 'WPA') as WifiEncryption;
      const encryption = VALID_WIFI_ENC.has(encRaw) ? encRaw : 'WPA';
      return {
        ...base,
        type: 'wifi',
        data: {
          ssid,
          password: asString(data.password),
          encryption,
          hidden: Boolean(data.hidden),
        },
      };
    }
    case 'vcard': {
      const fullName = asString(data.fullName).trim();
      if (!fullName) return null;
      return {
        ...base,
        type: 'vcard',
        data: {
          fullName,
          phone: asString(data.phone).trim(),
          email: asString(data.email).trim(),
          org: asString(data.org).trim(),
          title: asString(data.title).trim(),
          url: asString(data.url).trim(),
          note: asString(data.note).trim(),
        },
      };
    }
    case 'social': {
      const handle = asString(data.handle).trim();
      if (!handle) return null;
      const platformRaw = asString(data.platform, 'zalo') as SocialPlatform;
      const platform = VALID_SOCIAL.has(platformRaw) ? platformRaw : 'website';
      return {
        ...base,
        type: 'social',
        data: {
          platform,
          handle,
          displayLabel: asString(data.displayLabel).trim() || undefined,
        },
      };
    }
    case 'custom': {
      const content = asString(data.content).trim();
      if (!content) return null;
      return {
        ...base,
        type: 'custom',
        data: {
          content,
          description: asString(data.description).trim() || undefined,
        },
      };
    }
  }
}

export function loadCards(): QrCard[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const demos = createDemoCards();
      saveCards(demos);
      return sortCards(demos);
    }
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      const demos = createDemoCards();
      saveCards(demos);
      return sortCards(demos);
    }
    const clean = parsed
      .map((item, i) => sanitizeCard(item, i))
      .filter((c): c is QrCard => c !== null);
    return sortCards(clean);
  } catch {
    return sortCards(createDemoCards());
  }
}

export function saveCards(cards: QrCard[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cards));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function upsertCard(cards: QrCard[], card: QrCard): QrCard[] {
  const exists = cards.some((c) => c.id === card.id);
  const next = exists
    ? cards.map((c) => (c.id === card.id ? { ...card, updatedAt: Date.now() } : c))
    : [...cards, { ...card, order: cards.length, createdAt: Date.now(), updatedAt: Date.now() }];
  const sorted = sortCards(next);
  saveCards(sorted);
  return sorted;
}

export function deleteCard(cards: QrCard[], id: string): QrCard[] {
  const next = sortCards(cards.filter((c) => c.id !== id));
  saveCards(next);
  return next;
}

export function togglePinCard(cards: QrCard[], id: string): QrCard[] {
  const next = sortCards(
    cards.map((c) => (c.id === id ? { ...c, pinned: !c.pinned, updatedAt: Date.now() } : c))
  );
  saveCards(next);
  return next;
}

export function moveCardOrder(cards: QrCard[], id: string, direction: -1 | 1): QrCard[] {
  const sorted = sortCards(cards);
  const idx = sorted.findIndex((c) => c.id === id);
  if (idx === -1) return sorted;
  const targetIdx = idx + direction;
  if (targetIdx < 0 || targetIdx >= sorted.length) return sorted;
  if (sorted[idx].pinned !== sorted[targetIdx].pinned) return sorted;

  const copy = [...sorted];
  const [moved] = copy.splice(idx, 1);
  copy.splice(targetIdx, 0, moved);

  const reindexed = copy.map((c, i) => ({ ...c, order: i }));
  const finalSorted = sortCards(reindexed);
  saveCards(finalSorted);
  return finalSorted;
}

export function removeDemoCards(cards: QrCard[]): QrCard[] {
  const next = sortCards(cards.filter((c) => !c.isDemo));
  saveCards(next);
  return next;
}

export function exportBackupJson(cards: QrCard[]): string {
  return JSON.stringify(
    {
      app: 'vi-qr-ca-nhan-pwa',
      version: 1,
      exportedAt: new Date().toISOString(),
      cards,
    },
    null,
    2
  );
}

export function parseBackupJson(rawText: string): QrCard[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('File JSON không hợp lệ.');
  }
  const items = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === 'object' && Array.isArray((parsed as { cards?: unknown }).cards)
      ? (parsed as { cards: unknown[] }).cards
      : null;

  if (!items) {
    throw new Error('Không tìm thấy danh sách thẻ QR trong file sao lưu.');
  }

  const cards = items
    .map((item, i) => sanitizeCard(item, i))
    .filter((c): c is QrCard => c !== null);

  if (cards.length === 0) {
    throw new Error('File sao lưu không có thẻ QR hợp lệ nào.');
  }

  return sortCards(cards);
}

export function loadTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore
  }
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

export function saveTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
}
