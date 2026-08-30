// 画面からDBを読み書きするための窓口
// ブラウザからDBへは直接アクセスできないため、socket 通信でサーバ側（socket_event）に依頼する
import socketManager from "./socketManager.js"

// #region local variable
const socket = socketManager.getInstance()

// サーバからの応答を待つ上限（ミリ秒）
const REQUEST_TIMEOUT = 10000
// #endregion

// #region local methods
// socket でサーバに問い合わせ、応答を Promise で返す
// サーバ側は { ok: true, data } / { ok: false, error } の形で応答する
const request = (eventName, payload = {}) => {
  return new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      reject(new Error(`${eventName} がタイムアウトしました`))
    }, REQUEST_TIMEOUT)

    socket.emit(eventName, payload, (response) => {
      clearTimeout(timeoutId)
      if (response?.ok) {
        resolve(response.data)
      } else {
        reject(new Error(response?.error ?? "サーバでエラーが発生しました"))
      }
    })
  })
}
// #endregion

// #region public methods
// ログインする。認証に失敗した場合は null を返す
export const login = async (userId, password) => {
  return request("loginEvent", { user_id: userId, password })
}

// 採用担当が担当するチャットの一覧を取得する
export const fetchChatList = async (adminUserId) => {
  return request("fetchChatListEvent", { admin_user_id: adminUserId })
}

// 候補者が所属するチャットを取得する。割り当てがなければ null を返す
export const fetchStudentChat = async (studentUserId) => {
  return request("fetchStudentChatEvent", { student_user_id: studentUserId })
}

// 指定したチャットのメッセージ一覧を取得する
export const fetchChatMessages = async (chatId) => {
  return request("fetchChatMessagesEvent", { chat_id: chatId })
}

// 指定した user_id の user_name を取得する
export const fetchUserName = async (userId) => {
  return request("fetchUserNameEvent", { user_id: userId })
}

// メッセージを送信して保存し、保存されたメッセージを返す
// 保存されたメッセージは publishEvent で全クライアントに配信されるため、
// 送信した画面側で改めて一覧に追加する必要はない
export const sendChatMessage = async (chatId, userId, contents, options = {}) => {
  return request("publishEvent", {
    chat_id: chatId,
    user_id: userId,
    contents,
    is_urgent: options.is_urgent ?? false,
    category: options.category ?? "",
    detail: options.detail ?? ""
  })
}

// 相手から届いた未読メッセージを既読にし、既読にしたメッセージIDを返す
export const markMessagesAsRead = async (chatId, readerUserId, messageIds) => {
  return request("readEvent", { chat_id: chatId, reader_user_id: readerUserId, message_ids: messageIds })
}

// 投稿メッセージの受信を購読する。戻り値を呼ぶと購読を解除する
export const onPublish = (handler) => {
  socket.on("publishEvent", handler)
  return () => socket.off("publishEvent", handler)
}

// 相手がメッセージを既読にしたことの受信を購読する。戻り値を呼ぶと購読を解除する
// ハンドラには { chat_id, reader_user_id, message_ids, count } が渡る
export const onRead = (handler) => {
  socket.on("readEvent", handler)
  return () => socket.off("readEvent", handler)
}

// まだ誰も確認していない緊急連絡の一覧を取得する
export const fetchPendingUrgentNotices = async () => {
  return request("fetchPendingUrgentEvent")
}

// 緊急連絡を確認済みとしてサーバに伝える
// サーバはこれを受けて採用担当全員に urgentAcknowledgedEvent を配信する
export const acknowledgeUrgent = async (messageId) => {
  return request("acknowledgeUrgentEvent", { message_id: messageId })
}

// 候補者からの緊急連絡の受信を購読する。戻り値を呼ぶと購読を解除する
export const onUrgentNotice = (handler) => {
  socket.on("urgentNoticeEvent", handler)
  return () => socket.off("urgentNoticeEvent", handler)
}

// 緊急連絡が確認されたことの受信を購読する。戻り値を呼ぶと購読を解除する
export const onUrgentAcknowledged = (handler) => {
  socket.on("urgentAcknowledgedEvent", handler)
  return () => socket.off("urgentAcknowledgedEvent", handler)
}

// socket が再接続したときの処理を購読する。戻り値を呼ぶと購読を解除する
// 切断中に届いた緊急連絡を取り直すために使う
export const onReconnect = (handler) => {
  socket.io.on("reconnect", handler)
  return () => socket.io.off("reconnect", handler)
}
// #endregion


// 一斉送信はサーバーが発行した認証トークンを使う。送信者IDは送らない。
export const sendBroadcastMessage = (sessionToken, contents, requestId) =>
  request("broadcastMessageEvent", {
    session_token: sessionToken, contents, request_id: requestId
  })

export const onBroadcastComplete = (handler) => {
  socket.on("broadcastCompleteEvent", handler)
  return () => socket.off("broadcastCompleteEvent", handler)
}
