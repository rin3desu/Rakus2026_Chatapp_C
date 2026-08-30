# QAレポート

このファイルには CR ごとの QA 結果を追記していく。**最新ラウンドを上**に置き、過去ラウンドはその下に残す。

---

## CR-002 popupコンポーネントの修正 — ラウンド1（判定: PASS / 25件中 25件PASS）

- **対象CR**: CR-002 popupコンポーネントの修正（CR-001 で実装した緊急連絡ポップアップの改善）
- **ラウンド**: 1
- **判定**: PASS
- **結果**: 全25件中 25件PASS / 0件FAIL

### 検証方法（概要）

実機のGUIブラウザ（Chromium）は本環境ではsudo権限が無く共有ライブラリを追加インストールできず起動できなかった。そのため以下の方法で「実際に動かす」検証を行った（コードを読んだだけでの判断はしていない）。

1. **クリーンな検証環境の準備**: `db/app.db` を削除→`npm start` で再生成させ、`db.json` のシード状態から検証を開始した（前回ラウンドの残留データの影響を排除）。`npx vite build` でコンパイルエラーが無いことも確認済み。
2. **実サーバ + 複数socket.io-client接続**（`/tmp/qa_test1_socket.mjs`, `/tmp/qa_test3_two_admins.mjs`, `/tmp/qa_test6_post_restart.mjs`）: `npm start` で実サーバを起動し、複数クライアント（admin01・admin・yamada_taro・suzuki_hanako・sato_kenta・takahashi_yui・student等）を同時接続し、実際に `publishEvent`/`urgentConfirmEvent`/`loginEvent`/`fetchChatListEvent`/`readEvent` を送受信して配信範囲・payload内容・ブロードキャスト先を検証した。
3. **実chatDataSource.js + 実vueランタイムでのFEロジック実行**（`/tmp/qa_test2_fe_logic.mjs`）: `UrgentPopup.vue` の `<script setup>` 内の `onReceivePublish`/`onConfirm`/`onReceiveConfirm`/`notifyByBrowserNotification` 等を抜粋し、**改変を加えず**、本物の `vue`（`reactive`/`ref`）と**本物の `src/chatDataSource.js`**（`globalThis.location` をブラウザ相当にセットして実サーバへ実socket接続）を使って実行し、実サーバが返した実メッセージを流し込んで動作を検証した。`Notification` はモッククラスで代替した。
4. **onMountedロジックの実行検証**（`/tmp/qa_test4_mount.mjs`）: `onMounted` 内の許可リクエスト分岐ロジックを抜粋実行し、`Notification.permission` の各状態での挙動を検証した。
5. **実Vueコンパイラ + SSRレンダラでのテンプレート実行**（`/tmp/qa_test5_template_ssr.mjs`）: `@vue/compiler-sfc` で実ファイル `UrgentPopup.vue` の `<template>` をそのまま解析・コンパイルし、`@vue/server-renderer` の `renderToString` で実際にレンダリングしてHTML出力の文言・分岐・件数を検証した。
6. **DB直接確認・サーバ再起動**: `node:sqlite` でDBを直接クエリし、サーバ停止→再起動後もデータ件数・内容が変わらないことを確認した。`db/schema.sql` を確認し、確認済み状態を保持するカラム自体が存在しないことも確認した。
7. **git diffによる変更範囲の確認**: `git diff`/`git status` で今回変更されたファイル（`socket_event/index.js`, `src/chatDataSource.js` に各10〜12行の追加のみ）と、変更されていないファイル（`src/router/index.js` は差分ゼロ）を確認し、申し送り通りの範囲であることを裏付けた。

### テストケース

| No | 種別 | 観点 | 手順 | 期待する結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 正常系 | 要件1: adminA確認でadminA・adminB両方から消える | 2つの独立した「画面」(alerts配列+socket)を作り、studentから緊急連絡→両方に追加→adminA側で`onConfirm`→実サーバ経由で両方から削除されるか確認(`qa_test3`) | adminA・adminB両方のalertsから該当1件が消える | `CONFIRM-REMOVES-FROM-A`/`CONFIRM-REMOVES-FROM-B-TOO` ともにPASS。両画面から同時に削除された | PASS |
| 2 | 正常系 | 要件1: 対称性（adminB側で確認してもadminA側から消える） | 残り1件をadminB側の`onConfirm`で確認(`qa_test3`) | adminA・adminBの両方が0件になる | `CONFIRM-FROM-B-REMOVES-FROM-A`/`-B` ともにPASS | PASS |
| 3 | 境界値 | 要件1: 複数件同時表示中に1件だけ確認→残りは変化しない | 2件同時表示中に1件目のみ確認し、2件目の内容が変わらないことを確認(`qa_test3` REMAINING-ALERT-UNCHANGED-A/B) | 残り1件の内容(studentName/adminName/category/detail)が確認前と一致 | 確認後もkey/内容が完全一致（変化なし） | PASS |
| 4 | 異常系 | 要件1: 存在しない/すでに確認済みのmessage_idを受けても例外なし・他に影響なし | サーバへ`urgentConfirmEvent`で存在しないID、重複IDを送信(`qa_test1` CONFIRM-NONEXISTENT/DUPLICATE、`qa_test3` RECONFIRM-ALREADY-GONE-NO-EFFECT) | 例外にならず、callbackは`{ok:true,data:null}`、他アラートの件数・内容も不変 | いずれも例外なし。他アラートは1件のまま変化なし | PASS |
| 5 | 異常系 | 要件1: `message_id`未指定(空オブジェクト)でも例外なし | `urgentConfirmEvent`に`{}`を送信(`qa_test1` CONFIRM-MISSING-FIELD) | 例外にならずcallbackが正常に返る | `error=null`で正常終了 | PASS |
| 6 | 正常系 | BE-1完了条件: 送信元を含む全接続に同じ`{message_id}`が届く | admin2接続＋担当外admin接続の3接続で`urgentConfirmEvent`受信を確認(`qa_test1` CONFIRM-BROADCAST-SELF/OTHER/UNRELATED) | 送信元・他admin・担当外adminの全員が同一payloadを受信 | 3接続すべてが同一`message_id`を受信（`io.sockets.emit`の仕様通り全体ブロードキャスト） | PASS |
| 7 | 正常系 | 要件2: `permission="granted"`で緊急連絡受信時にNotificationが正しい内容で発行される | モックNotificationで`permission="granted"`にし、実`onReceivePublish`実行後の`title`/`body`を検証(`qa_test2` NOTIFICATION-FIRED/CONTENT) | title/bodyにstudentName・adminName・category・detailの4項目すべてが含まれる | `title=緊急連絡：面接`, `body=山田 太郎さん（担当：田中 一郎） / 欠席連絡`。4項目すべて含む | PASS |
| 8 | 異常系 | 要件2: `Notification`未対応環境でも例外なし・画面内ポップアップは表示される | `globalThis.Notification`を削除して緊急連絡を受信させる(`qa_test2` NO-NOTIFICATION-API-NO-THROW/NO-EXCEPTION) | 例外が発生せず、alertsには通常通り追加される | 例外なし、alerts.length=1で追加された | PASS |
| 9 | 異常系 | 要件2: `permission="denied"`でも例外なし・画面内ポップアップは表示、Notificationは発行されない | `permission="denied"`で緊急連絡を受信(`qa_test2` DENIED-ALERT-STILL-SHOWN/DENIED-NO-NEW-NOTIFICATION/DENIED-NO-EXCEPTION) | 例外なし、alertsには追加されるがNotification発行数は増えない | 例外なし、alertsに追加、Notification件数は変化なし(2件のまま) | PASS |
| 10 | 境界値 | 要件2: `permission`が`granted`以外(`default`/`denied`)のときのみ通知許可の案内・ボタンが表示される | 実`<template>`をSSRで`notificationPermission`を`default`/`denied`/`granted`/`unsupported`の4パターンでレンダリング(`qa_test5`) | granted/unsupportedでは非表示、default/deniedでは表示 | `SSR-DEFAULT-SHOWS-BANNER`/`SSR-DENIED-SHOWS-BANNER`はバナー表示、`SSR-GRANTED-NO-BANNER`/`SSR-UNSUPPORTED-NO-BANNER`は非表示。すべてPASS | PASS |
| 11 | 正常系 | FE-2: mount時、`permission="default"`のときのみ許可リクエストを呼ぶ | `onMounted`内の分岐ロジックを`default`/`granted`/`denied`/未対応の4パターンで実行(`qa_test4`) | `default`のときのみ`requestNotificationPermission()`相当が呼ばれる | `MOUNT-DEFAULT-CALLS-REQUEST`のみ`called=true`、他3パターンは`called=false` | PASS |
| 12 | 異常系 | FE-2: `requestPermission()`自体が例外を投げる環境でも例外が伝播しない | `Notification.requestPermission`が同期的に例外を投げるモックで`requestNotificationPermission()`を実行(`qa_test4` REQUEST-PERMISSION-THROW-CAUGHT) | try/catchで捕捉され、呼び出し元まで例外が伝播しない | `error=null`（catch内でconsole.errorのみ、再スローなし） | PASS |
| 13 | 内容確認(要件3・回帰) | 候補者名＝送信学生名、担当者名＝受信担当者名、category/detailが複数パターンで正しく一致する | 異なる学生・チャット・category/detailの組合せを6パターン送信し、`user_name`/`admin_user_name`/`category`/`detail`を確認（`qa_test1` URGENT-CONTENT-1/2、`qa_test2` ADMIN-VIEW-CONTENT/SECOND-ALERT-CONTENT、追加検証：`chat_id:"c006"`で担当admin違いを確認） | 全パターンで学生名=送信者、担当者名=そのチャットの担当者、category/detailが選択値と一致 | 6パターン全て一致。特に`c006`(担当:`student`→`admin`)では`admin_user_name="admin"`となり、他チャットの`admin01`(田中一郎)とは異なる正しい値が返ることを確認（ハードコードでないことを確認） | PASS |
| 14 | 異常系(回帰) | student自身の画面にはポップアップも通知も出ない(`is_admin!==true`) | `loginUser.is_admin=false`の状態で緊急連絡を受信させる(`qa_test2` STUDENT-VIEW-NO-ALERT) | alertsに追加されない | `alerts.length=0` | PASS |
| 15 | 異常系(回帰) | 未ログイン状態でもポップアップが出ない | `loginUser=null`の状態で緊急連絡を受信させる(`qa_test2` NOT-LOGGEDIN-NO-ALERT) | alertsに追加されない | `alerts.length=0` | PASS |
| 16 | 異常系(回帰) | adminからの通常メッセージ(`is_urgent:false`)ではポップアップも通知も発生しない | admin01から`is_urgent:false`を送信(`qa_test1` NORMAL-MSG、`qa_test2` NORMAL-MSG-NO-ALERT) | alerts件数・Notification発行数が変わらない | 送信前後でalerts変化なし。`category`/`detail`は空文字で保存 | PASS |
| 17 | 二重処理 | 同一message_idを重複して受信しても二重追加されない | 直前に受信済みのmessageを`onReceivePublish`に再度渡す(`qa_test2` DUP-MESSAGE-NOT-ADDED) | alerts件数が増えない | 2件のまま変化なし | PASS |
| 18 | 境界値 | 0件のとき`urgent-popup-area`自体が描画されない／全件確認後に0件になる | `alerts=[]`でSSRレンダリング(`qa_test5` SSR-EMPTY-NO-AREA)、および全件確認後の件数確認(`qa_test2` CONFIRM-ALL-EMPTY、`qa_test3` CONFIRM-FROM-B-REMOVES-FROM-A/B) | `urgent-popup-area`要素が出力されない／alerts.length===0 | コメントノードのみ出力。確認後は全画面で0件 | PASS |
| 19 | 境界値 | 既存表示文言(1行目・2行目・確認ボタン)がUI-1で壊れていない | SSRで1件表示時のHTML出力を確認(`qa_test5` SSR-GRANTED-LINE1/LINE2/BUTTON、category/detail空・category単独パターンも含む) | 「候補者さん（担当：admin名）」「例）category：detail」「確認」ボタンが正しく出力される。category/detailどちらか空の場合の表示規則も維持 | 全パターンでPASS（コメントノード除去後の文言比較含む） | PASS |
| 20 | 境界値 | 複数件同時表示で全件・確認ボタンの数が正しい | alertsに2件pushしてSSRレンダリング(`qa_test5` SSR-MULTI-ALERTS) | 2名の名前が出力され確認ボタンが2つ | 山田太郎・鈴木花子の両方が出力、確認ボタン数=2 | PASS |
| 21 | 永続化 | 確認済み状態はページ再読み込み・サーバ再起動をまたいで保持されない（スコープ外であることの確認） | サーバを停止→再起動しDB内容を確認。`db/schema.sql`に確認済み状態を保持するカラムが存在しないことを確認。再起動後もis_urgentなメッセージ自体はそのままDBに残っていることを確認(`qa_test6` URGENT-MESSAGES-STILL-IN-DB) | 確認済み状態を保存する仕組みが存在せず、再起動をまたいで保持されない（保持されないことが正しい） | `chats`テーブルに確認済みフラグ用カラムは無い。再起動後も`is_urgent`なメッセージ6件がそのまま残存（confirm操作の有無に関わらずDB上の状態は変化しない設計） | PASS |
| 22 | 永続化(回帰) | 通常のメッセージ本体はサーバ再起動後も残る | 検証用に送信した複数メッセージ後にサーバをkill→`npm start`で再起動し件数を再確認 | 再起動前と同じ件数が残っている | 再起動前後で総件数23件のまま変化なし（再シードもされていない） | PASS |
| 23 | リアルタイム | 緊急連絡の配信・確認ブロードキャストがいずれも数秒以内に他クライアントへ反映される | 各テストで送信後400〜500ms待機した時点での受信状況を確認(`qa_test1` URGENT-BROADCAST-*/CONFIRM-BROADCAST-*、`qa_test3`、`qa_test6` POST-RESTART-REALTIME-PUBLISH/CONFIRM) | 数百ms以内に他クライアントが受信済み | すべてのケースで400〜500ms後には確実に受信済み（タイムアウトなし） | PASS |
| 24 | 回帰 | ログイン・チャット一覧・既読化(readEvent)がこれまで通り動作する（サーバ再起動後も含む） | `admin01`/`pass`でログイン、`fetchChatListEvent`、`readEvent`を実行し再起動前後で比較(`qa_test1` LOGIN-1〜4、CHATLIST-1、READ-EVENT、`qa_test6` POST-RESTART-LOGIN/CHATLIST/MESSAGES) | 正しいID/PWでログイン成功、誤りは`null`、チャット一覧5件、既読化件数が返る、再起動後も同様 | ログイン成功時`is_admin:true`、誤りは全て`null`、チャット一覧5件、既読2件、再起動後も同じ結果 | PASS |
| 25 | 回帰 | 確認ボタン押下後もチャット一覧・チャット画面本体(メッセージ一覧・既読状態)の表示に影響が出ない | 複数回のurgent送信・confirm操作の後に`fetchChatListEvent`/`fetchChatMessagesEvent`を実行(`qa_test6` POST-RESTART-CHATLIST/POST-RESTART-MESSAGES) | 件数・内容が壊れていない | チャット一覧5件、c001のメッセージ12件が正しく取得できた（confirm操作はDBを一切変更しないため無影響） | PASS |

### 未ログイン・画面遷移など、実ブラウザが使えず"コードレビューで確認"にとどまった項目（参考情報。FAILではない）

- **未ログインでのURL直打ち**: `src/router/index.js` は`git diff`で今回のCR-002で**差分ゼロ**（1バイトも変更されていない）ことを確認済み。CR-001 QA_REPORT ラウンド1で確認済みの`requireLogin(requiredIsAdmin)`によるリダイレクト動作がそのまま維持されている。
- **画面遷移してもポップアップが消えない**: `src/App.vue`は今回`<UrgentPopup>`の登録位置(`<router-view />`の兄弟要素)を変更していない(diffは`import`文の位置のみでCR-001時点の構造を維持)ため、CR-001で確認済みの挙動がそのまま維持される。
- **`ChatAdmin.vue`のメッセージ一覧の緊急タグ表示**: 今回のCR-002で`ChatAdmin.vue`は変更されていない(`git status`に該当ファイルの変更なし)。項番13で確認した通り、サーバから返る`is_urgent`/`category`/`detail`の値は正しく維持されている。

### 失敗ケースの詳細

なし（FAILケースはありません）

---

## UI刷新（参考UI準拠＋CSSの `css/` フォルダ分離） — ラウンド2（判定: PASS / 48件中 48件PASS）

- **対象CR**: UI刷新（参考UI準拠＋CSSの`css/`フォルダ分離）
- **ラウンド**: 2
- **判定**: PASS
- **結果**: 全48件中 48件PASS / 0件FAIL
- **ラウンド1の失敗2件**: FAIL-1（No.72）／ FAIL-2（No.74）ともに**解消を実測で確認**

> ただし、今回の修正とは無関係な**新規の不具合を1件**発見しています（幅480px以下で候補者画面の「メッセージ」大ボタンが画面外にはみ出す）。
> 文書化された対応幅（TASKS.md「幅900px以下 / 700px以下」）の範囲外であり、UI-2の修正で作り込まれたものでもないため**今回の判定には含めていません**が、
> 「## 新規に見つかった不具合（今回の判定には含めていない）」に再現手順と実測値を残しました。**対応要否はPM判断をお願いします。**

### 検証環境・検証方法

- `cd chatapp && npx vite build` でビルド確認。
- `cd chatapp && npm start`（Vite dev server / <http://localhost:3000>）を起動し、**実ブラウザ（Chrome 152 headless-shell + Noto Sans CJK）で操作して**検証した。コードリードだけで判定した項目はない。
- 検証開始時に**サーバを停止 → `db/app.db` を削除 → 再起動**し、`db/db.json` からの初期データで開始した（開始時のDBが初期データと完全一致していることも確認済み）。
- リアルタイム性はタブを3つ同時に開いて検証した。
- 幅の検証は 1440 / 1280 / 1024 / 900 / 860 / 780 / 701 / 700 / 600 / 480 / 375 / 320 px。
- **検証中に投入したデータは後片付け済み**。最後にサーバ停止 → `db/app.db` 削除 → 再起動で再シードし、`chats` / `users` / `relations` が `db/db.json` と**完全一致**することをプログラムで確認した（No.47）。
- QAが編集したのはこの `docs/QA_REPORT.md` のみ。`src/` `db/` `socket_event/` は md5 で開始時と一致することを確認済み（`db/app.db` は再生成のため除く）。
- **環境固有の注意**：Vite dev server は1ページあたり619本のESMモジュールを個別リクエストするため、**同一タブでフルリロードを5回以上連続する**とヘッドレスChromeが `net::ERR_INSUFFICIENT_RESOURCES` を出して描画が止まる事象があった。プロダクションビルド（`npx vite preview`、1ページ3リクエスト）では8回連続でも再現しないことを確認済みで、**アプリの不具合ではなく検証環境（dev server + headless-shell）の制約**と判断した。以降のテストはフェーズごとにタブを分けて実施している。

### テストケース

#### A. ラウンド1 FAIL-1 の解消確認（サイドバーヘッダの収まり）

判定基準：`.side-panel-header` の `scrollWidth <= clientWidth` かつ 検索欄・「新着順 ▽」の右端がサイドバー右端以内、かつページ横スクロールなし。

| No | 種別 | 観点 | 手順 | 期待する結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 回帰 | `/chat_list` 幅700以下でヘッダが収まる | admin01でログイン→幅700/600/480/375/320 | scrollWidth<=clientWidth、検索欄・新着順がサイドバー内 | 全幅で `scrollW=167 / clientW=167`、side右端168 に対し検索欄右端159・新着順右端159。横スクロールなし | PASS |
| 2 | 回帰 | `/chat_admin/:id` 幅700以下でヘッダが収まる | 同上（`/chat_admin/c001`） | 同上 | 全幅で `scrollW=167 / clientW=167`、検索欄右端159・新着順右端159 | PASS |
| 3 | 回帰 | `/chat_student` 幅700以下でヘッダが収まる | yamada_taroでログイン→幅700/600/480/375/320 | 同上 | 全幅で `scrollW=167 / clientW=167`、新着順右端159 | PASS |
| 4 | デグレ | 幅900/860/780/701 でデグレしない | 3画面×4幅で計測 | サイドバー240pxに収まる | 全画面・全幅で `scrollW=239 / clientW=239`、検索欄右端225・新着順右端225。横スクロールなし | PASS |
| 5 | デグレ | 幅1280（参考UI基準幅）でデグレしない | 3画面で計測 | サイドバー360pxに収まる | 全画面で `scrollW=359 / clientW=359`、検索欄右端345・新着順右端345 | PASS |
| 6 | 境界値 | 幅320px（最小級）でも収まる | 3画面で計測 | 収まる | 全画面で `scrollW=167 / clientW=167`、横スクロールなし | PASS |
| 7 | 正常系 | 検索文字入力中（クリアボタン表示）でも収まる | 幅700/480/375/320で「鈴木」を入力 | 検索欄＋クリアが収まる | 全幅で `scrollW=167 / clientW=167`、検索欄右端93・クリア右端159・新着順右端159。`/chat_list` `/chat_admin` とも同値 | PASS |
| 8 | 正常系 | 「新着順 ▽」のラベル自体が省略されない | 幅700/480/375/320で `.side-sort` を計測 | 文字が切れない | `.side-sort` は全幅で `scrollW=80 / clientW=80`（収まる）、テキストは「新着順 ▽」全体を表示。実画面のスクリーンショットでも全文表示を確認 | PASS |
| 9 | 回帰 | 幅700以下で一覧の時刻が非表示になる（仕様どおり） | 幅600と900で `.side-item-time` の display | 600=none / 900=block | 幅600 `none` / 幅900 `block` | PASS |
| 10 | 要件 | 修正が指定どおりCSSで行われている | `src/css/chat-common.css` の `@media (max-width:700px)` | `flex-wrap: nowrap` | `.side-panel-header { flex-wrap: nowrap; padding: 8px; }`。`.chat-list-search-row` `.chat-list-sort-row` `.chat-admin-search-row` `.chat-admin-sort-row` に `min-width:0` あり | PASS |

#### B. ラウンド1 FAIL-2 の解消確認（候補者画面の送信直後のスクロール）

判定基準：送信直後に最新の `.message-row` が `.message-area` に**完全に収まる**（`完全可視: true`）かつスクロール残り0px、かつ二重送信なし。

| No | 種別 | 観点 | 手順 | 期待する結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 11 | 正常系 | 幅1280 通常メッセージ送信直後 | 「メッセージ」→入力→紙飛行機 | 完全可視・残り0 | `完全可視:true` / 残り0 / `top529 bottom575` （領域 `184〜627`） | PASS |
| 12 | 正常系 | 幅1280 緊急メッセージ送信直後 | 緊急→1/3→2/3→3/3→送信 | 完全可視・残り0 | `完全可視:true` / 残り0 / `top491 bottom575`。緊急タグ「面接 ｜ 欠席連絡」付き | PASS |
| 13 | 正常系 | 幅900 通常／緊急 | 同上 | 完全可視・残り0 | 通常 `true`/残り0（`bottom632` 領域下端`675`）、緊急 `true`/残り0 | PASS |
| 14 | 正常系 | 幅700 通常／緊急 | 同上 | 完全可視・残り0 | 通常 `true`/残り0、緊急 `true`/残り0 | PASS |
| 15 | 正常系 | 幅480 通常／緊急 | 同上 | 完全可視・残り0 | 通常 `true`/残り0、緊急 `true`/残り0 | PASS |
| 16 | 正常系 | 幅375 通常／緊急 | 同上 | 完全可視・残り0 | 通常 `true`/残り0、緊急 `true`/残り0 | PASS |
| 17 | 二重処理 | 送信したものが2回表示されない | 上記10回の送信すべてで確認 | 行数の増加が毎回+1 | `.message-row` の増加は毎回ちょうど+1（4→5→6…13） | PASS |
| 18 | 二重処理 | DBにも二重登録されない | 送信後に `db/app.db` を直接確認 | 各本文1行ずつ | `QA2-%` 10件すべて `COUNT=1`。重複0件 | PASS |
| 19 | 正常系 | 送信後に初期状態（大ボタン2つ）へ戻る | 各幅の送信後 | 大ボタン2つ | 全10回で「2個の大ボタン」 | PASS |
| 20 | 回帰 | メッセージ領域の高さがステップ間で変わらない | menu/msg入力/1-3/2-3/3-3 で `.message-area` を計測 | 全ステップ同値 | 幅1280は全ステップ **444px**、幅900は全ステップ **526px** で一定 | PASS |
| 21 | 回帰 | 下部（案内バー＋フッター）の合計高さが統一されている | 同上 | 全ステップ同値 | 幅1280：menu 0+205 / 1-3 48+157 / 2-3 48+157 / 3-3 113+92 = **すべて205px**。幅900：0+157 / 38+119 / 38+119 / 77+80 = **すべて157px**。申し送りの数値と一致 | PASS |
| 22 | 回帰 | 緊急の各ステップの「戻る」が効く | 3/3→戻る→2/3→戻る→1/3→戻る | 1つ前に戻る | 3/3→「内容を選択してください ( 2 / 3 )」→「関係するイベントを選択してください ( 1 / 3 )」→大ボタン2つ。幅1280/900とも同じ | PASS |

#### C. 必須要件（CSS配置ルール・ビルド）

| No | 種別 | 観点 | 手順 | 期待する結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 23 | 要件 | `.vue` 内にCSSルールの直書きが0行 | `src/App.vue` `src/components/*.vue` の `<style>` を全走査 | 中身が空で `src` 属性のみ | `Chat.vue:106` `ChatAdmin.vue:399` `ChatList.vue:186` `ChatStudent.vue:441` `Login.vue:73` はいずれも `<style scoped src="../css/xxx.css"></style>` の1行のみ。`App.vue` `AppHeader.vue` は `<style>` 自体なし。**CSSルール0行** | PASS |
| 24 | 要件 | `.vue` にインライン `style="..."` が無い | 全 `.vue` を grep | 0件 | 0件 | PASS |
| 25 | 要件 | `.vue` に `:style` バインドが無い | 全 `.vue` を grep | 0件 | 0件 | PASS |
| 26 | 要件 | 共通CSSが `src/main.js` からパス参照で読まれている | `src/main.js` | 3本import | `import "./css/base.css"` `import "./css/app-header.css"` `import "./css/chat-common.css"` | PASS |
| 27 | 要件 | 画面固有CSSが `<style scoped src>` でパス参照されている | 各SFC | 5画面すべて | Login / ChatList / ChatAdmin / ChatStudent / Chat(旧) の5画面すべて `../css/*.css` を参照 | PASS |
| 28 | 要件 | 参照先CSSが実在する（パス切れなし・孤立ファイルなし） | 8参照をファイル実在チェック＋逆引き | 8件すべて実在、孤立0 | `base` `app-header` `chat-common` `login` `chat-list` `chat-admin` `chat-student` `chat-legacy` すべて実在。8本とも参照元1件ずつで孤立0 | PASS |
| 29 | 要件 | パス参照したCSSがビルド成果物に実際に含まれる | `dist/assets/index-b79c71a8.css` を検索 | 各画面のクラスが出力される | `.app-shell` `.app-header` `.side-panel-header` `.chat-list-search-row` `.chat-list-sort-row` `.chat-admin-search-row` `.chat-admin-sort-row` `.student-choices` `.student-menu` `.bubble-mine` `.urgent-tag` `.date-pill` `.login-card` すべて出力あり。`scoped` の `data-v-` ハッシュも5種類（SFC5件分） | PASS |
| 30 | 正常系 | ビルドが通る | `npx vite build` | エラーなし | `✓ 619 modules transformed. ✓ built in 4.66s`。エラー0、chunk sizeの既存警告のみ | PASS |

#### D. 回帰（差分の確認）

| No | 種別 | 観点 | 手順 | 期待する結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 31 | 回帰 | `<script setup>` に差分が無い（AppHeader.vue は新規なので対象外） | 各SFCのscriptブロックのみ抽出してHEADとdiff | AppHeaderのimport追加のみ | `App.vue` `Chat.vue` `Login.vue` は完全一致。`ChatList` `ChatAdmin` は `import AppHeader from "./AppHeader.vue"` の1行追加のみ。`ChatStudent` は未使用の `import userIcon` が同importに置換のみ。**ラウンド1から増減なし** | PASS |
| 32 | 回帰 | `db/` `socket_event/` に差分が無い | `git diff HEAD -- db socket_event` | 差分なし | 差分なし（出力0行） | PASS |
| 33 | 回帰 | `chatDataSource.js` `chatFormat.js` `router/` `socketManager.js` `plugins/` に差分が無い | `git diff HEAD -- ...` | 差分なし | 差分なし（出力0行） | PASS |
| 34 | 回帰 | QAが `src/` `db/` `socket_event/` を改変していない | 検証前後で md5sum を比較 | `db/app.db` 以外一致 | 26ファイルすべて一致。差分は再生成した `db/app.db` のみ | PASS |

#### E. 回帰（ラウンド1でPASSした主要な表示・操作）

| No | 種別 | 観点 | 手順 | 期待する結果 | 実際の結果 | 判定 |
| --- | --- | --- | --- | --- | --- | --- |
| 35 | 未ログイン | `/chat_list` `/chat_admin/c001` `/chat_student` 直打ちでログイン画面に戻る | 未ログインで直打ち（各URL別タブ） | `/` へ | 3URLとも `path:"/"`・ログイン画面が描画されている（`.login-button` あり） | PASS |
| 36 | 異常系 | 未入力／誤パスワードでピンク背景の赤字エラー | 空のまま押下 → `admin01`/`wrong` | エラー表示・遷移しない | 「IDまたはパスワードが正しくありません」／文字色 `rgb(211,47,47)`・背景 `rgb(246,220,220)`。URLは `/` のまま | PASS |
| 37 | 正常系 | 共通ヘッダ（水色ロゴ／名前／イニシャルアバター） | admin01でログイン | ロゴ水色・名前・イニシャル | ロゴ「楽楽WORKS」色 `rgb(0,168,222)`、名前「田中 一郎」、アバター「田」 | PASS |
| 38 | 正常系 | 一覧の行構成・未読バッジ・未読行の背景 | `/chat_list` | 5行・水色バッジ・薄青背景 | 5行（山田/鈴木/佐藤/高橋/伊藤）。バッジ背景 `rgb(0,168,222)`。未読行 `rgb(240,248,255)`、既読行 `rgba(0,0,0,0)` | PASS |
| 39 | 正常系／境界値 | 検索・クリア・0件表示 | 「鈴木」→クリア→「zzz該当なし」 | 1行→5行→0件文言 | 5→1行（クリアボタン出現）→クリアで値`""`・5行→0件で「該当するチャットはありません」 | PASS |
| 40 | 正常系 | 「新着順 ▽」は表示専用 | ラベルをクリック | 並び順が変わらない | クリック前後で名前の並びが完全一致 | PASS |
| 41 | 正常系 | 行クリックで遷移・別候補者へ切替・選択行ハイライト | 2行目→1行目をクリック | 遷移とハイライト | `/chat_admin/c002`「鈴木 花子/鈴」→ `/chat_admin/c001`「山田 太郎」。`.side-item-active` は1件、背景 `rgb(232,247,252)` | PASS |
| 42 | 正常系 | 日付ピル・吹き出しの左右と配色・緊急タグ | `/chat_admin/c001` を表示 | 左=白＋枠、右=水色、緊急タグはピンク | 日付ピル `["2026/8/26","今日"]`。相手＝白 `rgb(255,255,255)`＋`1px solid rgb(213,218,222)`・左448、自分＝`rgb(183,236,247)`・右1248。緊急タグ背景 `rgb(231,182,182)`、文言「面接 ｜ 欠席連絡」 | PASS |
| 43 | 異常系 | 空欄・空白のみでは送信できない | 入力欄が空／半角スペース | disabled＋薄い | `disabled:true` / `opacity:0.35`、空白のみでも `disabled:true`。空欄Enterでも行数増加0 | PASS |
| 44 | 回帰／二重処理 | Enter送信・Enter連打・送信ボタン2連打 | 採用担当画面で送信 | 毎回1件のみ | Enter送信＝行増加1・領域内出現数1・入力欄クリア。Enter連打＝行増加1・出現数1。ボタン2連打＝行増加1・出現数1 | PASS |
| 45 | リアルタイム | 候補者→採用担当／採用担当→候補者／一覧の即時更新 | タブ3枚（admin=c001／student／一覧） | 相手側に1件だけ増える | 候補者送信でadmin側 行増加1・出現数1、一覧の先頭行が `山田 太郎｜QA2-RT-S2A-…｜13:00｜1` に更新。採用担当送信でstudent側 行増加1・出現数1、最新バブルは `bubble bubble-other`・完全可視 | PASS |
| 46 | 永続化 | サーバ再起動後もメッセージが残る | 停止→再起動→画面確認 | 残る | 再起動前後ともDB `QA2-%` 15件／全24件。画面上も `QA2-` 15件・行数18で一致 | PASS |
| 47 | 永続化／後片付け | リロードでログイン維持／DBが初期状態に戻る | 各画面でリロード／最後に app.db 削除→再起動 | 維持される／初期データ一致 | リロード後も `/chat_admin/c001`「田中 一郎」、`/chat_student` は大ボタン2つのまま。後片付け後は `chats` `users` `relations` すべて `db/db.json` と**完全一致**（`QA2-%` 0件、全9件） | PASS |
| 48 | 異常系／境界値 | 権限外URL・存在しないchat_id・長文・全幅の崩れ・コンソールエラー | `admin01`→`/chat_student`、`yamada_taro`→`/chat_list`、`/chat_admin/c999`、300文字の長文、12段階の幅 | 崩れない・エラーなし | 権限外は両方 `/` へ。`/chat_admin/c999` はヘッダ「チャット」＋「メッセージはまだありません」でJSエラーなし。長文は幅1280/480とも領域内に収まり横スクロールなし。**3画面×12幅すべてで縦横スクロールなし・バブルのはみ出し0**。全シナリオを通してコンソールエラー **0件** | PASS |

### 失敗ケースの詳細

**なし（今回の判定対象で失敗したケースはありません）。**

ラウンド1の2件はいずれも解消を実測で確認しました。参考として、修正前後の比較を残します。

#### FAIL-1（ラウンド1 No.72）幅700px以下でサイドバーの検索欄と「新着順 ▽」が見切れる → **解消**

```text
【ラウンド1（修正前）/chat_admin】
幅700 {"side":{"w":168},"search":{"l":8,"r":220},"sort":{"l":138,"r":220},"headerScrollW":220,"headerClientW":167}
幅375 {"side":{"w":168},"search":{"l":8,"r":220},"sort":{"l":138,"r":220},"headerScrollW":220,"headerClientW":167}

【ラウンド2（修正後）/chat_admin】
幅 700 OK  scrollW=167 clientW=167 side右端=168(w168) 検索右端=159 新着順右端=159 横スクロール=false
幅 600 OK  scrollW=167 clientW=167 side右端=168(w168) 検索右端=159 新着順右端=159 横スクロール=false
幅 480 OK  scrollW=167 clientW=167 side右端=168(w168) 検索右端=159 新着順右端=159 横スクロール=false
幅 375 OK  scrollW=167 clientW=167 side右端=168(w168) 検索右端=159 新着順右端=159 横スクロール=false
幅 320 OK  scrollW=167 clientW=167 side右端=168(w168) 検索右端=159 新着順右端=159 横スクロール=false
幅 375 [検索入力中] OK  scrollW=167 clientW=167 検索右端=93 クリア右端=159 新着順右端=159 side右端=168
```

#### FAIL-2（ラウンド1 No.74）候補者画面で送信直後に自分のメッセージが下端で見切れる → **解消**

```text
【ラウンド1（修正前）幅1280】
メッセージ入力中: {"scrollTop":352,"scrollHeight":861,"clientHeight":509,"残り":0}
送信直後:        {"scrollTop":418,"scrollHeight":927,"clientHeight":444,"残り":65}
最新バブル: { '完全可視': false, bottom: 641, areaBottom: 627 }

【ラウンド2（修正後）】
幅1280 通常送信後 領域: {"scrollTop":105,"scrollHeight":549,"clientHeight":444,"残り":0}
       最新: {"完全可視":true,"top":529,"bottom":575,"areaTop":184,"areaBottom":627,"行数":4}
幅1280 緊急送信後 最新: {"完全可視":true,"top":491,"bottom":575,"areaBottom":627,"緊急タグ":"面接 ｜ 欠席連絡"}
幅 900 通常/緊急      : いずれも 完全可視:true / 残り0
幅 700 通常/緊急      : いずれも 完全可視:true / 残り0
幅 480 通常/緊急      : いずれも 完全可視:true / 残り0
幅 375 通常/緊急      : いずれも 完全可視:true / 残り0

（メッセージ領域の高さがステップ間で変わらなくなったことが根本解消の根拠）
幅1280: menu 444 / msg入力 444 / 1-3 444 / 2-3 444 / 3-3 444
幅 900: menu 526 / msg入力 526 / 1-3 526 / 2-3 526 / 3-3 526
下部合計: 幅1280 = 205/205/205/205、幅900 = 157/157/157/157
```

### 新規に見つかった不具合（今回の判定には含めていない）

#### 指摘-1 幅480px以下で、候補者画面の初期メニュー「メッセージ」大ボタンが画面外にはみ出す

- **重要度**: 中（幅375px以下では「メッセージ」ボタンがほぼ押せない）
- **今回の修正との関係**: **無関係**。UI-2で変更したのは `.student-menu` / `.student-choices` の**高さ**と `chat-common.css` のサイドバー幅まわりのみで、この症状は**幅方向**の問題。UI-1の時点から存在していた（ラウンド1では幅480/375での候補者フッターを計測しておらず見落としていた。QA側の観点漏れです）。
- **仕様上の扱い**: `TASKS.md` に記載のレスポンシブ対応幅は「幅900px以下」「幅700px以下」までで、**480px以下は文書化された対応範囲外**。参考UIも1280×832基準。そのため今回の判定はPASSとし、対応要否はPM判断としています。
- **再現手順**:
  1. `yamada_taro` / `pass` でログインする（`/chat_student`）
  2. ブラウザ幅を **480px以下**（480 / 375 / 320）にする
  3. 初期状態（大ボタン2つ）の画面下部を見る
- **期待する結果**: 「緊急連絡」「メッセージ」の2つの大ボタンが画面内に収まる
- **実際の結果**:

  ```text
  （.student-footer と .student-menu-button の実測。footer[左,右] / ボタン(左-右, 幅)）
  幅 700 OK  footer[168,700] scrollW=532 clientW=532 ボタン=緊急連絡(184-428,w244) メッセージ(440-684,w244)
  幅 600 OK  footer[168,600] scrollW=432 clientW=432 ボタン=緊急連絡(184-378,w194) メッセージ(390-584,w194)
  幅 480 NG  footer[168,480] scrollW=316 clientW=312 ボタン=緊急連絡(184-328,w144) メッセージ(340-484,w144)
  幅 375 NG  footer[168,375] scrollW=316 clientW=207 ボタン=緊急連絡(184-328,w144) メッセージ(340-484,w144)
  幅 320 NG  footer[168,320] scrollW=316 clientW=152 ボタン=緊急連絡(184-328,w144) メッセージ(340-484,w144)

  （はみ出し判定：ボタン右端 > 画面幅）
  幅480 menu: 緊急連絡 はみ出しfalse / メッセージ はみ出しtrue（右端484 > 480、4pxのみ）
  幅375 menu: 緊急連絡 はみ出しfalse / メッセージ はみ出しtrue（右端484 > 375、35pxしか見えない）
  幅320 menu: 緊急連絡 はみ出しtrue（右端328 > 320） / メッセージ はみ出しtrue（左端340 > 320 で完全に画面外）
  ```

  ページ全体の横スクロールバーは出ないため、スクロールして押すこともできない。
  なお **1/3・2/3・3/3 のステップは幅480/375/320のいずれでもはみ出さない**（例：幅320の1/3は 面接176-208 / インターン220-252 / その他イベント264-296）。**初期メニューの大ボタン2つだけの問題**。
- **参考（原因の見立て）**: `src/css/chat-student.css` の `.student-menu` は `grid-template-columns: 1fr 1fr` だが、`.student-menu-button` に `min-width: 0` が無いためグリッドアイテムの最小幅が内容幅（幅900px以下では縦積み＋タイトル20px＋`letter-spacing`）で下限144pxに張り付く。144×2＋gap12＝300px に対しチャット領域は幅375で207pxしかない。
- **推定担当**: UIエンジニア（※PMが最終判断します）

### 備考（FAILにしていない相違点・確認結果）

1. **1/3・2/3の選択肢ボタンが参考UIよりやや低い（180px → 132px）＝許容範囲と判断**
   参考UI（`image/MacBook Air - 10.png` / `- 11.png`）と実装のスクリーンショットを1280×832で並べて比較した。
   - 参考UIは案内バーの上端が y≈610、選択肢ボタンの上端が y≈663 で、**ボタンの下端が832pxのキャンバスからはみ出して切れている**（1/3・2/3とも）。つまり参考UI自体が832px高に収まっていない。
   - 実装は案内バー上端 y≈630、ボタン 686〜818 で**画面内に完全に収まる**。ボタン幅・配置（1/3=横3列、2/3=2列×2行）・文字サイズ・角丸・水色の枠線・選択中の淡い水色塗りは参考UIと一致。
   - 高さが低い分だけ見た目の迫力は落ちるが、**「参考UIでは切れていた部分を画面内に収めた結果」であり、機能・レイアウトの再現度は下がっていない**ため許容範囲と判断した。`menu`（大ボタン2つ）は180pxのままで参考UI（`- 6.png`）どおり。
2. **時刻と「既読」の併記（既知）**：参考デザインには無いが既存機能として小さいグレー文字で残っている。表示崩れなし。要否はPM判断。
3. **日付ピルの書式が画面間で揃っていない（既知）**：候補者画面は「2026年 8月26日」、採用担当画面は `chatFormat.js` の `formatDateLabel` のままで「2026/8/26」「今日」。今回も同じ（実測 `["2026/8/26","今日"]` / 候補者側「2026年 8月26日」）。解消にはFEによる `chatFormat.js` への整形関数追加が必要。
4. **2/3の選択肢文言が参考デザインと異なる（既知）**：実装 `欠席連絡 / 日程変更 / Zoomに入れない / その他`、参考 `欠席連絡 / 日程調整 / 機材トラブル / その他`。`<script setup>` の定数 `URGENT_DETAILS` をそのまま表示しているため。
5. **1/3の3つ目の文言差（新規に気付いた軽微な差）**：実装「その他イベント」、参考UI（`- 10.png`）「その他」。4と同様に `<script setup>` の定数由来で、ロジック変更禁止のため差分として記載のみ。表示崩れはない。
6. **「新着順 ▽」は表示専用（既知）**：クリックしても並び順が変わらないことを実際にクリックして確認済み（No.40）。
7. **送信後に3/3の入力欄ではなく初期状態に戻る（既知）**：参考UI（`- 14.png`）とは異なるが `resetToMenu()` の既存挙動どおり。
8. **吹き出しのしっぽは `clip-path` による近似（既知）**：形状は厳密一致ではないが位置・向き・色は一致。軽微。
9. **チャット一覧の右パネルに未読件数と操作案内がある（既知）**：参考デザインは完全な空白。軽微。
10. **既読のリアルタイム反映は行われない（既存仕様）**：`chatDataSource.js` に `readEvent` の購読が無いため。今回未変更。
11. **未定義URL（例 `/nowhere`）は真っ白（既存仕様）**：ルーターにcatch-allが無いため。`src/router/` は今回未変更。
12. **旧サンプル画面 `/chat`（`Chat.vue`）は到達経路が無い（既存仕様）**：`beforeEnter` が `from.name === "login"` を要求するがログイン成功時は `chat_list` / `chat_student` にしか遷移しない。未ログインでの直打ちは `/` に戻ることは確認済み。
13. **サイドバー検索欄のプレースホルダが幅700px以下で途中までしか見えない**：`名前・メッセージで検索` が入力欄幅（151px）に対して長いため、input自身の描画で切れる（レイアウトのはみ出しではない。`scrollWidth 149 <= clientWidth 149`）。実害は小さく、FAILにはしていない。
