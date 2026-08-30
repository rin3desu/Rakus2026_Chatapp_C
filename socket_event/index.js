// クライアント（ブラウザ）からの socket 通信を受け取り、ローカルDBを読み書きするサーバ側の処理
// DBはこのプロセス（Viteの開発サーバ）の中だけで扱い、ブラウザには結果だけを返す
import {
  acknowledgeUrgent,
  authenticate,
  broadcastMessage,
  createSession,
  resolveSession,
  fetchChatList,
  fetchChatMessages,
  fetchPendingUrgentNotices,
  fetchStudentChat,
  fetchUrgentNotice,
  fetchUserName,
  initDb,
  insertMessage,
  markMessagesAsRead
} from "../db/index.js"

// サーバ起動時にDBを用意する（初回は db/db.json から初期データを投入する）
initDb()

// 緊急連絡の「確認」が押されたときに自動返信する文言（重複しないよう1箇所にまとめる）
const URGENT_ACK_AUTO_REPLY_CONTENTS = "確認しました。対応いたしますのでしばらくお待ちください。"

// #region local methods
// クライアントへ応答を返す
// コールバックを渡さずに emit された場合は何もしない
const respond = (callback, payload) => {
  if (typeof callback === "function") {
    callback(payload)
  }
}

// DBアクセスの例外をクライアントへのエラー応答に変換する
const handle = (callback, run) => {
  try {
    respond(callback, { ok: true, data: run() })
  } catch (error) {
    console.error("socket.io - error", error)
    respond(callback, { ok: false, error: "サーバでエラーが発生しました" })
  }
}
// #endregion

export default (io, socket) => {
  // ログインする
  // 認証に失敗した場合も ok: true で返し、data: null で「IDまたはパスワードが違う」を表す
  socket.on("loginEvent", (data, callback) => {
    handle(callback, () => {
      const user = authenticate(data?.user_id ?? "", data?.password ?? "")
      if (!user) return null
      const sessionToken = createSession(user.user_id)
      return { ...user, session_token: sessionToken }
    })
  })

  // 新しい一斉送信APIだけは認証トークンとDB上の管理者権限を必須にする。
  socket.on("broadcastMessageEvent", (data, callback) => {
    const session = resolveSession(data?.session_token)
    if (!session) {
      respond(callback, { ok: false, error: "認証の有効期限が切れています。再ログインしてください" })
      return
    }
    try {
      const result = broadcastMessage(session.userId, data?.contents, data?.request_id)
      // 全件コミット後にだけ配信する。再試行では配信し直さない。
      for (const message of result.messages) io.sockets.emit("publishEvent", message)
      if (!result.replayed) io.sockets.emit("broadcastCompleteEvent")
      respond(callback, { ok: true, data: { recipientCount: result.recipientCount } })
    } catch (error) {
      console.error("broadcast - error", error)
      respond(callback, {
        ok: false,
        error: error.code === "BROADCAST_VALIDATION" ? error.message : "一斉送信に失敗しました"
      })
    }
  })

  // 採用担当が担当するチャットの一覧を取得する
  socket.on("fetchChatListEvent", (data, callback) => {
    handle(callback, () => fetchChatList(data?.admin_user_id ?? ""))
  })

  // 候補者が所属するチャットを取得する
  socket.on("fetchStudentChatEvent", (data, callback) => {
    handle(callback, () => fetchStudentChat(data?.student_user_id ?? ""))
  })

  // 指定したチャットのメッセージ一覧を取得する
  socket.on("fetchChatMessagesEvent", (data, callback) => {
    handle(callback, () => fetchChatMessages(data?.chat_id ?? ""))
  })

  // 指定した user_id の user_name を取得する
  socket.on("fetchUserNameEvent", (data, callback) => {
    handle(callback, () => fetchUserName(data?.user_id ?? ""))
  })

  // 投稿メッセージをDBに保存し、全クライアントへ配信する
  // message_id と time_stamp はサーバ側で採番するため、クライアントの値は使わない
  socket.on("publishEvent", (data, callback) => {
    handle(callback, () => {
      const message = insertMessage({
        chat_id: data?.chat_id,
        user_id: data?.user_id,
        contents: data?.contents,
        is_urgent: data?.is_urgent,
        category: data?.category,
        detail: data?.detail
      })
      // 保存できたものだけを配信する。受信側は chat_id で自分に関係するものを選ぶ
      io.sockets.emit("publishEvent", message)

      // 候補者からの緊急連絡は、担当かどうかに関わらず採用担当“全員”へ通知を出す
      // 通知の対象外（採用担当が送ったものなど）は fetchUrgentNotice が null を返す
      if (message.is_urgent) {
        const notice = fetchUrgentNotice(message.message_id)
        if (notice != null) {
          io.sockets.emit("urgentNoticeEvent", notice)
        }
      }

      return message
    })
  })

  // 通知が出ている（まだ誰も確認していない）緊急連絡の一覧を返す
  // 採用担当がログインしたときやリロードしたときに、消えた通知を出し直すために使う
  socket.on("fetchPendingUrgentEvent", (data, callback) => {
    handle(callback, () => fetchPendingUrgentNotices())
  })

  // 緊急連絡の通知で「確認」が押されたことを記録し、採用担当全員の通知を閉じる
  // 最初に確認したときだけ、その候補者とのチャットへ自動返信を送る
  socket.on("acknowledgeUrgentEvent", (data, callback) => {
    handle(callback, () => {
      const messageId = data?.message_id ?? ""
      const { isFirst, chat_id, admin_user_id } = acknowledgeUrgent(messageId)

      if (isFirst && chat_id != null && admin_user_id != null) {
        const message = insertMessage({
          chat_id,
          user_id: admin_user_id,
          contents: URGENT_ACK_AUTO_REPLY_CONTENTS,
          is_urgent: false,
          category: "",
          detail: ""
        })
        io.sockets.emit("publishEvent", message)
      }

      // 既に他の採用担当が確認済みでも、閉じ損ねている画面のために毎回配信する
      io.sockets.emit("urgentAcknowledgedEvent", { message_id: messageId })
      return isFirst
    })
  })

  // チャットを開いたときに、相手から届いた未読メッセージを既読にする
  socket.on("readEvent", (data, callback) => {
    handle(callback, () => {
      const chatId = data?.chat_id ?? ""
      const readerUserId = data?.reader_user_id ?? ""
      const messageIds = markMessagesAsRead(chatId, readerUserId, data?.message_ids)
      const count = messageIds.length
      if (count > 0) {
        // 送信側の画面の既読表示をその場で更新するため、他のクライアントにも知らせる
        // 受信側は message_ids に含まれるメッセージだけを既読にする
        socket.broadcast.emit("readEvent", {
          chat_id: chatId,
          reader_user_id: readerUserId,
          message_ids: messageIds,
          count
        })
      }
      return messageIds
    })
  })

  // 入室メッセージをクライアントに送信する
  socket.on("enterEvent", (data) => {
    socket.broadcast.emit("enterEvent", data)
  })

  // 退室メッセージをクライアントに送信する
  socket.on("exitEvent", (data) => {
    socket.broadcast.emit("exitEvent", data)
  })
}
