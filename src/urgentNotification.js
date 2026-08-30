// 緊急連絡は画面内に必ず表示し、利用可能ならブラウザ（OS）通知も併用する。
// 通知の表示とメッセージの既読は独立して扱う。
import { ref } from "vue"
import {
  acknowledgeUrgent,
  fetchPendingUrgentNotices,
  onReconnect,
  onUrgentAcknowledged,
  onUrgentNotice
} from "./chatDataSource.js"

// #region local variable
// Service Worker の登録を待つ Promise。使えない環境では null に解決する
// 登録の途中で通知の表示・消去が呼ばれても取りこぼさないよう、値ではなく Promise で持つ
let registrationPromise = null
// Service Worker が使えない環境で表示した通知（message_id -> Notification）
// registration.getNotifications() が使えないため、閉じるために自前で持っておく
const fallbackNotifications = new Map()
// 購読の解除関数。停止時にまとめて呼ぶ
let unsubscribes = []
// Service Worker からの確認メッセージを受け取るハンドラ
let onServiceWorkerMessage = null
// 二重に起動しないためのフラグ
let isActive = false
let generation = 0
const acknowledgedIds = new Set()
// #endregion

// #region reactive state
// 通知の許可状態（"default" / "granted" / "denied"）。ヘッダの許可ボタンの出し分けに使う
export const notificationPermission = ref(
  typeof Notification === "undefined" ? "denied" : Notification.permission
)
// 採用担当としてログインしていて、通知を出す状態かどうか
export const isUrgentNotifierActive = ref(false)
export const urgentPopups = ref([])
// #endregion

// #region local methods
// 通知の2行目に出す内容を作る（例：「面接：欠席連絡」）
// カテゴリも内容も無い場合は本文で代用する
const formatUrgentSummary = (notice) => {
  const parts = [notice.category, notice.detail].filter((part) => part != null && part !== "")
  return parts.length === 0 ? notice.contents : parts.join("：")
}

// この環境の通知が「確認」ボタン（actions）に対応しているか
// Firefox などは Service Worker の通知でも actions を無視するため、その場合は本体クリックを確認とみなす
const canUseActions = () => {
  return typeof Notification !== "undefined" && "actions" in Notification.prototype
}

// Service Worker を登録し、通知を出せる状態（active）になるまで待つ
// register() は worker が installing のうちに resolve するため、そのまま showNotification() を
// 呼ぶと "no active worker" で失敗する。navigator.serviceWorker.ready で active を待つ
const registerServiceWorker = async () => {
  // Service Worker は https か localhost でしか動かない
  if (!("serviceWorker" in navigator) || !window.isSecureContext) {
    console.warn(
      "urgentNotification - OS通知が利用できない接続では画面内ポップアップを使用します"
    )
    return null
  }

  try {
    await navigator.serviceWorker.register("/sw.js")
    // 有効化されない環境で固まらないよう、待ち時間に上限を設ける
    let timeout
    const ready = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => { timeout = setTimeout(() => resolve(null), 5000) })
    ]).finally(() => clearTimeout(timeout))

    if (ready?.active == null) {
      console.warn("urgentNotification - Service Worker が有効になりませんでした")
      return null
    }
    return ready
  } catch (error) {
    console.warn("urgentNotification - Service Worker を登録できませんでした", error)
    return null
  }
}

// 有効化まで済んだ Service Worker の登録を返す。使えない環境では null を返す
const getRegistration = async () => {
  return registrationPromise == null ? null : registrationPromise
}

// 同じ緊急連絡の通知が既に出ているかどうか
// Service Worker の登録はタブをまたいで共有されるため、他のタブが出した通知もここで見つかる
const isAlreadyShown = async (messageId) => {
  const swRegistration = await getRegistration()
  if (swRegistration == null) {
    return fallbackNotifications.has(messageId)
  }
  return (await swRegistration.getNotifications({ tag: messageId })).length > 0
}

// 「出ているか調べる → 出す」の間に他のタブが割り込まないよう、ブラウザ全体で順番待ちさせる
// Web Locks が使えない場合はそのまま実行する（その環境では稀に二重表示になりうる）
const withDisplayLock = async (run) => {
  if (navigator.locks?.request == null) {
    return run()
  }
  return navigator.locks.request("urgentNotification.display", run)
}

// 緊急連絡をブラウザの通知として表示する
// tag に message_id を入れることで、同じ連絡が二重に出るのを防ぎ、閉じるときの目印にもする
const showNotice = async (notice) => {
  if (!isActive || acknowledgedIds.has(notice.message_id)) return
  if (!urgentPopups.value.some((item) => item.message_id === notice.message_id)) {
    urgentPopups.value.push({ ...notice, summary: formatUrgentSummary(notice), confirming: false, error: "" })
  }
  const currentGeneration = generation
  const isCurrent = () => isActive && generation === currentGeneration && !acknowledgedIds.has(notice.message_id)
  if (!window.isSecureContext || typeof Notification === "undefined" || Notification.permission !== "granted") return

  // 1行目：候補者名（担当：採用担当名） / 2行目：内容
  const title = `${notice.student_user_name}（担当：${notice.admin_user_name}）`
  const options = {
    body: formatUrgentSummary(notice),
    tag: notice.message_id,
    // 誰かが「確認」を押すまで通知を消さない
    requireInteraction: true,
    // 同じ tag の通知を出し直すとき、既定では差し替えるだけでバナーが出ない
    // 緊急連絡は気づいてもらえないと意味がないため、出し直しでも必ず知らせる
    renotify: true,
    data: {
      message_id: notice.message_id,
      // 確認ボタンを出せない環境では、バナー本体のクリックを確認として扱ってもらう
      confirmOnClick: !canUseActions()
    }
  }

  // 同じ緊急連絡について通知が二重に出ないようにする
  // 採用担当が複数のタブを開いていると、各タブが同じ通知を出そうとするため
  await withDisplayLock(async () => {
    try {
      if (await isAlreadyShown(notice.message_id) || !isCurrent()) {
        return
      }

      const swRegistration = await getRegistration()
      if (!isCurrent()) return
      if (swRegistration != null) {
        await swRegistration.showNotification(title, {
          ...options,
          actions: canUseActions() ? [{ action: "confirm", title: "確認" }] : []
        })
        if (!isCurrent()) await closeNotice(notice.message_id)
        return
      }

      // Service Worker が使えない場合はボタンを付けられないため、本体のクリックを確認とみなす
      const notification = new Notification(title, options)
      notification.onclick = () => {
        notification.close()
        fallbackNotifications.delete(notice.message_id)
        sendAcknowledge(notice.message_id)
      }
      fallbackNotifications.set(notice.message_id, notification)
    } catch (error) {
      console.error("urgentNotification - 通知を表示できませんでした", error)
    }
  })
}

// 表示中の通知を閉じる
const closeNotice = async (messageId) => {
  urgentPopups.value = urgentPopups.value.filter((item) => item.message_id !== messageId)
  const fallback = fallbackNotifications.get(messageId)
  if (fallback != null) {
    fallback.close()
    fallbackNotifications.delete(messageId)
  }

  const swRegistration = await getRegistration()
  if (swRegistration == null) {
    return
  }
  const notifications = await swRegistration.getNotifications({ tag: messageId })
  notifications.forEach((notification) => notification.close())
}

// 表示中の通知をすべて閉じる（ログアウト時に使う）
const closeAllNotices = async () => {
  urgentPopups.value = []
  fallbackNotifications.forEach((notification) => notification.close())
  fallbackNotifications.clear()

  const swRegistration = await getRegistration()
  if (swRegistration == null) {
    return
  }
  const notifications = await swRegistration.getNotifications()
  notifications.forEach((notification) => notification.close())
}

// 「確認」が押されたことをサーバに伝える
// サーバが採用担当全員へ配信し直すので、自分の通知もその配信で閉じられる
export const confirmUrgentNotice = async (messageId) => {
  const popup = urgentPopups.value.find((item) => item.message_id === messageId)
  if (!isActive || popup?.confirming) return
  const currentGeneration = generation
  if (popup) { popup.confirming = true; popup.error = "" }
  try {
    await acknowledgeUrgent(messageId)
    if (!isActive || generation !== currentGeneration) return
    acknowledgedIds.add(messageId)
    await closeNotice(messageId)
  } catch (error) {
    console.warn("urgentNotification - 確認をサーバに伝えられませんでした", error)
    if (popup) popup.error = "確認を送信できませんでした。もう一度お試しください。"
  } finally {
    if (popup) popup.confirming = false
  }
}
const sendAcknowledge = confirmUrgentNotice

// 通知が出たままの緊急連絡を取り直して表示する
// ログイン直後や再接続時に、取りこぼした通知を出し直すために使う
const restorePendingNotices = async () => {
  const currentGeneration = generation
  try {
    const notices = await fetchPendingUrgentNotices()
    // 既に出ている通知は showNotice 側で除かれるため、ここでは順に渡すだけでよい
    // （Service Worker の通知はリロードしても消えないので、出し直しにはならない）
    for (const notice of notices) {
      if (!isActive || generation !== currentGeneration) return
      await showNotice(notice)
    }
  } catch (error) {
    console.warn("urgentNotification - 未確認の緊急連絡を取得できませんでした", error)
  }
}
// #endregion

// #region public methods
// 通知の許可を求める。許可されていれば true を返す
//
// 必ずボタンのクリックなど「ユーザー操作の直後」に呼ぶこと。
// await を挟んだあとに呼ぶと Chrome ではユーザー操作とみなされず、
// アドレスバーの小さなアイコンだけを出して "denied" で解決してしまう
// （一度 denied になるとページ側からは要求し直せなくなる）
export const requestNotificationPermission = async () => {
  if (!window.isSecureContext || typeof Notification === "undefined") {
    notificationPermission.value = "denied"
    return false
  }

  if (Notification.permission !== "default") {
    notificationPermission.value = Notification.permission
    return notificationPermission.value === "granted"
  }

  notificationPermission.value = await Notification.requestPermission()
  return notificationPermission.value === "granted"
}

// いま通知がどういう状態なのかをコンソールに出す
// 通知が来ないときの切り分け用。画面からは window.__urgentNotificationDebug() でも呼べる
export const logNotificationDiagnostics = async () => {
  const swRegistration = await getRegistration()
  const state = {
    購読中: isActive,
    通知の許可: typeof Notification === "undefined" ? "Notification 非対応" : Notification.permission,
    セキュアコンテキスト: window.isSecureContext,
    ServiceWorker対応: "serviceWorker" in navigator,
    ServiceWorker有効: swRegistration?.active != null,
    確認ボタン対応: canUseActions(),
    画面内の通知数: urgentPopups.value.length,
    表示中の通知数: swRegistration == null ? fallbackNotifications.size : (await swRegistration.getNotifications()).length
  }
  console.table(state)
  return state
}

// 通知の購読が始まっていなければ始める（何度呼んでも二重には始まらない）
export const ensureUrgentNotifier = () => {
  return startUrgentNotifier()
}

// 緊急連絡の通知を受け取れるようにする（採用担当でログインしたときに呼ぶ）
export const startUrgentNotifier = async () => {
  if (isActive) {
    return
  }
  isActive = true
  generation++
  acknowledgedIds.clear()
  isUrgentNotifierActive.value = true

  // 登録の完了を待たずに購読を始められるよう、Promise のまま保持する
  registrationPromise = registerServiceWorker()

  // Service Worker の「確認」ボタンから届く通知を受け取る
  if ("serviceWorker" in navigator) {
    onServiceWorkerMessage = (event) => {
      if (event.data?.type === "urgentAcknowledged") {
        sendAcknowledge(event.data.message_id)
      }
    }
    navigator.serviceWorker.addEventListener("message", onServiceWorkerMessage)
  }

  // 新しい緊急連絡が届いたら通知を出す
  unsubscribes.push(
    onUrgentNotice((notice) => {
      // 通知が出ないときに「サーバから届いていないのか、表示に失敗したのか」を切り分けられるようにする
      console.info("urgentNotification - 緊急連絡を受信", notice.message_id)
      showNotice(notice)
    })
  )
  // 誰かが確認したら、自分の通知も閉じる
  unsubscribes.push(onUrgentAcknowledged((data) => {
    acknowledgedIds.add(data.message_id)
    return closeNotice(data.message_id)
  }))
  // 切断中に届いた緊急連絡を取り直す
  unsubscribes.push(onReconnect(() => restorePendingNotices()))

  // ここでは許可を求めない
  // この時点ではユーザー操作が切れており、Chrome だと勝手に "denied" にされてしまうため、
  // 許可はヘッダの「緊急連絡の通知を許可」ボタン（＝ユーザー操作の直後）から求める
  notificationPermission.value =
    typeof Notification === "undefined" ? "denied" : Notification.permission

  await restorePendingNotices()
  await logNotificationDiagnostics()
}

// 通知の受け取りをやめ、表示中の通知を閉じる（ログアウトしたときに呼ぶ）
export const stopUrgentNotifier = async () => {
  if (!isActive) {
    return
  }
  isActive = false
  const stoppedGeneration = ++generation
  isUrgentNotifierActive.value = false

  unsubscribes.forEach((unsubscribe) => unsubscribe())
  unsubscribes = []

  if (onServiceWorkerMessage != null) {
    navigator.serviceWorker.removeEventListener("message", onServiceWorkerMessage)
    onServiceWorkerMessage = null
  }

  await closeAllNotices()
  if (generation === stoppedGeneration) registrationPromise = null
}

// ヘッダの「緊急連絡の通知を許可」ボタンから呼ぶ
// 許可されたら、まだ確認されていない緊急連絡の通知を出し直す
export const enableUrgentNotification = async () => {
  // 購読がまだなら始める
  // await せずに呼ぶこと。await するとユーザー操作が切れ、Chrome が許可を求めてくれなくなる
  // （startUrgentNotifier は最初の await まで同期的に進み、購読はその間に完了する）
  startUrgentNotifier()

  // ユーザー操作を消費しないよう、許可の要求より前に await を挟まないこと
  const isGranted = await requestNotificationPermission()
  if (isGranted) {
    await restorePendingNotices()
  }

  await logNotificationDiagnostics()
  return isGranted
}
// #endregion

// 通知が来ないときの切り分けのため、コンソールから状態を確認できるようにしておく
// DevTools のコンソールで __urgentNotificationDebug() と打つと現在の状態が表として出る
if (typeof window !== "undefined") {
  window.__urgentNotificationDebug = logNotificationDiagnostics
  // 検証中にたまった通知を消して試し直すためのもの
  // 確認済みにはしないので、次にページを開くと未確認のぶんは出し直される
  window.__urgentNotificationClear = closeAllNotices
}

// 開発中にこのファイルを編集すると、socket は繋ぎ直されないまま新しいモジュールが読み込まれる。
// 古いモジュールの購読を外しておかないと購読が二重になり、通知も二重に出てしまう
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribes.forEach((unsubscribe) => unsubscribe())
    unsubscribes = []
    if (onServiceWorkerMessage != null) {
      navigator.serviceWorker.removeEventListener("message", onServiceWorkerMessage)
      onServiceWorkerMessage = null
    }
  })
}
