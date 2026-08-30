// 緊急連絡のポップアップ通知を表示するための Service Worker
//
// 通知に「確認」ボタン（actions）を付けられるのは Service Worker 経由の通知だけのため、
// 画面から直接 new Notification() を使わずにこのファイルを経由している。
// 表示・消去の指示は src/urgentNotification.js から出す。

// 更新したコードをすぐ使えるよう、待機せずに有効化する
self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

// 通知が押されたときの処理
//
// 「確認」ボタン（event.action === "confirm"）を押したときだけ確認とみなして通知を閉じる。
// バナー本体のクリックはアプリを前面に出すだけで、通知は残したままにする
// （確認ボタンを押すまで消えない、という要件のため）。
// ただし確認ボタンを出せないブラウザでは押しようがないため、
// 表示側が data.confirmOnClick を立てている場合に限り、本体のクリックも確認として扱う。
self.addEventListener("notificationclick", (event) => {
  const messageId = event.notification.tag
  const isConfirm = event.action === "confirm" || event.notification.data?.confirmOnClick === true

  if (isConfirm) {
    event.notification.close()
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        if (clientList.length === 0) {
          // 画面が閉じられている場合は確認をサーバに伝えられないため、アプリを開く
          // サーバ側は未確認のままなので、開いた画面で通知が出し直される
          return self.clients.openWindow("/chat_list")
        }

        if (isConfirm) {
          clientList.forEach((client) => {
            client.postMessage({ type: "urgentAcknowledged", message_id: messageId })
          })
        }

        // 採用担当が内容を確認できるよう、最初の画面を前面に出す
        return clientList[0].focus?.()
      })
      // 前面に出せなかった場合でも、確認そのものは済んでいるので握りつぶす
      .catch((error) => console.warn("sw - notificationclick", error))
  )
})
