-- アプリのテーブル定義（docs/SPEC.md の「データ構造」に対応）
-- SQLite には boolean 型がないため、is_admin / is_read / is_urgent は INTEGER（0 / 1）で保持する
-- 日時も型がないため、time_stamp は ISO8601 形式の TEXT で保持する

-- User: ログインするユーザー（採用担当・候補者の両方）
CREATE TABLE IF NOT EXISTS users (
  user_id   TEXT    PRIMARY KEY,
  user_name TEXT    NOT NULL,
  password  TEXT    NOT NULL,
  is_admin  INTEGER NOT NULL DEFAULT 0
);

-- Relation: 採用担当と候補者の1対1のチャット
CREATE TABLE IF NOT EXISTS relations (
  chat_id         TEXT PRIMARY KEY,
  admin_user_id   TEXT NOT NULL REFERENCES users(user_id),
  student_user_id TEXT NOT NULL REFERENCES users(user_id)
);

-- Chat: チャットに投稿されたメッセージ
-- is_urgent / category / detail は chat_student の「緊急」フローで送られる付加情報
-- ack_at は緊急連絡のポップアップ通知が確認された日時（空文字なら未確認）
--   採用担当の誰か1人が通知の「確認」を押した時点で埋まり、全員の通知が閉じられる
CREATE TABLE IF NOT EXISTS chats (
  message_id TEXT    PRIMARY KEY,
  chat_id    TEXT    NOT NULL REFERENCES relations(chat_id),
  user_id    TEXT    NOT NULL REFERENCES users(user_id),
  contents   TEXT    NOT NULL,
  time_stamp TEXT    NOT NULL,
  is_read    INTEGER NOT NULL DEFAULT 0,
  is_urgent  INTEGER NOT NULL DEFAULT 0,
  category   TEXT    NOT NULL DEFAULT '',
  detail     TEXT    NOT NULL DEFAULT '',
  ack_at     TEXT    NOT NULL DEFAULT ''
);

-- チャット画面はチャット単位で時系列に読むため、その順序にインデックスを張る
CREATE INDEX IF NOT EXISTS idx_chats_chat_id_time_stamp ON chats(chat_id, time_stamp);


-- 一斉送信の再試行による重複を防ぐ。既存DBにも追加できる。
CREATE TABLE IF NOT EXISTS broadcast_requests (
  admin_user_id TEXT NOT NULL REFERENCES users(user_id),
  request_id TEXT NOT NULL,
  contents TEXT NOT NULL,
  recipient_count INTEGER NOT NULL,
  PRIMARY KEY (admin_user_id, request_id)
);


-- 認証トークン本体は保存せずハッシュのみ保持する。
CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
