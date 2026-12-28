import type {
  QrCard,
  SyncApiResponse,
  SyncMeta,
  SyncStatusKind,
  SyncStatusSnapshot,
} from '../types.ts';
import {
  buildSyncPushPayload,
  clearSyncedOutbox,
  generateSyncKey,
  isValidSyncKey,
  loadSyncMeta,
  markCardsDirty,
  mergeRemoteDelta,
  normalizeSyncKey,
  saveSyncMeta,
} from './sync.ts';

const DEBOUNCE_MS = 1200;
const RETRY_DELAYS_MS = [5000, 15000, 45000];

export interface SyncClientOptions {
  getCards: () => QrCard[];
  onCardsMerged: (nextCards: QrCard[]) => void;
  onStatusChange: (snapshot: SyncStatusSnapshot) => void;
  onNotice?: (message: string) => void;
}

export class OfflineSyncClient {
  private meta: SyncMeta;
  private syncing = false;
  private debounceTimer: number | null = null;
  private retryTimer: number | null = null;
  private retryAttempt = 0;
  private readonly opts: SyncClientOptions;

  constructor(opts: SyncClientOptions) {
    this.opts = opts;
    this.meta = loadSyncMeta();
  }

  public start(): void {
    window.addEventListener('online', this.handleOnline);
    window.addEventListener('offline', this.handleOffline);
    document.addEventListener('visibilitychange', this.handleVisibility);
    this.emitStatus();

    if (this.meta.enabled && navigator.onLine) {
      this.scheduleSync(400);
    }
  }

  public dispose(): void {
    window.removeEventListener('online', this.handleOnline);
    window.removeEventListener('offline', this.handleOffline);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.clearTimers();
  }

  public getSnapshot(): SyncStatusSnapshot {
    const online = navigator.onLine;
    const pendingCount = this.meta.dirtyIds.length;

    let kind: SyncStatusKind = 'idle';
    if (!this.meta.enabled) {
      kind = online ? 'idle' : 'offline';
    } else if (this.syncing) {
      kind = 'syncing';
    } else if (!online) {
      kind = 'offline';
    } else if (this.meta.lastError) {
      kind = 'error';
    } else if (pendingCount > 0) {
      kind = 'pending';
    } else if (this.meta.lastSyncedAt > 0) {
      kind = 'synced';
    }

    return {
      kind,
      online,
      enabled: this.meta.enabled,
      pendingCount,
      lastSyncedAt: this.meta.lastSyncedAt,
      lastError: this.meta.lastError,
      syncKey: this.meta.syncKey,
    };
  }

  public markDirty(activeIds: string[], deletedIds: string[] = []): void {
    this.meta = markCardsDirty(this.meta, activeIds, deletedIds, Date.now());
    saveSyncMeta(this.meta);
    this.emitStatus();

    if (this.meta.enabled && navigator.onLine) {
      this.scheduleSync(DEBOUNCE_MS);
    }
  }

  public setEnabled(enabled: boolean): void {
    this.meta = { ...this.meta, enabled, lastError: null };
    saveSyncMeta(this.meta);
    this.emitStatus();

    if (enabled && navigator.onLine) {
      void this.syncNow({ manual: true, forceFullPush: this.meta.lastSyncedAt === 0 });
    }
  }

  public async linkSyncKey(rawKey: string): Promise<{ ok: boolean; error?: string }> {
    const normalized = normalizeSyncKey(rawKey);
    if (!isValidSyncKey(normalized)) {
      return {
        ok: false,
        error: 'Mã đồng bộ không hợp lệ (cần 12–128 ký tự chữ, số, dấu - hoặc _).',
      };
    }

    this.meta = {
      ...this.meta,
      syncKey: normalized,
      enabled: true,
      lastSyncedAt: 0,
      lastError: null,
      dirtyIds: [],
    };
    saveSyncMeta(this.meta);
    this.emitStatus();

    if (navigator.onLine) {
      await this.syncNow({ manual: true, forceFullPush: true });
    }
    return { ok: true };
  }

  public regenerateSyncKey(): void {
    this.meta = {
      ...this.meta,
      syncKey: generateSyncKey(),
      lastSyncedAt: 0,
      lastError: null,
      dirtyIds: [],
      tombstones: {},
    };
    saveSyncMeta(this.meta);
    this.emitStatus();
  }

  public async wipeCloudWorkspace(): Promise<boolean> {
    if (!navigator.onLine) {
      this.opts.onNotice?.('Cần có mạng để xóa bản sao trên Cloud D1.');
      return false;
    }
    try {
      const response = await fetch('./api/sync/workspace', {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${this.meta.syncKey}`,
        },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      this.meta = {
        ...this.meta,
        lastSyncedAt: 0,
        lastError: null,
        dirtyIds: [],
        tombstones: {},
      };
      saveSyncMeta(this.meta);
      this.emitStatus();
      this.opts.onNotice?.('Đã xóa bản sao dữ liệu trên Cloud D1 (dữ liệu trên máy vẫn giữ nguyên).');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
      this.opts.onNotice?.(`Không xóa được dữ liệu Cloud: ${msg}`);
      return false;
    }
  }

  public async syncNow(options: { manual?: boolean; forceFullPush?: boolean } = {}): Promise<boolean> {
    if (this.syncing) return false;
    if (!navigator.onLine) {
      this.emitStatus();
      if (options.manual) {
        this.opts.onNotice?.('Đang offline — thay đổi được lưu trên máy và sẽ tự đồng bộ khi có mạng.');
      }
      return false;
    }

    this.clearTimers();
    this.syncing = true;
    this.emitStatus();

    const { payload, pushedTimestamps } = buildSyncPushPayload(
      this.opts.getCards(),
      this.meta,
      Boolean(options.forceFullPush)
    );

    try {
      const response = await fetch('./api/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.meta.syncKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const data = (await response.json()) as SyncApiResponse;
      if (!data.ok || !data.delta) {
        throw new Error(data.error || 'Phản hồi đồng bộ không hợp lệ');
      }

      const merged = mergeRemoteDelta(
        this.opts.getCards(),
        this.meta.tombstones,
        data.delta.cards
      );

      this.meta = clearSyncedOutbox(
        { ...this.meta, tombstones: merged.tombstones },
        merged.cards,
        pushedTimestamps,
        data.serverTime || Date.now()
      );
      saveSyncMeta(this.meta);

      if (merged.changed) {
        this.opts.onCardsMerged(merged.cards);
      }

      this.retryAttempt = 0;
      this.syncing = false;
      this.emitStatus();

      if (options.manual) {
        this.opts.onNotice?.(
          payload.cards.length > 0
            ? `Đã đồng bộ Cloud D1 (${payload.cards.length} thẻ gửi lên).`
            : 'Dữ liệu đã đồng bộ mới nhất với Cloud D1.'
        );
      }

      if (this.meta.enabled && this.meta.dirtyIds.length > 0 && navigator.onLine) {
        this.scheduleSync(600);
      }
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Không kết nối được Cloud D1';
      this.meta = { ...this.meta, lastError: message };
      saveSyncMeta(this.meta);
      this.syncing = false;
      this.emitStatus();

      if (options.manual) {
        this.opts.onNotice?.(`Chưa đồng bộ được: ${message}. Dữ liệu vẫn an toàn trên máy.`);
      } else if (this.retryAttempt < RETRY_DELAYS_MS.length && navigator.onLine) {
        const delay = RETRY_DELAYS_MS[this.retryAttempt];
        this.retryAttempt += 1;
        this.retryTimer = window.setTimeout(() => {
          void this.syncNow({ manual: false });
        }, delay);
      }
      return false;
    }
  }

  private scheduleSync(delayMs: number): void {
    if (this.debounceTimer !== null) window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow({ manual: false });
    }, delayMs);
  }

  private clearTimers(): void {
    if (this.debounceTimer !== null) {
      window.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private emitStatus(): void {
    this.opts.onStatusChange(this.getSnapshot());
  }

  private handleOnline = (): void => {
    this.retryAttempt = 0;
    this.emitStatus();
    if (!this.meta.enabled) return;

    const pending = this.meta.dirtyIds.length;
    void this.syncNow({ manual: false }).then((ok) => {
      if (ok && pending > 0) {
        this.opts.onNotice?.(`Đã có mạng — tự đồng bộ ${pending} thay đổi lên Cloud D1!`);
      }
    });
  };

  private handleOffline = (): void => {
    this.clearTimers();
    this.emitStatus();
  };

  private handleVisibility = (): void => {
    if (document.visibilityState === 'visible' && this.meta.enabled && navigator.onLine) {
      void this.syncNow({ manual: false });
    }
  };
}
