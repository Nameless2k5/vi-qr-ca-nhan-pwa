-- Vi QR Ca Nhan (Offline QR Wallet) D1 Schema
-- Offline-first multi-device sync with Last-Write-Wins (LWW) and soft-delete tombstones
-- Note: workspace_id is the SHA-256 hex hash of the client Bearer Sync Key (raw key is never stored)

CREATE TABLE IF NOT EXISTS sync_workspaces (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS qr_cards (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES sync_workspaces(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('vietqr', 'wifi', 'vcard', 'social', 'custom')),
  title TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  accent_color TEXT NOT NULL DEFAULT '',
  data_json TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (workspace_id, id)
);

CREATE INDEX IF NOT EXISTS idx_qr_cards_ws_updated
  ON qr_cards(workspace_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_qr_cards_ws_active
  ON qr_cards(workspace_id, deleted_at, pinned DESC, sort_order ASC);
