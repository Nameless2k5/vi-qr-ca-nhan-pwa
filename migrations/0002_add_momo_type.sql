-- Expand qr_cards.type CHECK constraint to allow first-class 'momo' cards

CREATE TABLE IF NOT EXISTS qr_cards_new (
  id TEXT NOT NULL,
  workspace_id TEXT NOT NULL REFERENCES sync_workspaces(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('vietqr', 'momo', 'wifi', 'vcard', 'social', 'custom')),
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

INSERT INTO qr_cards_new (
  id, workspace_id, type, title, pinned, sort_order, accent_color, data_json, created_at, updated_at, deleted_at
)
SELECT
  id, workspace_id, type, title, pinned, sort_order, accent_color, data_json, created_at, updated_at, deleted_at
FROM qr_cards;

DROP TABLE qr_cards;

ALTER TABLE qr_cards_new RENAME TO qr_cards;

CREATE INDEX IF NOT EXISTS idx_qr_cards_ws_updated
  ON qr_cards(workspace_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_qr_cards_ws_active
  ON qr_cards(workspace_id, deleted_at, pinned DESC, sort_order ASC);
