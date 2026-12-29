import type { MomoQrMode, QrCard, QrCardType, SocialPlatform, SyncMeta, SyncQrCardDTO, WifiEncryption } from '../types.ts';
import { sortCards } from './storage.ts';

export const SYNC_META_KEY = 'vi_qr_wallet_sync_v1';
const SYNC_KEY_RE = /^[A-Za-z0-9_-]{12,128}$/;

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

export function generateSyncKey(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function normalizeSyncKey(raw: string): string {
  return raw.trim().replace(/\s+/g, '');
}

export function isValidSyncKey(raw: string): boolean {
  return SYNC_KEY_RE.test(normalizeSyncKey(raw));
}

export function createDefaultSyncMeta(): SyncMeta {
  return {
    enabled: false,
    syncKey: generateSyncKey(),
    lastSyncedAt: 0,
    lastError: null,
    dirtyIds: [],
    tombstones: {},
  };
}

export function loadSyncMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(SYNC_META_KEY);
    if (!raw) {
      const meta = createDefaultSyncMeta();
      saveSyncMeta(meta);
      return meta;
    }
    const parsed = JSON.parse(raw) as Partial<SyncMeta>;
    const syncKey =
      typeof parsed.syncKey === 'string' && isValidSyncKey(parsed.syncKey)
        ? normalizeSyncKey(parsed.syncKey)
        : generateSyncKey();
    const dirtyIds = Array.isArray(parsed.dirtyIds)
      ? parsed.dirtyIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];
    const tombstones: Record<string, number> = {};
    if (parsed.tombstones && typeof parsed.tombstones === 'object') {
      for (const [k, v] of Object.entries(parsed.tombstones)) {
        if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
          tombstones[k] = v;
        }
      }
    }
    return {
      enabled: Boolean(parsed.enabled),
      syncKey,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'number' && Number.isFinite(parsed.lastSyncedAt)
        ? parsed.lastSyncedAt
        : 0,
      lastError: typeof parsed.lastError === 'string' ? parsed.lastError : null,
      dirtyIds: Array.from(new Set(dirtyIds)),
      tombstones,
    };
  } catch {
    return createDefaultSyncMeta();
  }
}

export function saveSyncMeta(meta: SyncMeta): void {
  try {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage quota errors
  }
}

export function markCardsDirty(
  meta: SyncMeta,
  activeIds: string[],
  deletedIds: string[] = [],
  now: number = Date.now()
): SyncMeta {
  const dirtySet = new Set(meta.dirtyIds);
  const tombstones: Record<string, number> = { ...meta.tombstones };

  for (const id of activeIds) {
    if (!id) continue;
    dirtySet.add(id);
    delete tombstones[id];
  }

  for (const id of deletedIds) {
    if (!id) continue;
    dirtySet.add(id);
    tombstones[id] = now;
  }

  return {
    ...meta,
    dirtyIds: Array.from(dirtySet),
    tombstones,
    lastError: null,
  };
}

export function cardToSyncDto(card: QrCard): SyncQrCardDTO {
  return {
    id: card.id,
    type: card.type,
    title: card.title,
    pinned: card.pinned,
    order: card.order,
    accentColor: card.accentColor,
    data: card.data,
    createdAt: card.createdAt,
    updatedAt: card.updatedAt,
    deletedAt: null,
  };
}

export interface SyncPushResult {
  payload: {
    since: number;
    cards: SyncQrCardDTO[];
  };
  pushedIds: string[];
  pushedTimestamps: Record<string, number>;
}

export function buildSyncPushPayload(
  localCards: QrCard[],
  meta: SyncMeta,
  forceFullPush = false
): SyncPushResult {
  const cardById = new Map<string, QrCard>();
  for (const card of localCards) {
    // Keep unedited demo templates local-only
    if (card.isDemo) continue;
    cardById.set(card.id, card);
  }

  const targetIds = forceFullPush
    ? new Set<string>([...cardById.keys(), ...Object.keys(meta.tombstones)])
    : new Set<string>(meta.dirtyIds);

  const cardsToPush: SyncQrCardDTO[] = [];
  const pushedIds: string[] = [];
  const pushedTimestamps: Record<string, number> = {};

  for (const id of targetIds) {
    const active = cardById.get(id);
    if (active) {
      const dto = cardToSyncDto(active);
      cardsToPush.push(dto);
      pushedIds.push(id);
      pushedTimestamps[id] = dto.updatedAt;
      continue;
    }

    const deletedAt = meta.tombstones[id];
    if (typeof deletedAt === 'number' && deletedAt > 0) {
      cardsToPush.push({
        id,
        type: 'custom',
        title: 'Deleted',
        pinned: false,
        order: 0,
        data: {},
        createdAt: deletedAt,
        updatedAt: deletedAt,
        deletedAt,
      });
      pushedIds.push(id);
      pushedTimestamps[id] = deletedAt;
    }
  }

  return {
    payload: {
      since: forceFullPush ? 0 : meta.lastSyncedAt,
      cards: cardsToPush,
    },
    pushedIds,
    pushedTimestamps,
  };
}

export function clearSyncedOutbox(
  currentMeta: SyncMeta,
  localCards: QrCard[],
  pushedTimestamps: Record<string, number>,
  serverTime: number
): SyncMeta {
  const cardById = new Map(localCards.map((c) => [c.id, c]));
  const remainingDirty = currentMeta.dirtyIds.filter((id) => {
    const pushedTs = pushedTimestamps[id];
    if (pushedTs === undefined) return true;
    const localCard = cardById.get(id);
    if (localCard) {
      // Keep dirty if modified again while request was in flight
      return localCard.updatedAt > pushedTs;
    }
    const tombTs = currentMeta.tombstones[id];
    if (typeof tombTs === 'number') {
      return tombTs > pushedTs;
    }
    return false;
  });

  return {
    ...currentMeta,
    dirtyIds: remainingDirty,
    lastSyncedAt: serverTime,
    lastError: null,
  };
}

function dtoToQrCard(dto: SyncQrCardDTO): QrCard | null {
  if (!dto || !VALID_TYPES.has(dto.type) || !dto.data || typeof dto.data !== 'object') {
    return null;
  }
  const d = dto.data as Record<string, unknown>;
  const base = {
    id: dto.id,
    title: typeof dto.title === 'string' && dto.title.trim() ? dto.title.trim() : 'Mã QR',
    pinned: Boolean(dto.pinned),
    order: typeof dto.order === 'number' && Number.isFinite(dto.order) ? dto.order : 0,
    accentColor: typeof dto.accentColor === 'string' && dto.accentColor ? dto.accentColor : undefined,
    createdAt: typeof dto.createdAt === 'number' && Number.isFinite(dto.createdAt) ? dto.createdAt : Date.now(),
    updatedAt: typeof dto.updatedAt === 'number' && Number.isFinite(dto.updatedAt) ? dto.updatedAt : Date.now(),
  };

  switch (dto.type) {
    case 'vietqr': {
      const bankBin = typeof d.bankBin === 'string' ? d.bankBin.replace(/\D/g, '') : '';
      const accountNumber = typeof d.accountNumber === 'string' ? d.accountNumber.trim() : '';
      if (!/^\d{6}$/.test(bankBin) || !accountNumber) return null;
      return {
        ...base,
        type: 'vietqr',
        data: {
          bankBin,
          bankShortName: typeof d.bankShortName === 'string' && d.bankShortName ? d.bankShortName : bankBin,
          accountNumber,
          accountName: typeof d.accountName === 'string' ? d.accountName : '',
          amount: typeof d.amount === 'string' ? d.amount : '',
          note: typeof d.note === 'string' ? d.note : '',
          serviceCode: d.serviceCode === 'QRIBFTTC' ? 'QRIBFTTC' : 'QRIBFTTA',
        },
      };
    }
    case 'momo': {
      const modeRaw = typeof d.mode === 'string' ? d.mode : 'momo_p2p';
      const mode: MomoQrMode = VALID_MOMO_MODES.has(modeRaw as MomoQrMode)
        ? (modeRaw as MomoQrMode)
        : 'momo_p2p';
      const phone = typeof d.phone === 'string' ? d.phone.trim() : '';
      const rawPayload = typeof d.rawPayload === 'string' ? d.rawPayload.trim() : '';
      if (mode === 'momo_link' ? !rawPayload : !phone) return null;
      return {
        ...base,
        type: 'momo',
        data: {
          mode,
          phone,
          accountName: typeof d.accountName === 'string' ? d.accountName : '',
          amount: typeof d.amount === 'string' ? d.amount : '',
          note: typeof d.note === 'string' ? d.note : '',
          rawPayload: rawPayload || undefined,
        },
      };
    }
    case 'wifi': {
      const ssid = typeof d.ssid === 'string' ? d.ssid.trim() : '';
      if (!ssid) return null;
      const enc = typeof d.encryption === 'string' && VALID_WIFI_ENC.has(d.encryption as WifiEncryption)
        ? (d.encryption as WifiEncryption)
        : 'WPA';
      return {
        ...base,
        type: 'wifi',
        data: {
          ssid,
          password: typeof d.password === 'string' ? d.password : '',
          encryption: enc,
          hidden: Boolean(d.hidden),
        },
      };
    }
    case 'vcard': {
      const fullName = typeof d.fullName === 'string' ? d.fullName.trim() : '';
      if (!fullName) return null;
      return {
        ...base,
        type: 'vcard',
        data: {
          fullName,
          phone: typeof d.phone === 'string' ? d.phone : '',
          email: typeof d.email === 'string' ? d.email : '',
          org: typeof d.org === 'string' ? d.org : '',
          title: typeof d.title === 'string' ? d.title : '',
          url: typeof d.url === 'string' ? d.url : '',
          note: typeof d.note === 'string' ? d.note : '',
        },
      };
    }
    case 'social': {
      const handle = typeof d.handle === 'string' ? d.handle.trim() : '';
      if (!handle) return null;
      const platform =
        typeof d.platform === 'string' && VALID_SOCIAL.has(d.platform as SocialPlatform)
          ? (d.platform as SocialPlatform)
          : 'website';
      return {
        ...base,
        type: 'social',
        data: {
          platform,
          handle,
          displayLabel: typeof d.displayLabel === 'string' && d.displayLabel ? d.displayLabel : undefined,
        },
      };
    }
    case 'custom': {
      const content = typeof d.content === 'string' ? d.content.trim() : '';
      if (!content) return null;
      return {
        ...base,
        type: 'custom',
        data: {
          content,
          description: typeof d.description === 'string' && d.description ? d.description : undefined,
        },
      };
    }
  }
}

export interface MergeResult {
  cards: QrCard[];
  tombstones: Record<string, number>;
  changed: boolean;
}

export function mergeRemoteDelta(
  localCards: QrCard[],
  localTombstones: Record<string, number>,
  remoteCards: SyncQrCardDTO[]
): MergeResult {
  const byId = new Map<string, QrCard>(localCards.map((c) => [c.id, c]));
  const tombstones: Record<string, number> = { ...localTombstones };
  let changed = false;

  for (const remote of remoteCards) {
    if (!remote || !remote.id) continue;
    const local = byId.get(remote.id);

    if (remote.deletedAt !== null && remote.deletedAt !== undefined) {
      const prevTomb = tombstones[remote.id] || 0;
      if (remote.updatedAt > prevTomb) {
        tombstones[remote.id] = remote.updatedAt;
      }
      if (local && remote.updatedAt >= local.updatedAt) {
        byId.delete(remote.id);
        changed = true;
      }
      continue;
    }

    const localTomb = tombstones[remote.id] || 0;
    if (localTomb >= remote.updatedAt) {
      continue;
    }

    const converted = dtoToQrCard(remote);
    if (!converted) continue;

    if (!local || remote.updatedAt > local.updatedAt) {
      byId.set(converted.id, converted);
      if (localTomb > 0) {
        delete tombstones[remote.id];
      }
      changed = true;
    }
  }

  return {
    cards: changed ? sortCards(Array.from(byId.values())) : localCards,
    tombstones,
    changed,
  };
}
