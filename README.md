# hackathon-chatapp

チャットアプリのソースコード

## 事前準備

- VS Code（最新版）
- Git
- GitHubアカウント
- Node.js 22 LTS
- ブラウザ

Windows は WSL2 上の Ubuntu、Mac はネイティブ環境で実行します。Docker Desktop / Dev Container は使いません。

## 配置場所

- Windows: WSLホーム直下（`~/<リポジトリ名>`）に配置する。`/mnt/c` や OneDrive 配下には置かない。
- Mac: ホーム直下（`~/<リポジトリ名>`）に配置する。OneDrive / iCloud Drive 配下には置かない。

学生の clone は VS Code の「Git: Clone」から GitHub OAuth（ブラウザ認証）で行います。ターミナルでの素の `git clone` や SSH 鍵手順は標準フローにしません。

## 起動手順

1. VS Codeでリポジトリを開く
   - Windows は Remote - WSL で Ubuntu 側のフォルダを開く
   - Mac は通常どおりフォルダを開く
2. 初回セットアップの確認を行う

   ```bash
   bash ./check-env.sh
   ```

3. 依存パッケージをインストールする

   ```bash
   npm install
   ```

4. アプリを起動する

   ```bash
   npm start
   ```

5. ブラウザで `http://localhost:3000/` を開く

講師のリファレンス環境では、lockfile通りに再現できることを `npm ci` で確認します。

## ローカルDB


チャットの内容は SQLite のローカルDBに保存されます。Node.js 22 標準の `node:sqlite` を使うため、追加のインストールやDockerは不要です。

| ファイル | 役割 |
| --- | --- |
| `db/schema.sql` | テーブル定義（users / relations / chats） |
| `db/db.json` | 初期データ。DBが空のときだけ投入される |
| `db/index.js` | DBの読み書き。**サーバ側（Node）でのみ動く** |
| `db/app.db` | DBの実体。初回起動時に自動生成される（Git管理外） |

### 仕組み

ブラウザからDBへは直接アクセスできません。画面は `src/chatDataSource.js` から socket 通信でサーバに問い合わせ、`socket_event/index.js` が `db/index.js` を呼んでDBを読み書きします。

```text
画面(.vue) → src/chatDataSource.js → [socket] → socket_event/index.js → db/index.js → db/app.db
```

### 初期データに戻す

アプリを **停止してから** `db/app.db` を削除し、起動し直すと `db/db.json` から作り直されます。起動したまま削除すると `attempt to write a readonly database` エラーになります。

```bash
rm -f db/app.db
npm start
```

`db/db.json` を編集しただけでは反映されません。必ず `db/app.db` を削除してください。

### ログイン用アカウント

初期データのパスワードはすべて `pass` です。

| user_id | 名前 | 種別 | ログイン後の画面 |
| --- | --- | --- | --- |
| `admin01` | 田中 一郎 | 採用担当 | chat_list |
| `yamada_taro` | 山田 太郎 | 候補者 | chat_student |
| `suzuki_hanako` | 鈴木 花子 | 候補者 | chat_student |
| `sato_kenta` | 佐藤 健太 | 候補者 | chat_student |
| `takahashi_yui` | 高橋 結衣 | 候補者 | chat_student |
| `ito_daiki` | 伊藤 大輝 | 候補者 | chat_student |

> HTTPSで動作させたい場合は `.env.sample` のコメントを参照して `.env` を作成すること。EC2運用時の `/etc/ssl/*` を読み込んでいた挙動は廃止し、`HTTPS=true` 指定時のみ証明書パスを読み込むようにした。

## 機能

### 基本要件

基本要件（コンセプト・画面遷移・データ構造）は [docs/SPEC.md](docs/SPEC.md) を参照してください。


### 追加要件

※追加実装した機能を追記してください

- **緊急連絡のポップアップ通知（CR-001）**: studentから緊急連絡（`is_urgent:true`）が届くと、担当かどうかに関わらず**adminユーザー全員**にポップアップ通知を出す。画面内のバナーではなく、ブラウザ（OS）の通知として表示するため、アプリを裏に回していても気づける。表示は1行目が「【候補者の名前】（担当：【採用担当の名前】）」、2行目が「【区分】：【内容】」（例：面接：欠席連絡）で、「確認」ボタンを備える。
  - 通知に確認ボタンを付けられるのは Service Worker 経由の通知だけのため、`public/sw.js` を登録して表示している。
  - `requireInteraction` により、確認されるまで通知は自動では消えない。
  - **誰か1人が「確認」を押すと、admin全員の通知が一斉に消える**。押された時点でサーバが `chats.ack_at` に確認日時を記録し、`urgentAcknowledgedEvent` を全接続へ配信、各画面が `message_id` を目印に自分の通知を閉じる。
  - 未確認の緊急連絡は `ack_at` が空の行としてDBに残るため、リロード・再ログイン・再接続をしても通知が復活する。取りこぼしが起きない。
  - 通知はブラウザの許可が必要。未許可の間はヘッダに「緊急連絡の通知を許可」ボタンを出す（ブラウザにブロックされている場合は解除手順を案内する）。
  - 実装: `src/urgentNotification.js`（表示・消去・socket連携）、`public/sw.js`（確認ボタンの受け取り）、`socket_event/index.js` の `urgentNoticeEvent` / `acknowledgeUrgentEvent` / `fetchPendingUrgentEvent`、`db/schema.sql` の `chats.ack_at`。
  - 制約: Service Worker はセキュアコンテキストでのみ動作するため、確認ボタン付きの通知は `https` または `http://localhost` で開いた場合に限る。LAN内のIPでアクセスした場合はボタンなしの通知になり、バナー本体のクリックが確認として扱われる。

- **緊急の未読マークと絞り込み（CR-002 / 表示強化 CR-003）**: 採用担当のチャット一覧（chat_list）で、候補者から届いた緊急メッセージ（`is_urgent:true`）が**未読のまま残っている**チャットに、**候補者名の横**へ大きく「緊急」マークを表示し、あわせて**その行全体の背景を薄い赤**にする。さらに、検索欄のすぐ下に「**緊急の未読のみ**」の絞り込みボタンを追加し、ONにすると緊急かつ未読のチャットだけに一覧を絞り込める。
  - 絞り込みボタンは**検索欄と併用できる**。ON のまま名前や最新メッセージで検索すると「緊急未読あり」かつ「検索語に一致」するチャットだけが残り、該当がなければ従来どおり `該当するチャットはありません` が出る。
  - 緊急マークは**名前と同じくらいの大きさ**（15px。サイドバーが狭くなる画面幅では 14px / 13px）で表示するため、一覧をざっと眺めるだけで気づける。名前が長い行では**名前側だけが `...` で省略**され、マークは欠けない。
  - 行の背景は既存の緊急色（`--color-urgent-pale`）。未読の行の背景（薄い水色）と重なった場合は**緊急の薄い赤が優先**され、その行にカーソルを載せても水色にはならない（薄赤のまま少し濃くなる）。
  - ボタンの ON / OFF は色で区別できる（OFF は枠線のみ、ON は緊急色で塗りつぶし）。緊急マークは未読件数バッジ（青丸）とは別の色にしてあり、両方が同時に出る行でも行の高さは崩れない。
  - **チャットを開いて既読になると、一覧を読み込み直したときに緊急マークが消える**。既読処理で `is_read` が更新されると集計値が 0 になるため、専用の解除操作は不要。
  - 一覧を開いたまま候補者から緊急メッセージが届いた場合は、リロードしなくてもその行に緊急マークが付く（`publishEvent` のメッセージに含まれる `is_urgent` を見て件数を加算している）。
  - 実装: `db/index.js` の `fetchChatList` に `urgent_unread_count`（候補者から届いた未読の緊急メッセージ件数）を追加、`src/components/ChatList.vue`（絞り込み状態・一覧の絞り込み・緊急マーク。名前とマークを並べる `.side-item-name-row`、緊急の行に付く `side-item-urgent` クラス）、`src/css/chat-list.css`（ボタン・マーク・行背景の見た目）。
  - **DBスキーマの変更はなし**。既存の `chats.is_urgent` / `chats.is_read` を集計しているだけなので、`db/app.db` の作り直しは不要。
