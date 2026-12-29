import './styles/main.css';
import { VIETNAMESE_BANKS, findBankByBin } from './data/banks.ts';
import { cardTypeIcon, icons } from './lib/icons.ts';
import {
  SOCIAL_PLATFORMS,
  buildCardPayload,
  formatVnd,
  getCardAccentColor,
  getCardCopyText,
  getCardSubtitle,
  getCardTypeLabel,
  getSocialPlatformMeta,
  normalizeSocialUrl,
} from './lib/payloads.ts';
import { decodeQrFromImageFile } from './lib/qrDecode.ts';
import { exportCardAsPng, renderQrSvg } from './lib/qrRender.ts';
import {
  createDemoCards,
  deleteCard,
  exportBackupJson,
  generateId,
  loadCards,
  loadTheme,
  moveCardOrder,
  parseBackupJson,
  removeDemoCards,
  saveCards,
  saveTheme,
  sortCards,
  togglePinCard,
  upsertCard,
  type ThemeMode,
} from './lib/storage.ts';
import { OfflineSyncClient } from './lib/syncClient.ts';
import {
  MOMO_ACCENT_COLOR,
  isMomoEmvPayload,
  isMomoP2pPayload,
  normalizeMomoLinkOrPayload,
  normalizeMomoPhone,
  supportsMomoRuntimeAmount,
} from './lib/momo.ts';
import { sanitizeAmount } from './lib/vietqr.ts';
import type {
  MomoQrMode,
  QrCard,
  QrCardType,
  SocialPlatform,
  SyncStatusSnapshot,
  WifiEncryption,
} from './types.ts';

type FilterType = 'all' | QrCardType;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface WakeLockSentinelLike {
  release(): Promise<void>;
}

interface AppState {
  cards: QrCard[];
  filter: FilterType;
  search: string;
  theme: ThemeMode;
  online: boolean;
  swReady: boolean;
  installPrompt: BeforeInstallPromptEvent | null;
  scanCardId: string | null;
  brightMode: boolean;
  showWifiPassword: boolean;
  runtimeAmount: string;
  runtimeNote: string;
  editorOpen: boolean;
  editingCardId: string | null;
  settingsOpen: boolean;
  showSyncQr: boolean;
  syncStatus: SyncStatusSnapshot;
  toastMessage: string | null;
}

const state: AppState = {
  cards: loadCards(),
  filter: 'all',
  search: '',
  theme: loadTheme(),
  online: typeof navigator !== 'undefined' ? navigator.onLine : true,
  swReady: false,
  installPrompt: null,
  scanCardId: null,
  brightMode: false,
  showWifiPassword: false,
  runtimeAmount: '',
  runtimeNote: '',
  editorOpen: false,
  editingCardId: null,
  settingsOpen: false,
  showSyncQr: false,
  syncStatus: {
    kind: 'idle',
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    enabled: false,
    pendingCount: 0,
    lastSyncedAt: 0,
    lastError: null,
    syncKey: '',
  },
  toastMessage: null,
};

const syncClient = new OfflineSyncClient({
  getCards: () => state.cards,
  onCardsMerged: (nextCards) => {
    state.cards = nextCards;
    saveCards(nextCards);
    renderMain();
  },
  onStatusChange: (snapshot) => {
    state.syncStatus = snapshot;
    updateHeaderStatusPill();
    updateSettingsSyncUi();
  },
  onNotice: (message) => showToast(message),
});

let toastTimer: number | null = null;
let wakeLock: WakeLockSentinelLike | null = null;
let previewTimer: number | null = null;
let scanRenderToken = 0;

// Editor draft state (kept outside full DOM re-render so typing never loses focus)
interface EditorDraft {
  type: QrCardType;
  title: string;
  pinned: boolean;
  // VietQR
  bankSearch: string;
  bankBin: string;
  customBin: string;
  accountNumber: string;
  accountName: string;
  amount: string;
  note: string;
  // MoMo
  momoMode: MomoQrMode;
  momoPhone: string;
  momoName: string;
  momoAmount: string;
  momoNote: string;
  momoRawPayload: string;
  // Wi-Fi
  ssid: string;
  password: string;
  encryption: WifiEncryption;
  hidden: boolean;
  showPassword: boolean;
  // vCard
  fullName: string;
  phone: string;
  email: string;
  org: string;
  jobTitle: string;
  url: string;
  vcardNote: string;
  // Social
  platform: SocialPlatform;
  handle: string;
  displayLabel: string;
  // Custom
  content: string;
  description: string;
}

let draft: EditorDraft = createEmptyDraft('vietqr');

function createEmptyDraft(type: QrCardType): EditorDraft {
  return {
    type,
    title: '',
    pinned: false,
    bankSearch: '',
    bankBin: '970436',
    customBin: '',
    accountNumber: '',
    accountName: '',
    amount: '',
    note: '',
    momoMode: 'momo_p2p',
    momoPhone: '',
    momoName: '',
    momoAmount: '',
    momoNote: '',
    momoRawPayload: '',
    ssid: '',
    password: '',
    encryption: 'WPA',
    hidden: false,
    showPassword: false,
    fullName: '',
    phone: '',
    email: '',
    org: '',
    jobTitle: '',
    url: '',
    vcardNote: '',
    platform: 'zalo',
    handle: '',
    displayLabel: '',
    content: '',
    description: '',
  };
}

function draftFromCard(card: QrCard): EditorDraft {
  const base = createEmptyDraft(card.type);
  base.title = card.title ?? '';
  base.pinned = Boolean(card.pinned);
  switch (card.type) {
    case 'vietqr': {
      const bin = card.data?.bankBin ?? '';
      const known = findBankByBin(bin);
      base.bankBin = known ? bin : 'custom';
      base.customBin = known ? '' : bin;
      base.accountNumber = card.data?.accountNumber ?? '';
      base.accountName = card.data?.accountName ?? '';
      base.amount = card.data?.amount ?? '';
      base.note = card.data?.note ?? '';
      break;
    }
    case 'momo':
      base.momoMode =
        card.data?.mode === 'momo_vietqr' || card.data?.mode === 'momo_link'
          ? card.data.mode
          : 'momo_p2p';
      base.momoPhone = card.data?.phone ?? '';
      base.momoName = card.data?.accountName ?? '';
      base.momoAmount = card.data?.amount ?? '';
      base.momoNote = card.data?.note ?? '';
      base.momoRawPayload = card.data?.rawPayload ?? '';
      break;
    case 'wifi':
      base.ssid = card.data?.ssid ?? '';
      base.password = card.data?.password ?? '';
      base.encryption =
        card.data?.encryption === 'WEP' || card.data?.encryption === 'nopass'
          ? card.data.encryption
          : 'WPA';
      base.hidden = Boolean(card.data?.hidden);
      break;
    case 'vcard':
      base.fullName = card.data?.fullName ?? '';
      base.phone = card.data?.phone ?? '';
      base.email = card.data?.email ?? '';
      base.org = card.data?.org ?? '';
      base.jobTitle = card.data?.title ?? '';
      base.url = card.data?.url ?? '';
      base.vcardNote = card.data?.note ?? '';
      break;
    case 'social':
      base.platform = card.data?.platform || 'zalo';
      base.handle = card.data?.handle ?? '';
      base.displayLabel = card.data?.displayLabel ?? '';
      break;
    case 'custom':
      base.content = card.data?.content ?? '';
      base.description = card.data?.description ?? '';
      break;
  }
  return base;
}

function buildCardFromDraft(existing?: QrCard): QrCard {
  const id = existing ? existing.id : generateId();
  const now = Date.now();
  const base = {
    id,
    pinned: draft.pinned,
    createdAt: existing ? existing.createdAt : now,
    updatedAt: now,
    order: existing ? existing.order : state.cards.length,
  };

  switch (draft.type) {
    case 'vietqr': {
      const bin = draft.bankBin === 'custom' ? draft.customBin.replace(/\D/g, '') : draft.bankBin;
      const bank = findBankByBin(bin);
      const shortName = bank ? bank.shortName : `BIN ${bin}`;
      return {
        ...base,
        type: 'vietqr',
        title: draft.title.trim() || `VietQR ${shortName}`,
        accentColor: bank?.color || '#0f766e',
        data: {
          bankBin: bin,
          bankShortName: shortName,
          accountNumber: draft.accountNumber.replace(/\s+/g, '').trim(),
          accountName: draft.accountName.trim().toUpperCase(),
          amount: sanitizeAmount(draft.amount),
          note: draft.note.trim(),
          serviceCode: 'QRIBFTTA',
        },
      };
    }
    case 'momo': {
      const cleanPhone = normalizeMomoPhone(draft.momoPhone);
      const defaultTitle =
        draft.momoMode === 'momo_vietqr'
          ? 'MoMo VietQR (Bank)'
          : draft.momoMode === 'momo_link'
            ? isMomoEmvPayload(draft.momoRawPayload)
              ? 'MoMo Đa năng'
              : 'MoMo QR'
            : 'MoMo Nhận Tiền';
      return {
        ...base,
        type: 'momo',
        title: draft.title.trim() || defaultTitle,
        accentColor: MOMO_ACCENT_COLOR,
        data: {
          mode: draft.momoMode,
          phone: cleanPhone,
          accountName: draft.momoName.trim().toUpperCase(),
          amount: draft.momoMode === 'momo_link' ? '' : sanitizeAmount(draft.momoAmount),
          note: draft.momoMode === 'momo_link' ? '' : draft.momoNote.trim(),
          rawPayload: draft.momoRawPayload.trim() || undefined,
        },
      };
    }
    case 'wifi':
      return {
        ...base,
        type: 'wifi',
        title: draft.title.trim() || `Wi-Fi ${draft.ssid.trim() || 'mới'}`,
        accentColor: '#0284c7',
        data: {
          ssid: draft.ssid.trim(),
          password: draft.encryption === 'nopass' ? '' : draft.password,
          encryption: draft.encryption,
          hidden: draft.hidden,
        },
      };
    case 'vcard':
      return {
        ...base,
        type: 'vcard',
        title: draft.title.trim() || draft.fullName.trim() || 'Danh thiếp',
        accentColor: '#4f46e5',
        data: {
          fullName: draft.fullName.trim(),
          phone: draft.phone.trim(),
          email: draft.email.trim(),
          org: draft.org.trim(),
          title: draft.jobTitle.trim(),
          url: draft.url.trim(),
          note: draft.vcardNote.trim(),
        },
      };
    case 'social': {
      const meta = getSocialPlatformMeta(draft.platform);
      return {
        ...base,
        type: 'social',
        title: draft.title.trim() || meta.label,
        accentColor: meta.color,
        data: {
          platform: draft.platform,
          handle: draft.handle.trim(),
          displayLabel: draft.displayLabel.trim() || undefined,
        },
      };
    }
    case 'custom':
      return {
        ...base,
        type: 'custom',
        title: draft.title.trim() || 'Mã QR tùy chỉnh',
        accentColor: '#64748b',
        data: {
          content: draft.content.trim(),
          description: draft.description.trim() || undefined,
        },
      };
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function applyTheme(): void {
  document.documentElement.setAttribute('data-theme', state.theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', state.theme === 'dark' ? '#0b1120' : '#0f766e');
  }
}

function showToast(msg: string): void {
  state.toastMessage = msg;
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.textContent = msg;
  document.body.appendChild(el);
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    state.toastMessage = null;
    el.remove();
  }, 2400);
}

async function copyText(text: string, okMsg = 'Đã sao chép!'): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(okMsg);
  }
}

function getFilteredCards(): QrCard[] {
  const q = state.search.trim().toLowerCase();
  return state.cards.filter((card) => {
    if (state.filter !== 'all' && card.type !== state.filter) return false;
    if (!q) return true;
    const subtitle = getCardSubtitle(card).toLowerCase();
    return (
      card.title.toLowerCase().includes(q) ||
      subtitle.includes(q) ||
      getCardTypeLabel(card.type).toLowerCase().includes(q)
    );
  });
}

async function requestWakeLock(): Promise<void> {
  try {
    const nav = navigator as Navigator & {
      wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
    };
    if (nav.wakeLock && !wakeLock) {
      wakeLock = await nav.wakeLock.request('screen');
    }
  } catch {
    // WakeLock unsupported or denied — ignore gracefully
  }
}

async function releaseWakeLock(): Promise<void> {
  if (!wakeLock) return;
  try {
    await wakeLock.release();
  } catch {
    // ignore
  } finally {
    wakeLock = null;
  }
}

function openScanModal(cardId: string): void {
  const card = state.cards.find((c) => c.id === cardId);
  if (!card) return;
  state.scanCardId = cardId;
  state.showWifiPassword = false;
  if (card.type === 'vietqr' || (card.type === 'momo' && card.data.mode !== 'momo_link')) {
    state.runtimeAmount = card.data.amount || '';
    state.runtimeNote = card.data.note || '';
  } else {
    state.runtimeAmount = '';
    state.runtimeNote = '';
  }
  if (state.brightMode) void requestWakeLock();
  renderOverlays();
}

function closeScanModal(): void {
  state.scanCardId = null;
  state.brightMode = false;
  state.showWifiPassword = false;
  void releaseWakeLock();
  renderOverlays();
}

function openEditor(cardId: string | null = null, initialType: QrCardType = 'vietqr'): void {
  state.editingCardId = cardId;
  if (cardId) {
    const existing = state.cards.find((c) => c.id === cardId);
    draft = existing ? draftFromCard(existing) : createEmptyDraft(initialType);
  } else {
    draft = createEmptyDraft(initialType);
  }
  state.editorOpen = true;
  renderOverlays();
}

function closeEditor(): void {
  state.editorOpen = false;
  state.editingCardId = null;
  renderOverlays();
}

function openSettings(): void {
  state.settingsOpen = true;
  renderOverlays();
}

function closeSettings(): void {
  state.settingsOpen = false;
  renderOverlays();
}

function getRuntimeOverride(card: QrCard) {
  if (card.type !== 'vietqr' && !(card.type === 'momo' && supportsMomoRuntimeAmount(card.data))) {
    return undefined;
  }
  return {
    amount: state.runtimeAmount,
    note: state.runtimeNote,
  };
}

function countByType(type: FilterType): number {
  if (type === 'all') return state.cards.length;
  return state.cards.filter((c) => c.type === type).length;
}

const appRoot = document.getElementById('app') as HTMLElement;

function getHeaderStatusDisplay(): { text: string; cls: string } {
  const s = state.syncStatus;
  if (s.enabled) {
    if (s.kind === 'syncing') return { text: 'Đang đồng bộ D1…', cls: 'is-syncing' };
    if (s.kind === 'offline') return { text: s.pendingCount > 0 ? `Offline • ${s.pendingCount} chờ đẩy` : 'Đang dùng Offline', cls: 'is-offline' };
    if (s.kind === 'error') return { text: 'Lỗi đồng bộ D1', cls: 'is-error' };
    if (s.kind === 'pending') return { text: `Chờ đồng bộ (${s.pendingCount})`, cls: 'is-offline' };
    if (s.kind === 'synced') return { text: 'Đã đồng bộ D1', cls: '' };
  }
  const text = state.swReady
    ? state.online
      ? 'Sẵn sàng Offline'
      : 'Đang dùng Offline'
    : state.online
      ? 'Trực tuyến • Local'
      : 'Ngoại tuyến • Local';
  return { text, cls: state.online ? '' : 'is-offline' };
}

function updateHeaderStatusPill(): void {
  const pill = document.getElementById('header-status-pill');
  if (!pill) return;
  const info = getHeaderStatusDisplay();
  pill.className = `status-pill ${info.cls}`;
  pill.innerHTML = `<span class="status-dot"></span>${escapeHtml(info.text)}`;
}

function formatSyncTime(ts: number): string {
  if (!ts) return 'Chưa đồng bộ lần nào';
  const d = new Date(ts);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm} ${hh}:${mi}`;
}

let mainMounted = false;

function buildCardListHtml(filtered: QrCard[]): string {
  if (filtered.length === 0) {
    return `<div class="empty-state">
      <div class="empty-icon">${icons.logo(28)}</div>
      <div class="empty-title">${state.cards.length === 0 ? 'Ví chưa có mã QR nào' : 'Không tìm thấy mã phù hợp'}</div>
      <div class="empty-desc">
        ${
          state.cards.length === 0
            ? 'Thêm VietQR nhận tiền, Wi-Fi nhà, danh thiếp hoặc link Zalo để mở quét siêu nhanh khi không có mạng.'
            : 'Thử đổi bộ lọc hoặc từ khóa tìm kiếm.'
        }
      </div>
      <button class="btn btn-primary btn-sm" data-action="open-add" type="button">${icons.plus(16)}<span>Thêm mã QR</span></button>
    </div>`;
  }

  return filtered
    .map((card) => {
      const accent = getCardAccentColor(card);
      const subtitle = getCardSubtitle(card);
      const amountPill =
        (card.type === 'vietqr' || (card.type === 'momo' && card.data.mode !== 'momo_link')) &&
        card.data.amount &&
        sanitizeAmount(card.data.amount)
          ? `<span class="card-amount-pill">${escapeHtml(formatVnd(card.data.amount))}</span>`
          : '';
      return `
        <article
          class="wallet-card"
          style="--card-accent:${escapeHtml(accent)}"
          data-action="open-scan"
          data-id="${escapeHtml(card.id)}"
          role="button"
          tabindex="0"
          aria-label="Mở mã QR ${escapeHtml(card.title)}"
        >
          <div class="card-icon-badge">${cardTypeIcon(card.type, 22)}</div>
          <div class="card-body">
            <div class="card-top-row">
              <span class="card-title">${escapeHtml(card.title)}</span>
              ${card.isDemo ? '<span class="card-tag demo">Mẫu</span>' : ''}
            </div>
            <div class="card-subtitle">${escapeHtml(subtitle)}</div>
            <div class="card-meta-row">
              <span class="card-type-label">${escapeHtml(getCardTypeLabel(card.type))}</span>
              ${amountPill}
            </div>
          </div>
          <div class="card-quick-actions">
            <button
              class="mini-action-btn ${card.pinned ? 'pinned' : ''}"
              data-action="toggle-pin"
              data-id="${escapeHtml(card.id)}"
              type="button"
              aria-label="${card.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}"
              title="${card.pinned ? 'Bỏ ghim' : 'Ghim lên đầu'}"
            >
              ${icons.pin(16, card.pinned)}
            </button>
            <button
              class="mini-action-btn"
              data-action="quick-copy"
              data-id="${escapeHtml(card.id)}"
              type="button"
              aria-label="Sao chép thông tin"
              title="Sao chép nhanh"
            >
              ${icons.copy(16)}
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function updateMainContent(): void {
  if (!mainMounted) {
    renderMain();
    return;
  }

  // Update header status, install chip, and theme icon in place
  updateHeaderStatusPill();
  const installSlot = document.getElementById('header-install-slot');
  if (installSlot) {
    installSlot.innerHTML = state.installPrompt
      ? `<button class="install-chip" data-action="install" type="button" title="Cài đặt ứng dụng">${icons.install(15)}<span>Cài app</span></button>`
      : '';
  }
  const themeBtn = document.getElementById('header-theme-btn');
  if (themeBtn) {
    themeBtn.innerHTML = state.theme === 'dark' ? icons.sun(18) : icons.moon(18);
  }

  // Update filter pills active state & counts in place (preserves horizontal scroll)
  document.querySelectorAll<HTMLElement>('.filter-pill[data-filter]').forEach((pill) => {
    const f = pill.dataset.filter as FilterType;
    const isActive = state.filter === f;
    pill.classList.toggle('active', isActive);
    pill.setAttribute('aria-selected', String(isActive));
    const countEl = pill.querySelector('.count');
    if (countEl) countEl.textContent = String(countByType(f));
  });

  // Update search slot without losing focus if already visible
  const searchSlot = document.getElementById('search-slot');
  const showSearch = state.cards.length >= 5 || state.search.length > 0;
  if (searchSlot) {
    const existingInput = document.getElementById('search-input') as HTMLInputElement | null;
    if (showSearch && !existingInput) {
      searchSlot.innerHTML = `
        <div class="search-wrap">
          ${icons.search(16)}
          <input
            id="search-input"
            class="search-input"
            type="search"
            placeholder="Tìm theo tên, ngân hàng, Wi-Fi..."
            value="${escapeHtml(state.search)}"
            autocomplete="off"
          />
          <button id="search-clear-btn" class="search-clear ${state.search ? '' : 'hidden'}" data-action="clear-search" type="button" aria-label="Xóa tìm kiếm">${icons.close(14)}</button>
        </div>
      `;
      const input = document.getElementById('search-input') as HTMLInputElement | null;
      input?.addEventListener('input', () => {
        state.search = input.value;
        updateMainContent();
      });
    } else if (!showSearch && existingInput) {
      searchSlot.innerHTML = '';
    } else if (existingInput) {
      if (document.activeElement !== existingInput && existingInput.value !== state.search) {
        existingInput.value = state.search;
      }
      const clearBtn = document.getElementById('search-clear-btn');
      clearBtn?.classList.toggle('hidden', !state.search);
    }
  }

  // Update demo banner slot
  const demoSlot = document.getElementById('demo-banner-slot');
  if (demoSlot) {
    const hasDemo = state.cards.some((c) => c.isDemo);
    demoSlot.innerHTML = hasDemo
      ? `<div class="demo-banner">
          <span>Đang có thẻ mẫu — chạm để quét thử hoặc sửa thành thông tin của bạn.</span>
          <button class="demo-clear-btn" data-action="remove-demos" type="button">Xóa mẫu</button>
        </div>`
      : '';
  }

  // Update cards list in place (never touches #overlays-root)
  const cardsList = document.getElementById('cards-list');
  if (cardsList) {
    cardsList.innerHTML = buildCardListHtml(getFilteredCards());
  }
}

function renderMain(): void {
  if (mainMounted && document.getElementById('cards-list')) {
    updateMainContent();
    return;
  }

  const filters: Array<{ id: FilterType; label: string }> = [
    { id: 'all', label: 'Tất cả' },
    { id: 'vietqr', label: 'VietQR' },
    { id: 'momo', label: 'MoMo' },
    { id: 'wifi', label: 'Wi-Fi' },
    { id: 'vcard', label: 'Danh thiếp' },
    { id: 'social', label: 'Zalo / MXH' },
    { id: 'custom', label: 'Khác' },
  ];

  const statusInfo = getHeaderStatusDisplay();

  appRoot.innerHTML = `
    <div class="app-shell">
      <header class="app-header">
        <div class="brand">
          <div class="brand-mark">${icons.logo(22)}</div>
          <div class="brand-text">
            <span class="brand-title">Ví QR Cá Nhân</span>
            <span id="header-status-pill" class="status-pill ${statusInfo.cls}">
              <span class="status-dot"></span>${escapeHtml(statusInfo.text)}
            </span>
          </div>
        </div>
        <div class="header-actions">
          <span id="header-install-slot"></span>
          <button id="header-theme-btn" class="icon-btn" data-action="toggle-theme" type="button" aria-label="Đổi giao diện sáng tối" title="Đổi giao diện">
            ${state.theme === 'dark' ? icons.sun(18) : icons.moon(18)}
          </button>
          <button class="icon-btn" data-action="open-settings" type="button" aria-label="Cài đặt và sao lưu" title="Cài đặt & Sao lưu">
            ${icons.settings(18)}
          </button>
        </div>
      </header>

      <div class="filters-bar">
        <div class="filter-pills" role="tablist" aria-label="Lọc theo loại mã QR">
          ${filters
            .map(
              (f) => `
            <button
              class="filter-pill ${state.filter === f.id ? 'active' : ''}"
              data-action="set-filter"
              data-filter="${f.id}"
              type="button"
              role="tab"
              aria-selected="${state.filter === f.id}"
            >
              <span>${escapeHtml(f.label)}</span>
              <span class="count">${countByType(f.id)}</span>
            </button>`
            )
            .join('')}
        </div>
        <div id="search-slot"></div>
      </div>

      <div id="demo-banner-slot"></div>

      <main id="cards-list" class="cards-list"></main>
    </div>

    <div class="fab-wrap">
      <button class="fab" data-action="open-add" type="button">
        ${icons.plus(20)}
        <span>Thêm mã QR</span>
      </button>
    </div>
    <div id="overlays-root"></div>
  `;

  mainMounted = true;
  updateMainContent();
  renderOverlays();
}

function renderOverlays(): void {
  const root = document.getElementById('overlays-root');
  if (!root) return;

  try {
    if (state.editorOpen) {
      root.innerHTML = buildEditorHtml();
      bindEditorEvents();
      void updateEditorPreview();
      return;
    }

    if (state.settingsOpen) {
      root.innerHTML = buildSettingsHtml();
      bindSettingsEvents();
      return;
    }

    if (state.scanCardId) {
      root.innerHTML = buildScanModalHtml();
      bindScanEvents();
      void updateScanQrStage();
      return;
    }

    root.innerHTML = '';
  } catch (err) {
    console.error('Overlay render error:', err);
    showToast(err instanceof Error ? `Lỗi hiển thị: ${err.message}` : 'Không thể mở hộp thoại.');
  }
}

function buildScanModalHtml(): string {
  const filtered = getFilteredCards();
  const list = filtered.length > 0 && filtered.some((c) => c.id === state.scanCardId) ? filtered : state.cards;
  const idx = list.findIndex((c) => c.id === state.scanCardId);
  const card = list[idx];
  if (!card) return '';

  const accent = getCardAccentColor(card);
  const subtitle = getCardSubtitle(card);
  const detailSub =
    card.type === 'vietqr'
      ? card.data.accountName
      : card.type === 'momo'
        ? card.data.mode === 'momo_link'
          ? isMomoEmvPayload(card.data.rawPayload)
            ? [card.data.accountName, 'QR Đa năng gốc — Quét bằng MoMo & Ngân hàng'].filter(Boolean).join(' • ')
            : isMomoP2pPayload(card.data.rawPayload)
              ? [card.data.accountName, 'QR MoMo gốc — Quét bằng app MoMo'].filter(Boolean).join(' • ')
              : card.data.rawPayload || ''
          : [
              card.data.accountName,
              card.data.mode === 'momo_vietqr'
                ? 'Quét bằng app ngân hàng / ZaloPay (BIN 971025)'
                : 'Quét bằng app MoMo',
            ]
              .filter(Boolean)
              .join(' • ')
        : card.type === 'vcard'
          ? [card.data.title, card.data.org].filter(Boolean).join(' — ')
          : card.type === 'social'
            ? normalizeSocialUrl(card.data.platform, card.data.handle)
            : '';

  const supportsRuntimeAmount =
    card.type === 'vietqr' || (card.type === 'momo' && supportsMomoRuntimeAmount(card.data));

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return `
    <div class="scan-modal ${state.brightMode ? 'bright-mode' : ''}" id="scan-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(card.title)}">
      <div class="scan-topbar">
        <button class="icon-btn" data-scan-action="close" type="button" aria-label="Đóng trình chiếu">${icons.close(20)}</button>
        <span class="scan-counter">${idx + 1} / ${list.length}</span>
        <button class="bright-toggle ${state.brightMode ? 'active' : ''}" data-scan-action="toggle-bright" type="button">
          ${icons.sun(16)}
          <span>${state.brightMode ? 'Đang sáng' : 'Tăng sáng'}</span>
        </button>
      </div>

      <div class="scan-main" id="scan-swipe-area">
        <div class="scan-card-head">
          <span class="scan-type-badge" style="--card-accent:${escapeHtml(accent)}">
            ${cardTypeIcon(card.type, 14)}
            <span>${escapeHtml(getCardTypeLabel(card.type))}</span>
          </span>
          <h2 class="scan-title">${escapeHtml(card.title)}</h2>
          <div class="scan-subtitle">${escapeHtml(subtitle)}</div>
          ${detailSub ? `<div class="scan-detail-sub">${escapeHtml(detailSub)}</div>` : ''}
        </div>

        <div class="qr-stage-row">
          <button class="nav-arrow" data-scan-action="prev" type="button" aria-label="Mã trước" ${list.length <= 1 ? 'disabled' : ''}>
            ${icons.chevronLeft(20)}
          </button>
          <div class="qr-stage" id="scan-qr-stage" aria-label="Mã QR đang trình chiếu">
            <span class="field-hint">Đang tạo mã…</span>
          </div>
          <button class="nav-arrow" data-scan-action="next" type="button" aria-label="Mã tiếp theo" ${list.length <= 1 ? 'disabled' : ''}>
            ${icons.chevronRight(20)}
          </button>
        </div>

        ${
          supportsRuntimeAmount
            ? `<div class="runtime-panel">
                <div class="chip-row">
                  ${[
                    { val: '50000', label: '50k' },
                    { val: '100000', label: '100k' },
                    { val: '200000', label: '200k' },
                    { val: '500000', label: '500k' },
                  ]
                    .map(
                      (c) => `
                    <button
                      class="amount-chip ${sanitizeAmount(state.runtimeAmount) === c.val ? 'active' : ''}"
                      data-scan-action="quick-amount"
                      data-amount="${c.val}"
                      type="button"
                    >${c.label}</button>`
                    )
                    .join('')}
                  <button class="amount-chip reset" data-scan-action="clear-amount" type="button">Xóa tiền</button>
                </div>
                <div class="runtime-inputs">
                  <input
                    id="runtime-amount-input"
                    class="input"
                    type="text"
                    inputmode="numeric"
                    placeholder="Số tiền VND (tùy chọn)"
                    value="${escapeHtml(state.runtimeAmount)}"
                  />
                  <input
                    id="runtime-note-input"
                    class="input"
                    type="text"
                    placeholder="Nội dung CK (không dấu tự động)"
                    maxlength="50"
                    value="${escapeHtml(state.runtimeNote)}"
                  />
                </div>
              </div>`
            : ''
        }

        ${
          card.type === 'wifi' && card.data.encryption !== 'nopass'
            ? `<div class="wifi-secret-box">
                <div class="wifi-secret-text">
                  <span class="wifi-secret-label">Mật khẩu Wi-Fi</span>
                  <span class="wifi-secret-val" id="wifi-pass-display">
                    ${state.showWifiPassword ? escapeHtml(card.data.password) : '•'.repeat(Math.max(8, Math.min(16, card.data.password.length)))}
                  </span>
                </div>
                <div class="wifi-secret-actions">
                  <button class="icon-btn" data-scan-action="toggle-wifi-pass" type="button" aria-label="Hiện hoặc ẩn mật khẩu">
                    ${state.showWifiPassword ? icons.eyeOff(17) : icons.eye(17)}
                  </button>
                  <button class="icon-btn" data-scan-action="copy-wifi-pass" type="button" aria-label="Chép mật khẩu">
                    ${icons.copy(17)}
                  </button>
                </div>
              </div>`
            : ''
        }

        <div class="scan-actions">
          <button class="action-tile" data-scan-action="copy" type="button">
            ${icons.copy(18)}<span>Sao chép</span>
          </button>
          <button class="action-tile" data-scan-action="download" type="button">
            ${icons.download(18)}<span>Tải PNG</span>
          </button>
          ${
            canShare
              ? `<button class="action-tile" data-scan-action="share" type="button">
                  ${icons.share(18)}<span>Chia sẻ</span>
                </button>`
              : ''
          }
          <button class="action-tile" data-scan-action="edit" type="button">
            ${icons.edit(18)}<span>Sửa</span>
          </button>
        </div>

        ${list.length > 1 ? '<div class="swipe-hint">Vuốt trái / phải hoặc dùng phím mũi tên để đổi mã</div>' : ''}
      </div>
    </div>
  `;
}

async function updateScanQrStage(): Promise<void> {
  const stage = document.getElementById('scan-qr-stage');
  if (!stage || !state.scanCardId) return;
  const card = state.cards.find((c) => c.id === state.scanCardId);
  if (!card) return;

  const token = ++scanRenderToken;
  try {
    const payload = buildCardPayload(card, getRuntimeOverride(card));
    const svg = await renderQrSvg(payload);
    if (token !== scanRenderToken) return;
    stage.innerHTML = svg;
  } catch (err) {
    if (token !== scanRenderToken) return;
    stage.innerHTML = `<div class="qr-error-msg">${escapeHtml(err instanceof Error ? err.message : 'Không thể tạo mã QR')}</div>`;
  }
}

function stepScanCard(direction: -1 | 1): void {
  const filtered = getFilteredCards();
  const list = filtered.length > 0 && filtered.some((c) => c.id === state.scanCardId) ? filtered : state.cards;
  if (list.length <= 1) return;
  const idx = list.findIndex((c) => c.id === state.scanCardId);
  const nextIdx = (idx + direction + list.length) % list.length;
  openScanModal(list[nextIdx].id);
}

function bindScanEvents(): void {
  const modal = document.getElementById('scan-modal');
  if (!modal) return;

  modal.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-scan-action]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();

    const action = btn.dataset.scanAction;
    const card = state.cards.find((c) => c.id === state.scanCardId);
    if (!action) return;

    if (action === 'close') {
      closeScanModal();
    } else if (action === 'prev') {
      stepScanCard(-1);
    } else if (action === 'next') {
      stepScanCard(1);
    } else if (action === 'toggle-bright') {
      state.brightMode = !state.brightMode;
      if (state.brightMode) void requestWakeLock();
      else void releaseWakeLock();
      modal.classList.toggle('bright-mode', state.brightMode);
      btn.classList.toggle('active', state.brightMode);
      const labelSpan = btn.querySelector('span');
      if (labelSpan) labelSpan.textContent = state.brightMode ? 'Đang sáng' : 'Tăng sáng';
    } else if (
      action === 'quick-amount' &&
      (card?.type === 'vietqr' || (card?.type === 'momo' && supportsMomoRuntimeAmount(card.data)))
    ) {
      state.runtimeAmount = btn.dataset.amount || '';
      const amtInput = document.getElementById('runtime-amount-input') as HTMLInputElement | null;
      if (amtInput) amtInput.value = state.runtimeAmount;
      modal.querySelectorAll<HTMLElement>('.amount-chip[data-amount]').forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.amount === state.runtimeAmount);
      });
      void updateScanQrStage();
    } else if (
      action === 'clear-amount' &&
      (card?.type === 'vietqr' || (card?.type === 'momo' && supportsMomoRuntimeAmount(card.data)))
    ) {
      state.runtimeAmount = '';
      const amtInput = document.getElementById('runtime-amount-input') as HTMLInputElement | null;
      if (amtInput) amtInput.value = '';
      modal.querySelectorAll<HTMLElement>('.amount-chip[data-amount]').forEach((chip) => {
        chip.classList.remove('active');
      });
      void updateScanQrStage();
    } else if (action === 'toggle-wifi-pass' && card?.type === 'wifi') {
      state.showWifiPassword = !state.showWifiPassword;
      const passEl = document.getElementById('wifi-pass-display');
      if (passEl) {
        passEl.textContent = state.showWifiPassword
          ? card.data.password
          : '•'.repeat(Math.max(8, Math.min(16, card.data.password.length)));
      }
      btn.innerHTML = state.showWifiPassword ? icons.eyeOff(17) : icons.eye(17);
    } else if (action === 'copy-wifi-pass' && card?.type === 'wifi') {
      void copyText(card.data.password, 'Đã chép mật khẩu Wi-Fi!');
    } else if (action === 'copy' && card) {
      try {
        void copyText(getCardCopyText(card, getRuntimeOverride(card)), 'Đã sao chép thông tin!');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Không thể sao chép');
      }
    } else if (action === 'download' && card) {
      void handleDownloadPng(card);
    } else if (action === 'share' && card) {
      void handleShareCard(card);
    } else if (action === 'edit' && card) {
      const id = card.id;
      // Atomic Scan -> Editor transition (never flashes empty Home overlay)
      state.scanCardId = null;
      state.brightMode = false;
      state.showWifiPassword = false;
      void releaseWakeLock();
      openEditor(id);
    }
  });

  const amountInput = document.getElementById('runtime-amount-input') as HTMLInputElement | null;
  if (amountInput) {
    amountInput.addEventListener('input', () => {
      state.runtimeAmount = amountInput.value.replace(/\D/g, '');
      amountInput.value = state.runtimeAmount;
      modal.querySelectorAll<HTMLElement>('.amount-chip[data-amount]').forEach((chip) => {
        chip.classList.toggle('active', chip.dataset.amount === state.runtimeAmount);
      });
      void updateScanQrStage();
    });
  }

  const noteInput = document.getElementById('runtime-note-input') as HTMLInputElement | null;
  if (noteInput) {
    noteInput.addEventListener('input', () => {
      state.runtimeNote = noteInput.value;
      void updateScanQrStage();
    });
  }

  // Swipe support
  const swipeArea = document.getElementById('scan-swipe-area');
  if (swipeArea) {
    let startX = 0;
    let startY = 0;
    swipeArea.addEventListener(
      'touchstart',
      (e) => {
        if ((e.target as HTMLElement).closest('input, button')) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      },
      { passive: true }
    );
    swipeArea.addEventListener(
      'touchend',
      (e) => {
        if (!startX) return;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        startX = 0;
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          stepScanCard(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );
  }
}

async function handleDownloadPng(card: QrCard): Promise<void> {
  try {
    const override = getRuntimeOverride(card);
    const payload = buildCardPayload(card, override);
    const blob = await exportCardAsPng(card, payload, override);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = card.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'ma-qr';
    a.download = `${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('Đã tải ảnh PNG chất lượng cao!');
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Lỗi khi xuất PNG');
  }
}

async function handleShareCard(card: QrCard): Promise<void> {
  try {
    const override = getRuntimeOverride(card);
    const payload = buildCardPayload(card, override);
    const blob = await exportCardAsPng(card, payload, override);
    const file = new File([blob], 'vi-qr.png', { type: 'image/png' });
    const nav = navigator as Navigator & {
      canShare?: (data?: ShareData) => boolean;
    };
    if (nav.canShare && nav.canShare({ files: [file] })) {
      await navigator.share({
        title: card.title,
        text: getCardCopyText(card, override),
        files: [file],
      });
    } else {
      await navigator.share({
        title: card.title,
        text: getCardCopyText(card, override),
      });
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
    showToast('Không thể chia sẻ trực tiếp — thử tải PNG.');
  }
}

function buildEditorHtml(): string {
  const isEditing = Boolean(state.editingCardId);
  const existing = isEditing ? state.cards.find((c) => c.id === state.editingCardId) : undefined;
  const types: Array<{ id: QrCardType; label: string }> = [
    { id: 'vietqr', label: 'VietQR' },
    { id: 'momo', label: 'MoMo' },
    { id: 'wifi', label: 'Wi-Fi' },
    { id: 'vcard', label: 'Danh thiếp' },
    { id: 'social', label: 'Zalo/MXH' },
    { id: 'custom', label: 'Khác' },
  ];

  const typeFieldsHtml = buildEditorTypeFieldsHtml();

  return `
    <div class="modal-backdrop" id="editor-backdrop">
      <div class="sheet sheet-fixed" role="dialog" aria-modal="true" aria-label="${isEditing ? 'Sửa mã QR' : 'Thêm mã QR mới'}">
        <div class="sheet-header">
          <h2 class="sheet-title">${isEditing ? 'Sửa mã QR' : 'Thêm mã QR mới'}</h2>
          <button class="icon-btn" data-ed-action="close" type="button" aria-label="Đóng">${icons.close(18)}</button>
        </div>
        ${
          !isEditing
            ? `<div class="sheet-tabs-bar">
                <div class="type-grid">
                  ${types
                    .map(
                      (t) => `
                    <button
                      class="type-option ${draft.type === t.id ? 'active' : ''}"
                      data-ed-action="set-type"
                      data-type="${t.id}"
                      type="button"
                    >
                      ${cardTypeIcon(t.id, 18)}
                      <span>${escapeHtml(t.label)}</span>
                    </button>`
                    )
                    .join('')}
                </div>
              </div>`
            : ''
        }
        <form id="editor-form" class="sheet-body" novalidate>
          <div class="field">
            <label class="field-label" for="ed-title">Tên thẻ (hiển thị trong ví)</label>
            <input id="ed-title" class="input" type="text" placeholder="VD: VietQR Nhận Tiền, Wi-Fi Nhà..." value="${escapeHtml(draft.title)}" />
          </div>

          <div id="editor-fields-container" class="editor-fields-container">
            ${typeFieldsHtml}
          </div>

          <label class="checkbox-row">
            <input id="ed-pinned" type="checkbox" ${draft.pinned ? 'checked' : ''} />
            <span>Ghim thẻ này lên đầu ví</span>
          </label>

          <div class="preview-box">
            <div class="preview-qr" id="editor-preview-qr">
              <span class="field-hint">QR</span>
            </div>
            <div class="preview-info">
              <span class="preview-title">Xem trước mã QR trực tiếp</span>
              <span class="preview-status" id="editor-preview-status">Nhập thông tin để tạo mã QR xem trước…</span>
            </div>
          </div>
        </form>
        <div class="sheet-footer">
          <div class="footer-left-actions">
            ${
              existing
                ? `<button class="btn btn-danger btn-sm" data-ed-action="delete" type="button" title="Xóa thẻ">${icons.trash(16)}</button>
                   <button class="icon-btn" data-ed-action="move-up" type="button" title="Đưa lên trên" aria-label="Đưa lên trên">${icons.arrowUp(16)}</button>
                   <button class="icon-btn" data-ed-action="move-down" type="button" title="Đưa xuống dưới" aria-label="Đưa xuống dưới">${icons.arrowDown(16)}</button>`
                : ''
            }
          </div>
          <div style="display:flex;gap:8px;">
            <button class="btn btn-secondary" data-ed-action="close" type="button">Hủy</button>
            <button class="btn btn-primary" data-ed-action="save" type="button">Lưu mã QR</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function buildEditorTypeFieldsHtml(): string {
  const filteredBanks = VIETNAMESE_BANKS.filter((b) => {
    const q = draft.bankSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      b.shortName.toLowerCase().includes(q) ||
      b.code.toLowerCase().includes(q) ||
      b.bin.includes(q) ||
      b.name.toLowerCase().includes(q)
    );
  });

  if (draft.type === 'vietqr') {
    return `
      <div class="field">
        <label class="field-label" for="ed-bank-search">Tìm ngân hàng nhanh</label>
        <input id="ed-bank-search" class="input" type="search" placeholder="VCB, Techcombank, MB, 970436..." value="${escapeHtml(draft.bankSearch)}" />
      </div>
      <div class="field">
        <label class="field-label" for="ed-bank-bin">Ngân hàng (Napas BIN)</label>
        <select id="ed-bank-bin" class="select">
          ${filteredBanks
            .map(
              (b) => `<option value="${b.bin}" ${draft.bankBin === b.bin ? 'selected' : ''}>${escapeHtml(b.shortName)} (${escapeHtml(b.code)} • ${b.bin})</option>`
            )
            .join('')}
          <option value="custom" ${draft.bankBin === 'custom' ? 'selected' : ''}>— Nhập mã BIN khác (6 số) —</option>
        </select>
      </div>
      ${
        draft.bankBin === 'custom'
          ? `<div class="field">
              <label class="field-label" for="ed-custom-bin">Mã BIN 6 chữ số</label>
              <input id="ed-custom-bin" class="input" type="text" inputmode="numeric" maxlength="6" placeholder="970436" value="${escapeHtml(draft.customBin)}" />
            </div>`
          : ''
      }
      <div class="field-row">
        <div class="field">
          <label class="field-label" for="ed-acc-num">Số tài khoản *</label>
          <input id="ed-acc-num" class="input" type="text" inputmode="text" placeholder="0123456789" value="${escapeHtml(draft.accountNumber)}" required />
        </div>
        <div class="field">
          <label class="field-label" for="ed-acc-name">Tên chủ tài khoản</label>
          <input id="ed-acc-name" class="input" type="text" placeholder="NGUYEN VAN AN" value="${escapeHtml(draft.accountName)}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label" for="ed-amount">Số tiền mặc định (tùy chọn)</label>
          <input id="ed-amount" class="input" type="text" inputmode="numeric" placeholder="Để trống nếu nhập sau" value="${escapeHtml(draft.amount)}" />
        </div>
        <div class="field">
          <label class="field-label" for="ed-note">Nội dung mặc định (tùy chọn)</label>
          <input id="ed-note" class="input" type="text" maxlength="50" placeholder="VD: Thanh toan" value="${escapeHtml(draft.note)}" />
        </div>
      </div>
    `;
  }

  if (draft.type === 'momo') {
    const modeOptions: Array<{ id: MomoQrMode; label: string }> = [
      { id: 'momo_p2p', label: 'App MoMo' },
      { id: 'momo_link', label: 'Đa năng (Ảnh QR)' },
      { id: 'momo_vietqr', label: 'VietQR (Bank)' },
    ];
    let linkHint = 'Dán chuỗi QR (000201... / 2|99|...) hoặc link me.momo.vn/... lấy từ mục "Nhận tiền" trong app MoMo.';
    if (draft.momoMode === 'momo_link' && draft.momoRawPayload.trim()) {
      if (isMomoEmvPayload(draft.momoRawPayload)) {
        linkHint =
          'Đã nhận diện mã QR Đa năng chuẩn EMVCo (000201...) — quét được cả MoMo lẫn Ngân hàng & đổi nhanh số tiền!';
      } else if (isMomoP2pPayload(draft.momoRawPayload)) {
        linkHint =
          'Đã nhận diện mã QR MoMo nội bộ (2|99|...) — quét bằng app MoMo & đổi nhanh số tiền.';
      } else {
        try {
          linkHint = `Sẽ tạo QR cho: ${normalizeMomoLinkOrPayload(draft.momoRawPayload)}`;
        } catch {
          // keep default hint
        }
      }
    }
    return `
      <div class="field">
        <span class="field-label">Kiểu mã QR MoMo</span>
        <div class="momo-mode-grid">
          ${modeOptions
            .map(
              (m) => `
            <button
              class="platform-btn ${draft.momoMode === m.id ? 'active' : ''}"
              style="--plat-color:${MOMO_ACCENT_COLOR}"
              data-ed-action="set-momo-mode"
              data-mode="${m.id}"
              type="button"
            >${escapeHtml(m.label)}</button>`
            )
            .join('')}
        </div>
        <span class="field-hint">
          ${
            draft.momoMode === 'momo_p2p'
              ? 'Mã nội bộ MoMo (2|99|...) — quét trực tiếp bằng app MoMo, đổi nhanh số tiền khi quét.'
              : draft.momoMode === 'momo_vietqr'
                ? 'Chuẩn VietQR BIN 971025 — chỉ dùng cho app Ngân hàng / ZaloPay chuyển vào MoMo (app MoMo không tự quét mã này; muốn quét cả 2 hãy dùng "Đa năng (Ảnh QR)").'
                : 'Quét được CẢ MoMo lẫn Ngân hàng & ZaloPay! Chọn ảnh chụp QR "Nhận tiền" từ app MoMo bằng nút bên dưới (vẫn đổi nhanh được số tiền khi quét).'
          }
        </span>
      </div>
      ${
        draft.momoMode === 'momo_link'
          ? `<div>
              <input id="ed-scan-file" type="file" accept="image/*" class="hidden" />
              <button class="btn btn-primary btn-sm" data-ed-action="scan-image" type="button">
                ${icons.scanImage(16)}<span>Đọc từ ảnh QR MoMo</span>
              </button>
            </div>
            <div class="field">
              <label class="field-label" for="ed-momo-raw">Nội dung QR gốc hoặc link me.momo.vn *</label>
              <textarea id="ed-momo-raw" class="textarea" placeholder="Chọn ảnh QR ở trên, hoặc dán chuỗi 000201..., 2|99|... hay https://me.momo.vn/..." required>${escapeHtml(draft.momoRawPayload)}</textarea>
              <span class="field-hint" id="ed-momo-link-hint">${escapeHtml(linkHint)}</span>
            </div>
            <div class="field">
              <label class="field-label" for="ed-momo-name">Tên chủ ví (hiển thị phụ, tùy chọn)</label>
              <input id="ed-momo-name" class="input" type="text" placeholder="NGUYEN VAN AN" value="${escapeHtml(draft.momoName)}" />
            </div>`
          : `<div class="field-row">
              <div class="field">
                <label class="field-label" for="ed-momo-phone">Số điện thoại MoMo *</label>
                <input id="ed-momo-phone" class="input" type="tel" inputmode="tel" placeholder="0901234567" value="${escapeHtml(draft.momoPhone)}" required />
              </div>
              <div class="field">
                <label class="field-label" for="ed-momo-name">Tên chủ ví</label>
                <input id="ed-momo-name" class="input" type="text" placeholder="NGUYEN VAN AN" value="${escapeHtml(draft.momoName)}" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label class="field-label" for="ed-momo-amount">Số tiền mặc định (tùy chọn)</label>
                <input id="ed-momo-amount" class="input" type="text" inputmode="numeric" placeholder="Để trống nếu nhập sau" value="${escapeHtml(draft.momoAmount)}" />
              </div>
              <div class="field">
                <label class="field-label" for="ed-momo-note">Lời nhắn mặc định (tùy chọn)</label>
                <input id="ed-momo-note" class="input" type="text" maxlength="50" placeholder="VD: Chuyen tien" value="${escapeHtml(draft.momoNote)}" />
              </div>
            </div>
            <div>
              <input id="ed-scan-file" type="file" accept="image/*" class="hidden" />
              <button class="btn btn-secondary btn-sm" data-ed-action="scan-image" type="button">
                ${icons.scanImage(16)}<span>Đọc từ ảnh QR MoMo</span>
              </button>
            </div>`
      }
    `;
  }

  if (draft.type === 'wifi') {
    return `
      <div class="field">
        <label class="field-label" for="ed-ssid">Tên mạng Wi-Fi (SSID) *</label>
        <input id="ed-ssid" class="input" type="text" placeholder="Home_WiFi_5G" value="${escapeHtml(draft.ssid)}" required />
      </div>
      <div class="field">
        <label class="field-label" for="ed-wifi-enc">Bảo mật</label>
        <select id="ed-wifi-enc" class="select">
          <option value="WPA" ${draft.encryption === 'WPA' ? 'selected' : ''}>WPA / WPA2 / WPA3 (Phổ biến nhất)</option>
          <option value="WEP" ${draft.encryption === 'WEP' ? 'selected' : ''}>WEP</option>
          <option value="nopass" ${draft.encryption === 'nopass' ? 'selected' : ''}>Không mật khẩu (Mạng mở)</option>
        </select>
      </div>
      ${
        draft.encryption !== 'nopass'
          ? `<div class="field">
              <label class="field-label" for="ed-wifi-pass">Mật khẩu Wi-Fi</label>
              <div class="input-with-btn">
                <input id="ed-wifi-pass" class="input" type="${draft.showPassword ? 'text' : 'password'}" placeholder="Nhập mật khẩu Wi-Fi" value="${escapeHtml(draft.password)}" />
                <button class="input-inline-btn" data-ed-action="toggle-pass" type="button" aria-label="Hiện hoặc ẩn mật khẩu">
                  ${draft.showPassword ? icons.eyeOff(17) : icons.eye(17)}
                </button>
              </div>
            </div>`
          : ''
      }
      <label class="checkbox-row">
        <input id="ed-wifi-hidden" type="checkbox" ${draft.hidden ? 'checked' : ''} />
        <span>Mạng Wi-Fi ẩn (Hidden SSID)</span>
      </label>
    `;
  }

  if (draft.type === 'vcard') {
    return `
      <div class="field">
        <label class="field-label" for="ed-fullname">Họ và tên *</label>
        <input id="ed-fullname" class="input" type="text" placeholder="Nguyễn Văn An" value="${escapeHtml(draft.fullName)}" required />
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label" for="ed-phone">Số điện thoại</label>
          <input id="ed-phone" class="input" type="tel" placeholder="0901234567" value="${escapeHtml(draft.phone)}" />
        </div>
        <div class="field">
          <label class="field-label" for="ed-email">Email</label>
          <input id="ed-email" class="input" type="email" placeholder="an@example.com" value="${escapeHtml(draft.email)}" />
        </div>
      </div>
      <div class="field-row">
        <div class="field">
          <label class="field-label" for="ed-org">Công ty / Tổ chức</label>
          <input id="ed-org" class="input" type="text" placeholder="Studio Thiết Kế" value="${escapeHtml(draft.org)}" />
        </div>
        <div class="field">
          <label class="field-label" for="ed-job">Chức danh</label>
          <input id="ed-job" class="input" type="text" placeholder="Product Designer" value="${escapeHtml(draft.jobTitle)}" />
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="ed-url">Website</label>
        <input id="ed-url" class="input" type="text" placeholder="https://example.com" value="${escapeHtml(draft.url)}" />
      </div>
      <div class="field">
        <label class="field-label" for="ed-vcard-note">Ghi chú</label>
        <input id="ed-vcard-note" class="input" type="text" placeholder="Rất vui được kết nối!" value="${escapeHtml(draft.vcardNote)}" />
      </div>
    `;
  }

  if (draft.type === 'social') {
    const plat = getSocialPlatformMeta(draft.platform);
    let formattedPreview = '';
    try {
      formattedPreview = draft.handle.trim() ? normalizeSocialUrl(draft.platform, draft.handle) : '';
    } catch {
      formattedPreview = '';
    }
    return `
      <div class="field">
        <span class="field-label">Chọn nền tảng</span>
        <div class="platform-grid">
          ${SOCIAL_PLATFORMS.map(
            (p) => `
            <button
              class="platform-btn ${draft.platform === p.id ? 'active' : ''}"
              style="--plat-color:${p.color}"
              data-ed-action="set-platform"
              data-platform="${p.id}"
              type="button"
            >${escapeHtml(p.label)}</button>`
          ).join('')}
        </div>
      </div>
      <div class="field">
        <label class="field-label" for="ed-social-handle">Số điện thoại / Username / Link *</label>
        <input id="ed-social-handle" class="input" type="text" placeholder="${escapeHtml(plat.placeholder)}" value="${escapeHtml(draft.handle)}" required />
        <span class="field-hint" id="ed-social-preview">${formattedPreview ? `Liên kết: ${escapeHtml(formattedPreview)}` : escapeHtml(plat.hint)}</span>
      </div>
      <div class="field">
        <label class="field-label" for="ed-social-label">Nhãn hiển thị (tùy chọn)</label>
        <input id="ed-social-label" class="input" type="text" placeholder="VD: 0901 234 567" value="${escapeHtml(draft.displayLabel)}" />
      </div>
    `;
  }

  return `
    <div class="field">
      <label class="field-label" for="ed-custom-content">Nội dung mã QR (text / link / payload bất kỳ) *</label>
      <textarea id="ed-custom-content" class="textarea" placeholder="Dán liên kết, văn bản hoặc chuỗi mã QR..." required>${escapeHtml(draft.content)}</textarea>
    </div>
    <div class="field">
      <label class="field-label" for="ed-custom-desc">Mô tả ngắn</label>
      <input id="ed-custom-desc" class="input" type="text" placeholder="VD: Mã giảm giá, link menu quán..." value="${escapeHtml(draft.description)}" />
    </div>
    <div>
      <input id="ed-scan-file" type="file" accept="image/*" class="hidden" />
      <button class="btn btn-secondary btn-sm" data-ed-action="scan-image" type="button">
        ${icons.scanImage(16)}<span>Đọc nội dung từ ảnh QR có sẵn</span>
      </button>
    </div>
  `;
}

function updateEditorDynamicBody(resetScroll = false): void {
  const backdrop = document.getElementById('editor-backdrop');
  const container = document.getElementById('editor-fields-container');
  const form = document.getElementById('editor-form');
  if (!backdrop || !container) {
    renderOverlays();
    return;
  }

  backdrop.querySelectorAll<HTMLElement>('.type-option[data-type]').forEach((opt) => {
    opt.classList.toggle('active', opt.dataset.type === draft.type);
  });

  container.innerHTML = buildEditorTypeFieldsHtml();
  bindEditorDynamicFieldEvents();
  if (resetScroll && form) {
    form.scrollTop = 0;
  }
  void updateEditorPreview();
}

function scheduleEditorPreview(): void {
  if (previewTimer !== null) window.clearTimeout(previewTimer);
  previewTimer = window.setTimeout(() => {
    void updateEditorPreview();
  }, 120);
}

async function updateEditorPreview(): Promise<void> {
  const qrBox = document.getElementById('editor-preview-qr');
  const status = document.getElementById('editor-preview-status');
  if (!qrBox || !status) return;

  try {
    const tempCard = buildCardFromDraft();
    const payload = buildCardPayload(tempCard);
    const svg = await renderQrSvg(payload);
    qrBox.innerHTML = svg;
    status.className = 'preview-status';
    status.textContent = `Mã hợp lệ (${payload.length} ký tự) — quét được ngay cả khi offline.`;
  } catch (err) {
    qrBox.innerHTML = `<span class="field-hint">QR</span>`;
    status.className = 'preview-status error';
    status.textContent = err instanceof Error ? err.message : 'Chưa đủ thông tin để tạo QR.';
  }
}

function bindEditorEvents(): void {
  const backdrop = document.getElementById('editor-backdrop');
  if (!backdrop) return;

  const mountedAt = Date.now();
  let pointerDownOnBackdrop = false;

  backdrop.addEventListener('pointerdown', (e) => {
    pointerDownOnBackdrop = e.target === backdrop;
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      if (pointerDownOnBackdrop && Date.now() - mountedAt > 250) {
        closeEditor();
      }
      pointerDownOnBackdrop = false;
      return;
    }
    pointerDownOnBackdrop = false;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-ed-action]');
    if (!el) return;
    const action = el.dataset.edAction;
    if (action === 'close') {
      closeEditor();
    } else if (action === 'set-type') {
      const nextType = el.dataset.type as QrCardType;
      if (nextType && nextType !== draft.type) {
        draft = createEmptyDraft(nextType);
        const titleEl = document.getElementById('ed-title') as HTMLInputElement | null;
        if (titleEl) titleEl.value = '';
        const pinnedEl = document.getElementById('ed-pinned') as HTMLInputElement | null;
        if (pinnedEl) pinnedEl.checked = false;
        updateEditorDynamicBody(true);
      }
    } else if (action === 'set-momo-mode') {
      const nextMode = el.dataset.mode as MomoQrMode;
      if (nextMode && nextMode !== draft.momoMode) {
        draft.momoMode = nextMode;
        updateEditorDynamicBody(false);
      }
    } else if (action === 'set-platform') {
      const plat = el.dataset.platform as SocialPlatform;
      if (plat && plat !== draft.platform) {
        draft.platform = plat;
        const container = document.getElementById('editor-fields-container');
        container?.querySelectorAll<HTMLElement>('.platform-btn[data-platform]').forEach((b) => {
          b.classList.toggle('active', b.dataset.platform === plat);
        });
        const meta = getSocialPlatformMeta(plat);
        const handleInput = document.getElementById('ed-social-handle') as HTMLInputElement | null;
        if (handleInput) handleInput.placeholder = meta.placeholder;
        const hint = document.getElementById('ed-social-preview');
        if (hint) {
          try {
            hint.textContent = draft.handle.trim()
              ? `Liên kết: ${normalizeSocialUrl(plat, draft.handle)}`
              : meta.hint;
          } catch {
            hint.textContent = meta.hint;
          }
        }
        scheduleEditorPreview();
      }
    } else if (action === 'toggle-pass') {
      draft.showPassword = !draft.showPassword;
      const passEl = document.getElementById('ed-wifi-pass') as HTMLInputElement | null;
      if (passEl) passEl.type = draft.showPassword ? 'text' : 'password';
      el.innerHTML = draft.showPassword ? icons.eyeOff(17) : icons.eye(17);
    } else if (action === 'scan-image') {
      const fileInput = document.getElementById('ed-scan-file') as HTMLInputElement | null;
      fileInput?.click();
    } else if (action === 'save') {
      handleSaveEditor();
    } else if (action === 'delete' && state.editingCardId) {
      const card = state.cards.find((c) => c.id === state.editingCardId);
      if (card && window.confirm(`Xóa thẻ "${card.title}" khỏi ví?`)) {
        const isDemo = Boolean(card.isDemo);
        state.cards = deleteCard(state.cards, card.id);
        if (!isDemo) syncClient.markDirty([], [card.id]);
        closeEditor();
        renderMain();
        showToast('Đã xóa mã QR.');
      }
    } else if (action === 'move-up' && state.editingCardId) {
      const prevOrder = new Map(state.cards.map((c) => [c.id, c.order]));
      state.cards = moveCardOrder(state.cards, state.editingCardId, -1);
      const changedIds = state.cards.filter((c) => !c.isDemo && prevOrder.get(c.id) !== c.order).map((c) => c.id);
      if (changedIds.length > 0) {
        const now = Date.now();
        state.cards = state.cards.map((c) => (changedIds.includes(c.id) ? { ...c, updatedAt: now } : c));
        saveCards(state.cards);
        syncClient.markDirty(changedIds);
      }
      renderMain();
      showToast('Đã đưa thẻ lên trên.');
    } else if (action === 'move-down' && state.editingCardId) {
      const prevOrder = new Map(state.cards.map((c) => [c.id, c.order]));
      state.cards = moveCardOrder(state.cards, state.editingCardId, 1);
      const changedIds = state.cards.filter((c) => !c.isDemo && prevOrder.get(c.id) !== c.order).map((c) => c.id);
      if (changedIds.length > 0) {
        const now = Date.now();
        state.cards = state.cards.map((c) => (changedIds.includes(c.id) ? { ...c, updatedAt: now } : c));
        saveCards(state.cards);
        syncClient.markDirty(changedIds);
      }
      renderMain();
      showToast('Đã đưa thẻ xuống dưới.');
    }
  });

  const titleEl = document.getElementById('ed-title') as HTMLInputElement | null;
  titleEl?.addEventListener('input', () => {
    draft.title = titleEl.value;
    scheduleEditorPreview();
  });

  const pinnedEl = document.getElementById('ed-pinned') as HTMLInputElement | null;
  pinnedEl?.addEventListener('change', () => {
    draft.pinned = pinnedEl.checked;
  });

  bindEditorDynamicFieldEvents();
}

function bindEditorDynamicFieldEvents(): void {
  const bindInput = (id: string, onChange: (val: string) => void) => {
    const el = document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
    if (!el) return;
    el.addEventListener('input', () => {
      onChange(el.value);
      scheduleEditorPreview();
    });
  };

  // VietQR fields
  const bankSearchEl = document.getElementById('ed-bank-search') as HTMLInputElement | null;
  bankSearchEl?.addEventListener('input', () => {
    draft.bankSearch = bankSearchEl.value;
    const select = document.getElementById('ed-bank-bin') as HTMLSelectElement | null;
    if (select) {
      const q = draft.bankSearch.trim().toLowerCase();
      const filtered = VIETNAMESE_BANKS.filter(
        (b) =>
          !q ||
          b.shortName.toLowerCase().includes(q) ||
          b.code.toLowerCase().includes(q) ||
          b.bin.includes(q) ||
          b.name.toLowerCase().includes(q)
      );
      select.innerHTML =
        filtered
          .map(
            (b) =>
              `<option value="${b.bin}" ${draft.bankBin === b.bin ? 'selected' : ''}>${escapeHtml(b.shortName)} (${escapeHtml(b.code)} • ${b.bin})</option>`
          )
          .join('') +
        `<option value="custom" ${draft.bankBin === 'custom' ? 'selected' : ''}>— Nhập mã BIN khác (6 số) —</option>`;
      if (filtered.length > 0 && draft.bankBin !== 'custom' && !filtered.some((b) => b.bin === draft.bankBin)) {
        draft.bankBin = filtered[0].bin;
        select.value = filtered[0].bin;
        scheduleEditorPreview();
      }
    }
  });

  const bankBinEl = document.getElementById('ed-bank-bin') as HTMLSelectElement | null;
  bankBinEl?.addEventListener('change', () => {
    draft.bankBin = bankBinEl.value;
    updateEditorDynamicBody(false);
  });

  bindInput('ed-custom-bin', (v) => {
    draft.customBin = v.replace(/\D/g, '').slice(0, 6);
  });
  bindInput('ed-acc-num', (v) => {
    draft.accountNumber = v;
  });
  bindInput('ed-acc-name', (v) => {
    draft.accountName = v;
  });
  bindInput('ed-amount', (v) => {
    draft.amount = v.replace(/\D/g, '');
  });
  bindInput('ed-note', (v) => {
    draft.note = v;
  });

  // MoMo fields
  bindInput('ed-momo-phone', (v) => {
    draft.momoPhone = v;
  });
  bindInput('ed-momo-name', (v) => {
    draft.momoName = v;
  });
  bindInput('ed-momo-amount', (v) => {
    draft.momoAmount = v.replace(/\D/g, '');
  });
  bindInput('ed-momo-note', (v) => {
    draft.momoNote = v;
  });
  bindInput('ed-momo-raw', (v) => {
    draft.momoRawPayload = v;
    const hint = document.getElementById('ed-momo-link-hint');
    if (hint) {
      if (!v.trim()) {
        hint.textContent = 'Dán chuỗi QR (000201... / 2|99|...) hoặc link me.momo.vn/... lấy từ mục "Nhận tiền" trong app MoMo.';
      } else if (isMomoEmvPayload(v)) {
        hint.textContent = 'Đã nhận diện mã QR Đa năng chuẩn EMVCo (000201...) — quét được cả MoMo lẫn Ngân hàng & đổi nhanh số tiền!';
      } else if (isMomoP2pPayload(v)) {
        hint.textContent = 'Đã nhận diện mã QR MoMo nội bộ (2|99|...) — quét bằng app MoMo & đổi nhanh số tiền.';
      } else {
        try {
          hint.textContent = `Sẽ tạo QR cho: ${normalizeMomoLinkOrPayload(v)}`;
        } catch {
          hint.textContent = 'Dán chuỗi QR (000201... / 2|99|...) hoặc link me.momo.vn/... lấy từ mục "Nhận tiền" trong app MoMo.';
        }
      }
    }
  });

  // Wi-Fi fields
  bindInput('ed-ssid', (v) => {
    draft.ssid = v;
  });
  const wifiEncEl = document.getElementById('ed-wifi-enc') as HTMLSelectElement | null;
  wifiEncEl?.addEventListener('change', () => {
    draft.encryption = wifiEncEl.value as WifiEncryption;
    updateEditorDynamicBody(false);
  });
  bindInput('ed-wifi-pass', (v) => {
    draft.password = v;
  });
  const wifiHiddenEl = document.getElementById('ed-wifi-hidden') as HTMLInputElement | null;
  wifiHiddenEl?.addEventListener('change', () => {
    draft.hidden = wifiHiddenEl.checked;
    scheduleEditorPreview();
  });

  // vCard fields
  bindInput('ed-fullname', (v) => {
    draft.fullName = v;
  });
  bindInput('ed-phone', (v) => {
    draft.phone = v;
  });
  bindInput('ed-email', (v) => {
    draft.email = v;
  });
  bindInput('ed-org', (v) => {
    draft.org = v;
  });
  bindInput('ed-job', (v) => {
    draft.jobTitle = v;
  });
  bindInput('ed-url', (v) => {
    draft.url = v;
  });
  bindInput('ed-vcard-note', (v) => {
    draft.vcardNote = v;
  });

  // Social fields
  bindInput('ed-social-handle', (v) => {
    draft.handle = v;
    const hint = document.getElementById('ed-social-preview');
    if (hint) {
      try {
        hint.textContent = v.trim()
          ? `Liên kết: ${normalizeSocialUrl(draft.platform, v)}`
          : getSocialPlatformMeta(draft.platform).hint;
      } catch {
        hint.textContent = getSocialPlatformMeta(draft.platform).hint;
      }
    }
  });
  bindInput('ed-social-label', (v) => {
    draft.displayLabel = v;
  });

  // Custom fields
  bindInput('ed-custom-content', (v) => {
    draft.content = v;
  });
  bindInput('ed-custom-desc', (v) => {
    draft.description = v;
  });

  const scanFile = document.getElementById('ed-scan-file') as HTMLInputElement | null;
  scanFile?.addEventListener('change', async () => {
    const file = scanFile.files?.[0];
    if (!file) return;
    await handleScanImageFile(file);
    scanFile.value = '';
  });
}

async function handleScanImageFile(file: File): Promise<void> {
  showToast('Đang đọc ảnh QR…');
  try {
    const raw = await decodeQrFromImageFile(file);
    if (!raw) {
      showToast('Không tìm thấy mã QR rõ nét trong ảnh. Hãy thử cắt gọn vùng mã QR rồi chọn lại.');
      return;
    }
    if (draft.type === 'momo') {
      draft.momoMode = 'momo_link';
      draft.momoRawPayload = raw;
    } else {
      draft.content = raw;
    }
    updateEditorDynamicBody(false);
    showToast('Đã đọc nội dung từ ảnh QR!');
  } catch {
    showToast('Không thể giải mã ảnh QR này.');
  }
}

function handleSaveEditor(): void {
  const existing = state.editingCardId
    ? state.cards.find((c) => c.id === state.editingCardId)
    : undefined;
  try {
    const card = buildCardFromDraft(existing);
    // Validate payload builds cleanly
    buildCardPayload(card);
    // Clear demo flag once user saves/edits a card
    delete card.isDemo;
    state.cards = upsertCard(state.cards, card);
    syncClient.markDirty([card.id]);
    closeEditor();
    renderMain();
    showToast(existing ? 'Đã cập nhật mã QR!' : 'Đã lưu mã QR vào ví!');
  } catch (err) {
    showToast(err instanceof Error ? err.message : 'Vui lòng kiểm tra lại thông tin.');
  }
}

function getSyncBadgeDisplay(): { cls: string; label: string } {
  const sync = state.syncStatus;
  if (!sync.enabled) return { cls: '', label: 'Đang tắt' };
  if (sync.kind === 'syncing') return { cls: 'warn', label: 'Đang đồng bộ…' };
  if (sync.kind === 'error') return { cls: 'error', label: 'Lỗi kết nối' };
  if (sync.kind === 'offline') return { cls: 'warn', label: 'Đang Offline' };
  if (sync.kind === 'pending') return { cls: 'warn', label: `Chờ gửi (${sync.pendingCount})` };
  return { cls: 'ok', label: 'Đã đồng bộ' };
}

function updateSyncQrSlotInPlace(): void {
  const slot = document.getElementById('sync-qr-slot');
  const toggleBtn = document.getElementById('toggle-sync-qr-btn');
  if (toggleBtn) {
    const labelSpan = toggleBtn.querySelector('span');
    if (labelSpan) labelSpan.textContent = state.showSyncQr ? 'Ẩn QR ghép máy' : 'Hiện QR ghép máy';
  }
  if (!slot) return;
  if (!state.showSyncQr) {
    slot.innerHTML = '';
    return;
  }
  slot.innerHTML = `<div class="sync-qr-panel">
    <div class="sync-qr-frame" id="sync-qr-frame"><span class="field-hint">Đang tạo QR…</span></div>
    <span class="field-hint" style="text-align:center;">Dùng camera điện thoại khác quét mã này để ghép ví và đồng bộ D1 ngay.</span>
  </div>`;
  const frame = document.getElementById('sync-qr-frame');
  if (frame && state.syncStatus.syncKey) {
    const pairingUrl = `${window.location.origin}${window.location.pathname}?syncKey=${encodeURIComponent(state.syncStatus.syncKey)}`;
    void renderQrSvg(pairingUrl)
      .then((svg) => {
        frame.innerHTML = svg;
      })
      .catch(() => {
        frame.innerHTML = '<span class="field-hint">Không tạo được QR</span>';
      });
  }
}

function updateSettingsSyncUi(): void {
  if (!state.settingsOpen) return;
  const badgeEl = document.getElementById('sync-status-badge');
  const descEl = document.getElementById('sync-status-desc');
  const toggleEl = document.getElementById('sync-enable-toggle') as HTMLInputElement | null;
  const keyEl = document.getElementById('sync-key-value');
  const sync = state.syncStatus;
  const badge = getSyncBadgeDisplay();

  if (badgeEl) {
    badgeEl.className = `sync-badge ${badge.cls}`;
    badgeEl.textContent = badge.label;
  }
  if (descEl) {
    descEl.innerHTML = `Không cần đăng nhập tài khoản — thiết bị dùng <strong>Mã đồng bộ</strong> riêng (máy chủ chỉ lưu mã băm SHA-256).${
      sync.enabled ? `<br/>Lần cuối: <strong>${escapeHtml(formatSyncTime(sync.lastSyncedAt))}</strong>` : ''
    }${sync.lastError ? `<br/><span style="color:var(--danger);">Lỗi: ${escapeHtml(sync.lastError)}</span>` : ''}`;
  }
  if (toggleEl && toggleEl.checked !== sync.enabled) {
    toggleEl.checked = sync.enabled;
  }
  if (keyEl && keyEl.textContent !== sync.syncKey) {
    keyEl.textContent = sync.syncKey;
  }
}

function buildSettingsHtml(): string {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches;
  const sync = state.syncStatus;
  const badge = getSyncBadgeDisplay();

  return `
    <div class="modal-backdrop" id="settings-backdrop">
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Cài đặt và sao lưu">
        <div class="sheet-header">
          <h2 class="sheet-title">Cài đặt & Đồng bộ D1</h2>
          <button class="icon-btn" data-set-action="close" type="button" aria-label="Đóng">${icons.close(18)}</button>
        </div>
        <div class="sheet-body">
          <div class="settings-group">
            <div class="sync-toggle-row">
              <span class="settings-group-title" style="display:inline-flex;align-items:center;gap:6px;">
                ${sync.enabled ? icons.cloud(15) : icons.cloudOff(15)}
                <span>Đồng bộ Cloud (Cloudflare D1)</span>
              </span>
              <span id="sync-status-badge" class="sync-badge ${badge.cls}">${escapeHtml(badge.label)}</span>
            </div>
            <p id="sync-status-desc" class="settings-desc">
              Không cần đăng nhập tài khoản — thiết bị dùng <strong>Mã đồng bộ</strong> riêng (máy chủ chỉ lưu mã băm SHA-256).
              ${sync.enabled ? `<br/>Lần cuối: <strong>${escapeHtml(formatSyncTime(sync.lastSyncedAt))}</strong>` : ''}
              ${sync.lastError ? `<br/><span style="color:var(--danger);">Lỗi: ${escapeHtml(sync.lastError)}</span>` : ''}
            </p>
            <label class="checkbox-row">
              <input id="sync-enable-toggle" type="checkbox" ${sync.enabled ? 'checked' : ''} />
              <span>Bật tự động đồng bộ đa thiết bị</span>
            </label>

            <div class="field">
              <span class="field-label">Mã đồng bộ của ví này</span>
              <div class="sync-key-box">
                <span id="sync-key-value" class="sync-key-value">${escapeHtml(sync.syncKey)}</span>
                <button class="mini-action-btn" data-set-action="copy-sync-key" type="button" title="Chép mã đồng bộ" aria-label="Chép mã đồng bộ">${icons.copy(16)}</button>
              </div>
            </div>

            <div class="settings-btn-row">
              <button class="btn btn-primary btn-sm" data-set-action="sync-now" type="button">${icons.refresh(15)}<span>Đồng bộ ngay</span></button>
              <button id="toggle-sync-qr-btn" class="btn btn-secondary btn-sm" data-set-action="toggle-sync-qr" type="button">${icons.scanImage(15)}<span>${state.showSyncQr ? 'Ẩn QR ghép máy' : 'Hiện QR ghép máy'}</span></button>
              <button class="btn btn-secondary btn-sm" data-set-action="regen-sync-key" type="button">Tạo mã mới</button>
            </div>

            <div id="sync-qr-slot">
              ${
                state.showSyncQr
                  ? `<div class="sync-qr-panel">
                      <div class="sync-qr-frame" id="sync-qr-frame"><span class="field-hint">Đang tạo QR…</span></div>
                      <span class="field-hint" style="text-align:center;">Dùng camera điện thoại khác quét mã này để ghép ví và đồng bộ D1 ngay.</span>
                    </div>`
                  : ''
              }
            </div>

            <div class="field">
              <label class="field-label" for="sync-link-input">Ghép với mã đồng bộ từ máy khác</label>
              <div class="sync-link-row">
                <input id="sync-link-input" class="input" type="text" placeholder="Dán mã đồng bộ (12+ ký tự)..." autocomplete="off" />
                <button class="btn btn-secondary btn-sm" data-set-action="link-sync-key" type="button">${icons.link(15)}<span>Ghép</span></button>
              </div>
            </div>

            <div class="settings-btn-row">
              <button class="btn btn-danger btn-sm" data-set-action="wipe-cloud" type="button">${icons.trash(15)}<span>Xóa bản sao Cloud</span></button>
            </div>
          </div>

          <div class="settings-group">
            <span class="settings-group-title">Trạng thái Offline & Cài đặt App</span>
            <p class="settings-desc">
              ${
                state.swReady
                  ? '✅ Service Worker đã lưu sẵn toàn bộ ứng dụng. Bạn có thể mở và trình chiếu mọi mã QR ngay cả khi bật chế độ máy bay.'
                  : 'ℹ️ Toàn bộ dữ liệu nằm trên thiết bị (localStorage). Khi chạy bản production hoặc deploy Cloudflare, Service Worker sẽ tự lưu offline hoàn toàn.'
              }
            </p>
            ${
              state.installPrompt
                ? `<div class="settings-btn-row"><button class="btn btn-primary btn-sm" data-set-action="install" type="button">${icons.install(16)}<span>Cài Ví QR lên màn hình chính</span></button></div>`
                : isIos && !isStandalone
                  ? `<p class="settings-desc">Trên iPhone/iPad: bấm nút <strong>Chia sẻ</strong> trên Safari → <strong>Thêm vào MH chính</strong> để mở như app thật.</p>`
                  : ''
            }
          </div>

          <div class="settings-group">
            <span class="settings-group-title">Sao lưu & Khôi phục JSON</span>
            <p class="settings-desc">
              Xuất file JSON dự phòng hoặc gộp nhanh danh sách thẻ từ máy khác.
            </p>
            <div class="settings-btn-row">
              <button class="btn btn-secondary btn-sm" data-set-action="export" type="button">${icons.download(16)}<span>Xuất sao lưu JSON</span></button>
              <button class="btn btn-secondary btn-sm" data-set-action="import-merge" type="button">${icons.upload(16)}<span>Nhập (Gộp thêm)</span></button>
              <button class="btn btn-secondary btn-sm" data-set-action="import-replace" type="button">${icons.upload(16)}<span>Nhập (Thay thế)</span></button>
            </div>
            <input id="settings-import-file" type="file" accept=".json,application/json" class="hidden" />
          </div>

          <div class="settings-group">
            <span class="settings-group-title">Dữ liệu mẫu</span>
            <div class="settings-btn-row">
              <button class="btn btn-secondary btn-sm" data-set-action="remove-demos" type="button">Xóa thẻ mẫu</button>
              <button class="btn btn-danger btn-sm" data-set-action="reset-demos" type="button">Khôi phục 4 thẻ mẫu</button>
            </div>
          </div>
        </div>
        <div class="sheet-footer" style="justify-content:flex-end;">
          <button class="btn btn-primary" data-set-action="close" type="button">Xong</button>
        </div>
      </div>
    </div>
  `;
}

function bindSettingsEvents(): void {
  const backdrop = document.getElementById('settings-backdrop');
  if (!backdrop) return;
  let importMode: 'merge' | 'replace' = 'merge';

  const mountedAt = Date.now();
  let pointerDownOnBackdrop = false;

  backdrop.addEventListener('pointerdown', (e) => {
    pointerDownOnBackdrop = e.target === backdrop;
  });

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) {
      if (pointerDownOnBackdrop && Date.now() - mountedAt > 250) {
        closeSettings();
      }
      pointerDownOnBackdrop = false;
      return;
    }
    pointerDownOnBackdrop = false;
  });

  if (state.showSyncQr && state.syncStatus.syncKey) {
    const frame = document.getElementById('sync-qr-frame');
    if (frame) {
      const pairingUrl = `${window.location.origin}${window.location.pathname}?syncKey=${encodeURIComponent(state.syncStatus.syncKey)}`;
      void renderQrSvg(pairingUrl)
        .then((svg) => {
          frame.innerHTML = svg;
        })
        .catch(() => {
          frame.innerHTML = '<span class="field-hint">Không tạo được QR</span>';
        });
    }
  }

  const enableToggle = document.getElementById('sync-enable-toggle') as HTMLInputElement | null;
  enableToggle?.addEventListener('change', () => {
    syncClient.setEnabled(enableToggle.checked);
  });

  const fileInput = document.getElementById('settings-import-file') as HTMLInputElement | null;
  fileInput?.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = parseBackupJson(text);
      if (importMode === 'replace') {
        const deletedIds = state.cards.filter((c) => !c.isDemo).map((c) => c.id);
        state.cards = imported;
        saveCards(state.cards);
        syncClient.markDirty(
          imported.filter((c) => !c.isDemo).map((c) => c.id),
          deletedIds
        );
        showToast(`Đã thay thế bằng ${imported.length} mã QR.`);
      } else {
        const existingIds = new Set(state.cards.map((c) => c.id));
        const added = imported.map((c, i) => ({
          ...c,
          id: existingIds.has(c.id) ? generateId() : c.id,
          order: state.cards.length + i,
          updatedAt: Date.now(),
        }));
        const merged = [...state.cards, ...added];
        state.cards = sortCards(merged);
        saveCards(state.cards);
        syncClient.markDirty(added.filter((c) => !c.isDemo).map((c) => c.id));
        showToast(`Đã gộp thêm ${imported.length} mã QR.`);
      }
      closeSettings();
      renderMain();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Lỗi đọc file sao lưu.');
    } finally {
      fileInput.value = '';
    }
  });

  backdrop.querySelectorAll<HTMLElement>('[data-set-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.setAction;
      if (action === 'close') {
        state.showSyncQr = false;
        closeSettings();
      } else if (action === 'copy-sync-key') {
        void copyText(state.syncStatus.syncKey, 'Đã chép mã đồng bộ!');
      } else if (action === 'toggle-sync-qr') {
        state.showSyncQr = !state.showSyncQr;
        updateSyncQrSlotInPlace();
      } else if (action === 'sync-now') {
        if (!state.syncStatus.enabled) {
          syncClient.setEnabled(true);
        } else {
          void syncClient.syncNow({ manual: true, forceFullPush: state.syncStatus.lastSyncedAt === 0 });
        }
      } else if (action === 'regen-sync-key') {
        if (window.confirm('Tạo mã đồng bộ mới sẽ ngắt liên kết với các thiết bị đang dùng mã cũ. Tiếp tục?')) {
          syncClient.regenerateSyncKey();
          state.showSyncQr = false;
          updateSettingsSyncUi();
          updateSyncQrSlotInPlace();
          showToast('Đã tạo mã đồng bộ mới!');
        }
      } else if (action === 'link-sync-key') {
        const input = document.getElementById('sync-link-input') as HTMLInputElement | null;
        const val = input?.value || '';
        void syncClient.linkSyncKey(val).then((res) => {
          if (!res.ok) {
            showToast(res.error || 'Mã đồng bộ không hợp lệ.');
          } else {
            showToast('Đã ghép mã đồng bộ và kích hoạt Cloud D1!');
          }
        });
      } else if (action === 'wipe-cloud') {
        if (window.confirm('Xóa toàn bộ bản sao dữ liệu trên Cloud D1 của mã đồng bộ này? Dữ liệu trên máy hiện tại vẫn giữ nguyên.')) {
          void syncClient.wipeCloudWorkspace();
        }
      } else if (action === 'install') {
        void triggerInstall();
      } else if (action === 'export') {
        const json = exportBackupJson(state.cards);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const date = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = `vi-qr-backup-${date}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast('Đã xuất file sao lưu JSON!');
      } else if (action === 'import-merge') {
        importMode = 'merge';
        fileInput?.click();
      } else if (action === 'import-replace') {
        importMode = 'replace';
        fileInput?.click();
      } else if (action === 'remove-demos') {
        state.cards = removeDemoCards(state.cards);
        renderMain();
        showToast('Đã xóa các thẻ mẫu.');
      } else if (action === 'reset-demos') {
        if (window.confirm('Thay thế toàn bộ ví hiện tại bằng 4 thẻ mẫu mặc định?')) {
          const deletedIds = state.cards.filter((c) => !c.isDemo).map((c) => c.id);
          state.cards = sortCards(createDemoCards());
          saveCards(state.cards);
          if (deletedIds.length > 0) syncClient.markDirty([], deletedIds);
          closeSettings();
          renderMain();
          showToast('Đã khôi phục 4 thẻ mẫu.');
        }
      }
    });
  });
}

async function triggerInstall(): Promise<void> {
  if (!state.installPrompt) return;
  await state.installPrompt.prompt();
  const choice = await state.installPrompt.userChoice;
  state.installPrompt = null;
  renderMain();
  if (choice.outcome === 'accepted') {
    showToast('Cảm ơn bạn đã cài đặt Ví QR!');
  }
}

// Delegated events for main screen
appRoot.addEventListener('click', (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action]');
  if (!target) return;
  const action = target.dataset.action;

  if (action === 'toggle-theme') {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    saveTheme(state.theme);
    applyTheme();
    renderMain();
  } else if (action === 'install') {
    void triggerInstall();
  } else if (action === 'open-settings') {
    openSettings();
  } else if (action === 'set-filter') {
    state.filter = (target.dataset.filter as FilterType) || 'all';
    renderMain();
  } else if (action === 'clear-search') {
    state.search = '';
    renderMain();
  } else if (action === 'remove-demos') {
    state.cards = removeDemoCards(state.cards);
    renderMain();
    showToast('Đã xóa thẻ mẫu.');
  } else if (action === 'open-add') {
    const initial: QrCardType = state.filter === 'all' ? 'vietqr' : state.filter;
    openEditor(null, initial);
  } else if (action === 'toggle-pin') {
    e.stopPropagation();
    const id = target.dataset.id;
    if (id) {
      const before = state.cards.find((c) => c.id === id);
      state.cards = togglePinCard(state.cards, id);
      if (before && !before.isDemo) {
        syncClient.markDirty([id]);
      }
      renderMain();
    }
  } else if (action === 'quick-copy') {
    e.stopPropagation();
    const id = target.dataset.id;
    const card = state.cards.find((c) => c.id === id);
    if (card) {
      try {
        void copyText(getCardCopyText(card), 'Đã sao chép!');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Không thể sao chép');
      }
    }
  } else if (action === 'open-scan') {
    const id = target.dataset.id;
    if (id) openScanModal(id);
  }
});

appRoot.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    const cardEl = (e.target as HTMLElement).closest<HTMLElement>('.wallet-card[data-id]');
    if (cardEl && e.target === cardEl) {
      e.preventDefault();
      openScanModal(cardEl.dataset.id!);
    }
  }
});

// Global keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (state.editorOpen) closeEditor();
    else if (state.settingsOpen) closeSettings();
    else if (state.scanCardId) closeScanModal();
  } else if (state.scanCardId && !state.editorOpen && !state.settingsOpen) {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    if (e.key === 'ArrowLeft') stepScanCard(-1);
    else if (e.key === 'ArrowRight') stepScanCard(1);
  }
});

// Online/Offline & Install prompt listeners
window.addEventListener('online', () => {
  state.online = true;
  renderMain();
});
window.addEventListener('offline', () => {
  state.online = false;
  renderMain();
});
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  state.installPrompt = e as BeforeInstallPromptEvent;
  renderMain();
});
window.addEventListener('appinstalled', () => {
  state.installPrompt = null;
  renderMain();
});

// Handle URL shortcuts (?type=vietqr, ?type=wifi, ?action=add, ?syncKey=...)
function applyUrlShortcut(): void {
  const params = new URLSearchParams(window.location.search);
  const syncKeyParam = params.get('syncKey');
  if (syncKeyParam) {
    params.delete('syncKey');
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ''}${window.location.hash}`;
    window.history.replaceState({}, '', cleanUrl);
    void syncClient.linkSyncKey(syncKeyParam).then((res) => {
      if (res.ok) showToast('Đã ghép mã đồng bộ Cloud D1 từ liên kết!');
      else showToast(res.error || 'Mã đồng bộ trong liên kết không hợp lệ.');
    });
  }
  const typeParam = params.get('type');
  const actionParam = params.get('action');
  if (typeParam && ['vietqr', 'momo', 'wifi', 'vcard', 'social', 'custom'].includes(typeParam)) {
    state.filter = typeParam as QrCardType;
  }
  if (actionParam === 'add') {
    openEditor(null, state.filter === 'all' ? 'vietqr' : state.filter);
  }
}

// Service Worker registration
function registerServiceWorker(): void {
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          if (reg.active || reg.installing || reg.waiting) {
            state.swReady = true;
            updateHeaderStatusPill();
          }
          return navigator.serviceWorker.ready;
        })
        .then(() => {
          state.swReady = true;
          updateHeaderStatusPill();
        })
        .catch(() => {
          // ignore SW registration failure in unsupported contexts
        });
    });
  }
}

applyTheme();
syncClient.start();
renderMain();
applyUrlShortcut();
registerServiceWorker();
