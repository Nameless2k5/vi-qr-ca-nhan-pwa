export type QrCardType = 'vietqr' | 'momo' | 'wifi' | 'vcard' | 'social' | 'custom';

export type MomoQrMode = 'momo_p2p' | 'momo_vietqr' | 'momo_link';

export interface MomoData {
  mode: MomoQrMode;
  phone: string;
  accountName: string;
  amount?: string;
  note?: string;
  rawPayload?: string;
}

export type SocialPlatform =
  | 'zalo'
  | 'facebook'
  | 'messenger'
  | 'instagram'
  | 'tiktok'
  | 'telegram'
  | 'linkedin'
  | 'youtube'
  | 'website';

export type WifiEncryption = 'WPA' | 'WEP' | 'nopass';

export interface VietQrData {
  bankBin: string;
  bankShortName: string;
  accountNumber: string;
  accountName: string;
  amount?: string;
  note?: string;
  serviceCode?: 'QRIBFTTA' | 'QRIBFTTC';
}

export interface WifiData {
  ssid: string;
  password: string;
  encryption: WifiEncryption;
  hidden: boolean;
}

export interface VCardData {
  fullName: string;
  phone: string;
  email: string;
  org: string;
  title: string;
  url: string;
  note: string;
}

export interface SocialData {
  platform: SocialPlatform;
  handle: string;
  displayLabel?: string;
}

export interface CustomData {
  content: string;
  description?: string;
}

export interface BaseQrCard {
  id: string;
  type: QrCardType;
  title: string;
  pinned: boolean;
  isDemo?: boolean;
  createdAt: number;
  updatedAt: number;
  order: number;
  accentColor?: string;
}

export interface VietQrCard extends BaseQrCard {
  type: 'vietqr';
  data: VietQrData;
}

export interface WifiCard extends BaseQrCard {
  type: 'wifi';
  data: WifiData;
}

export interface VCardCard extends BaseQrCard {
  type: 'vcard';
  data: VCardData;
}

export interface SocialCard extends BaseQrCard {
  type: 'social';
  data: SocialData;
}

export interface CustomCard extends BaseQrCard {
  type: 'custom';
  data: CustomData;
}

export interface MomoCard extends BaseQrCard {
  type: 'momo';
  data: MomoData;
}

export type QrCard = VietQrCard | MomoCard | WifiCard | VCardCard | SocialCard | CustomCard;

export interface VietQrRuntimeOverride {
  amount?: string;
  note?: string;
}

export interface BankInfo {
  bin: string;
  code: string;
  shortName: string;
  name: string;
  color: string;
}

export interface SyncQrCardDTO {
  id: string;
  type: QrCardType;
  title: string;
  pinned: boolean;
  order: number;
  accentColor?: string;
  data: QrCard['data'] | Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

export interface SyncMeta {
  enabled: boolean;
  syncKey: string;
  lastSyncedAt: number;
  lastError: string | null;
  dirtyIds: string[];
  tombstones: Record<string, number>;
}

export type SyncStatusKind =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'pending'
  | 'offline'
  | 'error';

export interface SyncStatusSnapshot {
  kind: SyncStatusKind;
  online: boolean;
  enabled: boolean;
  pendingCount: number;
  lastSyncedAt: number;
  lastError: string | null;
  syncKey: string;
}

export interface SyncApiResponse {
  ok: boolean;
  serverTime?: number;
  pushedCount?: number;
  delta?: {
    cards: SyncQrCardDTO[];
  };
  error?: string;
}
