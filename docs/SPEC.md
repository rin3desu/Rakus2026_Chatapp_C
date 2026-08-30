# アプリ仕様（基本要件）

## コンセプト

私たちが新規開発するコミュニケーションツールは、【採用担当者】の、【対応時間外の重要なチャットに気付けない問題】を、【重要な連絡は他の関係者にも届くようにする】ための、【重要事項自動共有】アプリです。

## 理想の状態

重要なチャットを採用担当者全員に転送し、ポップアップを表示することで、見逃しを防止する。

## 画面遷移

### Login

- ID, PassWord入力
- ログインボタン → `chat_student` または `chat_list` に遷移

### chat_list

- 検索欄
- チャット一覧 → 選択で該当チャット画面に遷移

### chat_student

- 「緊急」ボタン → 何に関する連絡ですか？（面接 / インターン / その他イベント） → どんな内容ですか？（欠席連絡 / 日程変更 / Zoomに入れない / その他） → メッセージ入力欄と送信ボタン
- 「メッセージ」ボタン → メッセージ入力欄と送信ボタン

### chat_admin

- メッセージ入力欄
- 送信ボタン
- チャット一覧（左側サイドバー） → 選択で別チャットに遷移

### popup

- 【候補者】さん（担当：【採用担当】）
  - 例）面接：欠席連絡

## データ構造

### User

| フィールド | 型 | 説明 |
| --- | --- | --- |
| user_id | string | ユーザーID |
| user_name | string | ユーザー名 |
| password | string | パスワード |
| is_admin | boolean | 管理者（採用担当）かどうか |

### Relation

| フィールド | 型 | 説明 |
| --- | --- | --- |
| chat_id | string | チャットID |
| admin_user_id | string | 採用担当ユーザーID |
| student_user_id | string | 学生（候補者）ユーザーID |

### Chat

| フィールド | 型 | 説明 |
| --- | --- | --- |
| message_id | string | メッセージID |
| chat_id | string | チャットID |
| user_id | string | 送信者ユーザーID |
| contents | string | メッセージ内容 |
| time_stamp | time | 送信時刻 |
| is_read | boolean | 既読フラグ |
| is_urgent | boolean | 緊急連絡かどうか |
| category | string | 緊急連絡の種別（面接 / インターン / その他イベント） |
| detail | string | 緊急連絡の内容（欠席連絡 / 日程変更 / Zoomに入れない / その他） |

※ `is_urgent` / `category` / `detail` は chat_student の「緊急」フローで入力される付加情報。緊急でない場合は `false` と空文字を保存する。

## 保存先

上記3つのデータは SQLite のローカルDB（`db/app.db`）に保存する。テーブル定義は `db/schema.sql`、初期データは `db/db.json` を参照。詳細は [README.md](../README.md#ローカルdb) を参照。
