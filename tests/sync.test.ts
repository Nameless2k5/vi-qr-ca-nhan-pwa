import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildSyncPushPayload,
  clearSyncedOutbox,
  generateSyncKey,
  isValidSyncKey,
  markCardsDirty,
  mergeRemoteDelta,
  normalizeSyncKey,
} from '../src/lib/sync.ts';
import type { QrCard, SyncMeta, SyncQrCardDTO } from '../src/types.ts';

function sampleVietQrCard(overrides: Partial<QrCard> = {}): QrCard {
  return {
    id: 'card-vcb-1',
    type: 'vietqr',
    title: 'VCB Cá nhân',
    pinned: true,
    order: 0,
    accentColor: '#007a3d',
    createdAt: 1000,
    updatedAt: 2000,
    data: {
      bankBin: '970436',
      bankShortName: 'Vietcombank',
      accountNumber: '0123456789',
      accountName: 'NGUYEN VAN AN',
      amount: '',
      note: '',
      serviceCode: 'QRIBFTTA',
    },
    ...overrides,
  } as QrCard;
}

describe('Sync Key helpers', () => {
  it('generates valid URL-safe sync keys', () => {
    const key1 = generateSyncKey();
    const key2 = generateSyncKey();
    assert.notEqual(key1, key2);
    assert.equal(isValidSyncKey(key1), true);
    assert.equal(isValidSyncKey(`  ${key1}  `), true);
    assert.equal(normalizeSyncKey(`  ${key1.slice(0, 8)} ${key1.slice(8)} `), key1);
    assert.equal(isValidSyncKey('short'), false);
    assert.equal(isValidSyncKey('bad key with !@#'), false);
  });
});

describe('buildSyncPushPayload', () => {
  it('excludes demo cards and pushes dirty active cards and tombstones', () => {
    const demoCard = sampleVietQrCard({ id: 'demo-1', isDemo: true });
    const realCard = sampleVietQrCard({ id: 'real-1', updatedAt: 5000 });
    let meta: SyncMeta = {
      enabled: true,
      syncKey: generateSyncKey(),
      lastSyncedAt: 1000,
      lastError: null,
      dirtyIds: [],
      tombstones: {},
    };
    meta = markCardsDirty(meta, ['demo-1', 'real-1'], ['deleted-1'], 6000);

    const res = buildSyncPushPayload([demoCard, realCard], meta, false);
    assert.equal(res.payload.since, 1000);
    assert.equal(res.payload.cards.length, 2);
    assert.equal(res.payload.cards.some((c) => c.id === 'demo-1'), false);

    const active = res.payload.cards.find((c) => c.id === 'real-1');
    assert.ok(active);
    assert.equal(active.deletedAt, null);

    const tomb = res.payload.cards.find((c) => c.id === 'deleted-1');
    assert.ok(tomb);
    assert.equal(tomb.deletedAt, 6000);
  });

  it('pushes all non-demo cards when forceFullPush is true', () => {
    const card = sampleVietQrCard({ id: 'real-2', updatedAt: 3000 });
    const demo = sampleVietQrCard({ id: 'demo-2', isDemo: true });
    const meta: SyncMeta = {
      enabled: true,
      syncKey: generateSyncKey(),
      lastSyncedAt: 5000,
      lastError: null,
      dirtyIds: [],
      tombstones: { 'old-del': 4000 },
    };

    const res = buildSyncPushPayload([card, demo], meta, true);
    assert.equal(res.payload.since, 0);
    assert.deepEqual(
      res.payload.cards.map((c) => c.id).sort(),
      ['old-del', 'real-2']
    );
  });
});

describe('mergeRemoteDelta (LWW + Tombstones)', () => {
  it('accepts newer remote updates and keeps newer local edits', () => {
    const localOlder = sampleVietQrCard({ id: 'a', title: 'Local Old', updatedAt: 1000 });
    const localNewer = sampleVietQrCard({ id: 'b', title: 'Local New', updatedAt: 9000 });

    const remoteCards: SyncQrCardDTO[] = [
      { ...localOlder, title: 'Remote New', updatedAt: 5000, deletedAt: null },
      { ...localNewer, title: 'Remote Old', updatedAt: 3000, deletedAt: null },
      {
        id: 'c',
        type: 'wifi',
        title: 'Home Wi-Fi',
        pinned: false,
        order: 2,
        data: { ssid: 'Home5G', password: 'secret', encryption: 'WPA', hidden: false },
        createdAt: 4000,
        updatedAt: 4000,
        deletedAt: null,
      },
    ];

    const merged = mergeRemoteDelta([localOlder, localNewer], {}, remoteCards);
    assert.equal(merged.changed, true);
    assert.equal(merged.cards.find((c) => c.id === 'a')?.title, 'Remote New');
    assert.equal(merged.cards.find((c) => c.id === 'b')?.title, 'Local New');
    assert.equal(merged.cards.find((c) => c.id === 'c')?.title, 'Home Wi-Fi');
  });

  it('applies remote tombstone and blocks older remote resurrection against local tombstone', () => {
    const card = sampleVietQrCard({ id: 'victim', updatedAt: 2000 });
    const remoteTomb: SyncQrCardDTO = {
      id: 'victim',
      type: 'custom',
      title: 'Deleted',
      pinned: false,
      order: 0,
      data: {},
      createdAt: 3000,
      updatedAt: 3000,
      deletedAt: 3000,
    };

    const res1 = mergeRemoteDelta([card], {}, [remoteTomb]);
    assert.equal(res1.changed, true);
    assert.equal(res1.cards.length, 0);
    assert.equal(res1.tombstones['victim'], 3000);

    // Stale remote active card must NOT resurrect deleted card
    const staleRemote: SyncQrCardDTO = {
      ...card,
      updatedAt: 2500,
      deletedAt: null,
    };
    const res2 = mergeRemoteDelta(res1.cards, res1.tombstones, [staleRemote]);
    assert.equal(res2.changed, false);
    assert.equal(res2.cards.length, 0);
  });
});

describe('clearSyncedOutbox', () => {
  it('removes synced IDs but preserves cards edited again while in flight', () => {
    const meta: SyncMeta = {
      enabled: true,
      syncKey: generateSyncKey(),
      lastSyncedAt: 1000,
      lastError: 'prev err',
      dirtyIds: ['clean-id', 'raced-id', 'other-id'],
      tombstones: {},
    };
    const localCards = [
      sampleVietQrCard({ id: 'clean-id', updatedAt: 2000 }),
      sampleVietQrCard({ id: 'raced-id', updatedAt: 4500 }),
      sampleVietQrCard({ id: 'other-id', updatedAt: 3000 }),
    ];

    const next = clearSyncedOutbox(meta, localCards, { 'clean-id': 2000, 'raced-id': 3000 }, 5000);
    assert.equal(next.lastSyncedAt, 5000);
    assert.equal(next.lastError, null);
    assert.deepEqual(next.dirtyIds.sort(), ['other-id', 'raced-id']);
  });
});
