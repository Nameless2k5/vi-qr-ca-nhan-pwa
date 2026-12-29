/**
 * Ví QR Cá Nhân — Cloudflare Worker Sync API
 * - Offline-first delta sync backed by Cloudflare D1
 * - Zero-login workspace isolation via SHA-256 hash of Bearer Sync Key
 * - Last-Write-Wins (LWW) conflict resolution with soft-delete tombstones
 * - Static Assets fallback for the PWA
 */

interface RuntimeBindings {
  DB: D1Database;
  ASSETS?: Fetcher;
}

type QrCardType = 'vietqr' | 'momo' | 'wifi' | 'vcard' | 'social' | 'custom';
type MomoQrMode = 'momo_p2p' | 'momo_vietqr' | 'momo_link';
type WifiEncryption = 'WPA' | 'WEP' | 'nopass';
type SocialPlatform =
  | 'zalo'
  | 'facebook'
  | 'messenger'
  | 'instagram'
  | 'tiktok'
  | 'telegram'
  | 'linkedin'
  | 'youtube'
  | 'website';

interface SyncQrCardDTO {
  id: string;
  type: QrCardType;
  title: string;
  pinned: boolean;
  order: number;
  accentColor?: string;
  data: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
}

interface QrCardRow {
  id: string;
  workspace_id: string;
  type: string;
  title: string;
  pinned: number;
  sort_order: number;
  accent_color: string;
  data_json: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

const MAX_BODY_BYTES = 524_288; // 512 KiB
const MAX_CARDS_PER_PUSH = 300;
const ID_RE = /^[A-Za-z0-9_-]{3,120}$/;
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

const encoder = new TextEncoder();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

function logEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  data: Record<string, unknown> = {}
): void {
  const payload = JSON.stringify({ level, event, ts: new Date().toISOString(), ...data });
  if (level === 'error') console.error(payload);
  else if (level === 'warn') console.warn(payload);
  else console.log(payload);
}

function jsonRes(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
    },
  });
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function extractWorkspaceId(request: Request): Promise<string | null> {
  const auth = request.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const rawKey = auth.slice(7).trim();
  if (!SYNC_KEY_RE.test(rawKey)) return null;
  return sha256Hex(rawKey);
}

function clampStr(v: unknown, maxLen: number): string {
  return typeof v === 'string' ? v.trim().slice(0, maxLen) : '';
}

function clampInt(v: unknown, min: number, max: number, fallback = 0): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeCardData(type: QrCardType, rawData: unknown): Record<string, unknown> | null {
  if (!rawData || typeof rawData !== 'object') return null;
  const d = rawData as Record<string, unknown>;

  switch (type) {
    case 'vietqr': {
      const bankBin = clampStr(d.bankBin, 16).replace(/\D/g, '');
      const accountNumber = clampStr(d.accountNumber, 40).replace(/\s+/g, '');
      if (!/^\d{6}$/.test(bankBin) || !accountNumber) return null;
      return {
        bankBin,
        bankShortName: clampStr(d.bankShortName, 60) || bankBin,
        accountNumber,
        accountName: clampStr(d.accountName, 100),
        amount: clampStr(d.amount, 16).replace(/\D/g, ''),
        note: clampStr(d.note, 80),
        serviceCode: d.serviceCode === 'QRIBFTTC' ? 'QRIBFTTC' : 'QRIBFTTA',
      };
    }
    case 'momo': {
      const modeRaw = clampStr(d.mode, 20) as MomoQrMode;
      const mode: MomoQrMode = VALID_MOMO_MODES.has(modeRaw) ? modeRaw : 'momo_p2p';
      const phone = clampStr(d.phone, 24).replace(/[\s().-]/g, '');
      const rawPayload = clampStr(d.rawPayload, 2000);
      if (mode === 'momo_link' ? !rawPayload : !phone) return null;
      const out: Record<string, unknown> = {
        mode,
        phone,
        accountName: clampStr(d.accountName, 100),
        amount: clampStr(d.amount, 16).replace(/\D/g, ''),
        note: clampStr(d.note, 80),
      };
      if (rawPayload) out.rawPayload = rawPayload;
      return out;
    }
    case 'wifi': {
      const ssid = clampStr(d.ssid, 64);
      if (!ssid) return null;
      const encRaw = clampStr(d.encryption, 12) as WifiEncryption;
      const encryption: WifiEncryption = VALID_WIFI_ENC.has(encRaw) ? encRaw : 'WPA';
      return {
        ssid,
        password: encryption === 'nopass' ? '' : (typeof d.password === 'string' ? d.password.slice(0, 128) : ''),
        encryption,
        hidden: Boolean(d.hidden),
      };
    }
    case 'vcard': {
      const fullName = clampStr(d.fullName, 100);
      if (!fullName) return null;
      return {
        fullName,
        phone: clampStr(d.phone, 40),
        email: clampStr(d.email, 120),
        org: clampStr(d.org, 120),
        title: clampStr(d.title, 100),
        url: clampStr(d.url, 300),
        note: clampStr(d.note, 300),
      };
    }
    case 'social': {
      const handle = clampStr(d.handle, 300);
      if (!handle) return null;
      const platRaw = clampStr(d.platform, 20) as SocialPlatform;
      const platform: SocialPlatform = VALID_SOCIAL.has(platRaw) ? platRaw : 'website';
      const displayLabel = clampStr(d.displayLabel, 80);
      return displayLabel ? { platform, handle, displayLabel } : { platform, handle };
    }
    case 'custom': {
      const content = clampStr(d.content, 2000);
      if (!content) return null;
      const description = clampStr(d.description, 160);
      return description ? { content, description } : { content };
    }
  }
}

function sanitizeIncomingCard(raw: unknown, now: number): SyncQrCardDTO | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  if (!ID_RE.test(id)) return null;

  const type = clampStr(obj.type, 16) as QrCardType;
  if (!VALID_TYPES.has(type)) return null;

  const maxTs = now + 60_000;
  const updatedAt = clampInt(obj.updatedAt, 1, maxTs, now);
  const createdAt = clampInt(obj.createdAt, 1, maxTs, updatedAt);
  const deletedAt =
    obj.deletedAt === null || obj.deletedAt === undefined
      ? null
      : clampInt(obj.deletedAt, 1, maxTs, updatedAt);

  // For soft-delete tombstones, accept minimal data so deletion always propagates cleanly
  let data: Record<string, unknown>;
  if (deletedAt !== null) {
    const validated = sanitizeCardData(type, obj.data);
    data = validated ?? {};
  } else {
    const validated = sanitizeCardData(type, obj.data);
    if (!validated) return null;
    data = validated;
  }

  return {
    id,
    type,
    title: clampStr(obj.title, 100) || 'Mã QR',
    pinned: Boolean(obj.pinned),
    order: clampInt(obj.order, 0, 10_000, 0),
    accentColor: clampStr(obj.accentColor, 20),
    data,
    createdAt,
    updatedAt,
    deletedAt,
  };
}

function mapRowToDto(row: QrCardRow): SyncQrCardDTO {
  let data: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(row.data_json || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      data = parsed as Record<string, unknown>;
    }
  } catch {
    data = {};
  }
  return {
    id: row.id,
    type: (VALID_TYPES.has(row.type as QrCardType) ? row.type : 'custom') as QrCardType,
    title: row.title,
    pinned: Boolean(row.pinned),
    order: row.sort_order,
    accentColor: row.accent_color || undefined,
    data,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

async function readJsonWithLimit(request: Request): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get('Content-Length') || '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    return null;
  }
  if (!request.body) return {};
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder().decode(combined);
  if (!text.trim()) return {};
  const parsed: unknown = JSON.parse(text);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : null;
}

async function queryDeltaCards(
  db: D1Database,
  workspaceId: string,
  since: number
): Promise<SyncQrCardDTO[]> {
  const res =
    since > 0
      ? await db
          .prepare(
            `SELECT id, workspace_id, type, title, pinned, sort_order, accent_color, data_json, created_at, updated_at, deleted_at
             FROM qr_cards
             WHERE workspace_id = ? AND updated_at > ?
             ORDER BY updated_at ASC
             LIMIT 1000`
          )
          .bind(workspaceId, since)
          .all<QrCardRow>()
      : await db
          .prepare(
            `SELECT id, workspace_id, type, title, pinned, sort_order, accent_color, data_json, created_at, updated_at, deleted_at
             FROM qr_cards
             WHERE workspace_id = ?
             ORDER BY pinned DESC, sort_order ASC, updated_at DESC
             LIMIT 1000`
          )
          .bind(workspaceId)
          .all<QrCardRow>();

  return (res.results || []).map(mapRowToDto);
}

export default {
  async fetch(request: Request, env: RuntimeBindings): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (path.startsWith('/api/') && method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    try {
      if (path === '/api/health' && method === 'GET') {
        const check = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
        return jsonRes({
          ok: true,
          service: 'vi-qr-wallet-sync',
          d1: check?.ok === 1,
          timestamp: Date.now(),
        });
      }

      if (path === '/api/sync' && method === 'GET') {
        const workspaceId = await extractWorkspaceId(request);
        if (!workspaceId) {
          return jsonRes({ ok: false, error: 'Thiếu hoặc sai định dạng Bearer Sync Key.' }, 401);
        }
        const since = clampInt(url.searchParams.get('since'), 0, 9_999_999_999_999, 0);
        const ws = await env.DB.prepare('SELECT id FROM sync_workspaces WHERE id = ?')
          .bind(workspaceId)
          .first<{ id: string }>();

        const cards = ws ? await queryDeltaCards(env.DB, workspaceId, since) : [];
        return jsonRes({
          ok: true,
          serverTime: Date.now(),
          workspaceExists: Boolean(ws),
          delta: { cards },
        });
      }

      if (path === '/api/sync' && method === 'POST') {
        const workspaceId = await extractWorkspaceId(request);
        if (!workspaceId) {
          return jsonRes({ ok: false, error: 'Thiếu hoặc sai định dạng Bearer Sync Key.' }, 401);
        }

        let body: Record<string, unknown> | null;
        try {
          body = await readJsonWithLimit(request);
        } catch {
          return jsonRes({ ok: false, error: 'JSON body không hợp lệ.' }, 400);
        }
        if (!body) {
          return jsonRes({ ok: false, error: 'Payload quá lớn hoặc không hợp lệ (tối đa 512 KiB).' }, 413);
        }

        const now = Date.now();
        const since = clampInt(body.since, 0, 9_999_999_999_999, 0);
        const rawCards = Array.isArray(body.cards) ? body.cards.slice(0, MAX_CARDS_PER_PUSH) : [];
        const validCards: SyncQrCardDTO[] = [];
        for (const item of rawCards) {
          const clean = sanitizeIncomingCard(item, now);
          if (clean) validCards.push(clean);
        }

        const stmts: D1PreparedStatement[] = [
          env.DB.prepare(
            `INSERT INTO sync_workspaces (id, created_at, updated_at)
             VALUES (?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at`
          ).bind(workspaceId, now, now),
        ];

        for (const card of validCards) {
          stmts.push(
            env.DB.prepare(
              `INSERT INTO qr_cards (
                id, workspace_id, type, title, pinned, sort_order,
                accent_color, data_json, created_at, updated_at, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(workspace_id, id) DO UPDATE SET
                type = excluded.type,
                title = excluded.title,
                pinned = excluded.pinned,
                sort_order = excluded.sort_order,
                accent_color = excluded.accent_color,
                data_json = excluded.data_json,
                updated_at = excluded.updated_at,
                deleted_at = excluded.deleted_at
              WHERE excluded.updated_at >= qr_cards.updated_at`
            ).bind(
              card.id,
              workspaceId,
              card.type,
              card.title,
              card.pinned ? 1 : 0,
              card.order,
              card.accentColor || '',
              JSON.stringify(card.data),
              card.createdAt,
              card.updatedAt,
              card.deletedAt
            )
          );
        }

        await env.DB.batch(stmts);
        const cards = await queryDeltaCards(env.DB, workspaceId, since);

        logEvent('info', 'sync_complete', {
          workspacePrefix: workspaceId.slice(0, 8),
          pushedCount: validCards.length,
          returnedCount: cards.length,
        });

        return jsonRes({
          ok: true,
          serverTime: Date.now(),
          pushedCount: validCards.length,
          delta: { cards },
        });
      }

      if (path === '/api/sync/workspace' && method === 'DELETE') {
        const workspaceId = await extractWorkspaceId(request);
        if (!workspaceId) {
          return jsonRes({ ok: false, error: 'Thiếu hoặc sai định dạng Bearer Sync Key.' }, 401);
        }
        await env.DB.prepare('DELETE FROM sync_workspaces WHERE id = ?').bind(workspaceId).run();
        logEvent('info', 'workspace_deleted', { workspacePrefix: workspaceId.slice(0, 8) });
        return jsonRes({ ok: true, deleted: true });
      }

      if (path.startsWith('/api/')) {
        return jsonRes({ ok: false, error: 'API endpoint không tồn tại.' }, 404);
      }

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }
      return jsonRes({ ok: false, error: 'Not found' }, 404);
    } catch (error) {
      logEvent('error', 'worker_unhandled_error', {
        path,
        method,
        error: error instanceof Error ? error.message : String(error),
      });
      return jsonRes({ ok: false, error: 'Lỗi máy chủ đồng bộ.' }, 500);
    }
  },
} satisfies ExportedHandler<RuntimeBindings>;
