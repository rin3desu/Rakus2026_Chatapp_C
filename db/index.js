import { randomBytes, createHash } from "node:crypto"
// ローカルDB（SQLite）へのアクセスをまとめたモジュール
// Node.js 22 標準の node:sqlite を使うため、追加のインストールは不要
// このモジュールは Vite の開発サーバ（Node側）でだけ読み込まれる。ブラウザからは直接触れない
import { DatabaseSync } from "node:sqlite"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

// #region local variable
const dbDir = dirname(fileURLToPath(import.meta.url))
// DBの実体。Gitでは管理しない（削除して起動し直せばシードから作り直される）
const dbFilePath = process.env.CHAT_DB_PATH || join(dbDir, "app.db")
const schemaFilePath = join(dbDir, "schema.sql")
// 初期データ。テーブルが空のときだけ投入する
const seedFilePath = join(dbDir, "db.json")

let db = null
// #endregion

// #region local methods
// DBへ接続し、初回だけテーブル作成とシード投入を行う
const getDb = () => {
  if (db != null) {
    return db
  }

  db = new DatabaseSync(dbFilePath)
  // 外部キー制約を有効にする（SQLiteは既定で無効）
  db.exec("PRAGMA foreign_keys = ON")
  db.exec(readFileSync(schemaFilePath, "utf8"))
  migrateAckColumn(db)
  seedIfEmpty(db)

  return db
}

// ポップアップ通知の導入前に作られた app.db には chats.ack_at が無いため、後から追加する
// 導入前の緊急連絡がまとめて通知されてしまわないよう、既存行は確認済みとして埋める
const migrateAckColumn = (database) => {
  const columns = database.prepare("PRAGMA table_info(chats)").all()
  if (columns.some((column) => column.name === "ack_at")) {
    return
  }

  database.exec("ALTER TABLE chats ADD COLUMN ack_at TEXT NOT NULL DEFAULT ''")
  database.exec("UPDATE chats SET ack_at = time_stamp WHERE is_urgent = 1")
  console.log("db - migrated: chats.ack_at")
}

// users が空のときだけ db.json の内容を投入する
// 一度起動したあとに db.json を編集しても反映されない（app.db を削除して起動し直すこと）
const seedIfEmpty = (database) => {
  const { count } = database.prepare("SELECT COUNT(*) AS count FROM users").get()
  if (count > 0) {
    return
  }

  const seed = JSON.parse(readFileSync(seedFilePath, "utf8"))

  const insertUser = database.prepare(
    "INSERT INTO users (user_id, user_name, password, is_admin) VALUES (?, ?, ?, ?)"
  )
  const insertRelation = database.prepare(
    "INSERT INTO relations (chat_id, admin_user_id, student_user_id) VALUES (?, ?, ?)"
  )
  const insertChat = database.prepare(
    `INSERT INTO chats
       (message_id, chat_id, user_id, contents, time_stamp, is_read, is_urgent, category, detail, ack_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )

  database.exec("BEGIN")
  try {
    seed.users.forEach((user) => {
      insertUser.run(user.user_id, user.user_name, user.password, toInteger(user.is_admin))
    })
    seed.relations.forEach((relation) => {
      insertRelation.run(relation.chat_id, relation.admin_user_id, relation.student_user_id)
    })
    seed.chats.forEach((chat) => {
      insertChat.run(
        chat.message_id,
        chat.chat_id,
        chat.user_id,
        chat.contents,
        chat.time_stamp,
        toInteger(chat.is_read),
        toInteger(chat.is_urgent),
        chat.category ?? "",
        chat.detail ?? "",
        // 初期データの緊急連絡は起動直後に通知したいものではないため、確認済みとして入れる
        chat.is_urgent ? chat.time_stamp : ""
      )
    })
    database.exec("COMMIT")
  } catch (error) {
    database.exec("ROLLBACK")
    throw error
  }

  console.log(`db - seeded from ${seedFilePath}`)
}

// 緊急連絡のポップアップ通知に必要な項目を引く SQL
// 候補者が送った緊急メッセージだけを対象にする（採用担当が送ったものは通知しない）
// 通知には担当の採用担当名も出すため、relations 経由で両者の user_name を取る
const URGENT_NOTICE_SQL = `
  SELECT c.message_id,
         c.chat_id,
         c.contents,
         c.time_stamp,
         c.category,
         c.detail,
         student_user.user_name AS student_user_name,
         admin_user.user_name   AS admin_user_name
    FROM chats c
    JOIN relations r        ON r.chat_id = c.chat_id
    JOIN users student_user ON student_user.user_id = r.student_user_id
    JOIN users admin_user   ON admin_user.user_id   = r.admin_user_id
   WHERE c.is_urgent = 1
     AND c.user_id = r.student_user_id`

// 緊急連絡の1行を通知で扱う形に整える
const toUrgentNotice = (row) => ({
  message_id: row.message_id,
  chat_id: row.chat_id,
  contents: row.contents,
  time_stamp: row.time_stamp,
  category: row.category,
  detail: row.detail,
  student_user_name: row.student_user_name,
  admin_user_name: row.admin_user_name
})

// boolean を SQLite 用の 0 / 1 に変換する
const toInteger = (value) => (value ? 1 : 0)

// SQLite の 0 / 1 を boolean に戻す
const toBoolean = (value) => value === 1

// chats の1行を画面で扱う形に整える
// DatabaseSync が返すのはプロトタイプなしのオブジェクトのため、ここで通常のオブジェクトに詰め替える
const toMessage = (row) => ({
  message_id: row.message_id,
  chat_id: row.chat_id,
  user_id: row.user_id,
  user_name: row.user_name,
  contents: row.contents,
  time_stamp: row.time_stamp,
  is_read: toBoolean(row.is_read),
  is_urgent: toBoolean(row.is_urgent),
  category: row.category,
  detail: row.detail
})
// #endregion

// #region public methods
// DBへ接続し、必要なら初期データを投入する
// サーバ起動時に一度だけ呼ぶ。設定の誤りを最初の画面操作まで持ち越さないための処理
export const initDb = () => {
  getDb()
}

// ID とパスワードが一致するユーザーを返す。一致しなければ null を返す
// パスワードは画面に返さない
export const authenticate = (userId, password) => {
  const row = getDb()
    .prepare("SELECT user_id, user_name, is_admin FROM users WHERE user_id = ? AND password = ?")
    .get(userId, password)

  if (row == null) {
    return null
  }
  return {
    user_id: row.user_id,
    user_name: row.user_name,
    is_admin: toBoolean(row.is_admin)
  }
}

// 指定した user_id の user_name を返す。該当がなければ user_id をそのまま返す
export const fetchUserName = (userId) => {
  const row = getDb().prepare("SELECT user_name FROM users WHERE user_id = ?").get(userId)
  return row?.user_name ?? userId
}

// 採用担当が担当するチャットの一覧を返す
// 一覧には最新メッセージと未読件数（＝候補者から届いた未読の数）、
// および緊急の未読件数（＝候補者から届いた未読のうち is_urgent = 1 の数）を添える
export const fetchChatList = (adminUserId) => {
  const rows = getDb()
    .prepare(
      `SELECT
         r.chat_id,
         r.admin_user_id,
         r.student_user_id,
         admin_user.user_name   AS admin_user_name,
         student_user.user_name AS student_user_name,
         COALESCE((SELECT contents   FROM chats WHERE chat_id = r.chat_id
                    ORDER BY time_stamp DESC, rowid DESC LIMIT 1), '') AS last_message,
         COALESCE((SELECT time_stamp FROM chats WHERE chat_id = r.chat_id
                    ORDER BY time_stamp DESC, rowid DESC LIMIT 1), '') AS time_stamp,
         (SELECT COUNT(*) FROM chats
           WHERE chat_id = r.chat_id AND is_read = 0 AND user_id <> r.admin_user_id) AS unread_count,
         (SELECT COUNT(*) FROM chats
           WHERE chat_id = r.chat_id AND is_read = 0 AND is_urgent = 1
             AND user_id <> r.admin_user_id) AS urgent_unread_count
       FROM relations r
       JOIN users admin_user   ON admin_user.user_id   = r.admin_user_id
       JOIN users student_user ON student_user.user_id = r.student_user_id
       WHERE r.admin_user_id = ?
       ORDER BY time_stamp DESC`
    )
    .all(adminUserId)

  return rows.map((row) => ({
    chat_id: row.chat_id,
    admin_user_id: row.admin_user_id,
    student_user_id: row.student_user_id,
    admin_user_name: row.admin_user_name,
    student_user_name: row.student_user_name,
    last_message: row.last_message,
    time_stamp: row.time_stamp,
    unread_count: row.unread_count,
    urgent_unread_count: row.urgent_unread_count
  }))
}

// 候補者が所属するチャットを返す。割り当てがなければ null を返す
export const fetchStudentChat = (studentUserId) => {
  const row = getDb()
    .prepare(
      `SELECT r.chat_id, r.admin_user_id, admin_user.user_name AS admin_user_name
         FROM relations r
         JOIN users admin_user ON admin_user.user_id = r.admin_user_id
        WHERE r.student_user_id = ?
        LIMIT 1`
    )
    .get(studentUserId)

  if (row == null) {
    return null
  }
  return {
    chat_id: row.chat_id,
    admin_user_id: row.admin_user_id,
    admin_user_name: row.admin_user_name
  }
}

// 指定したチャットのメッセージを古い順に返す
export const fetchChatMessages = (chatId) => {
  const rows = getDb()
    .prepare(
      `SELECT c.*, u.user_name
         FROM chats c
         JOIN users u ON u.user_id = c.user_id
        WHERE c.chat_id = ?
        ORDER BY c.time_stamp ASC, c.rowid ASC`
    )
    .all(chatId)

  return rows.map(toMessage)
}

// メッセージを保存し、保存された1件を返す
// message_id と time_stamp はクライアントの値を信用せず、サーバ側で採番する
export const insertMessage = ({ chat_id, user_id, contents, is_urgent, category, detail }) => {
  const messageId = `m-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const timeStamp = new Date().toISOString()

  getDb()
    .prepare(
      `INSERT INTO chats
         (message_id, chat_id, user_id, contents, time_stamp, is_read, is_urgent, category, detail)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`
    )
    .run(
      messageId,
      chat_id,
      user_id,
      contents,
      timeStamp,
      toInteger(is_urgent),
      category ?? "",
      detail ?? ""
    )

  return {
    message_id: messageId,
    chat_id,
    user_id,
    user_name: fetchUserName(user_id),
    contents,
    time_stamp: timeStamp,
    is_read: false,
    is_urgent: Boolean(is_urgent),
    category: category ?? "",
    detail: detail ?? ""
  }
}

// 指定したメッセージを通知用の形で返す。通知対象でなければ null を返す
// 採用担当が送った緊急メッセージはここで null になり、通知されない
export const fetchUrgentNotice = (messageId) => {
  const row = getDb()
    .prepare(`${URGENT_NOTICE_SQL} AND c.message_id = ?`)
    .get(messageId)

  return row == null ? null : toUrgentNotice(row)
}

// まだ誰も「確認」を押していない緊急連絡を古い順に返す
// 通知が出ている間にリロードやログインをしても通知が復活するように使う
export const fetchPendingUrgentNotices = () => {
  const rows = getDb()
    .prepare(`${URGENT_NOTICE_SQL} AND c.ack_at = '' ORDER BY c.time_stamp ASC`)
    .all()

  return rows.map(toUrgentNotice)
}

// 緊急連絡を確認済みにする
// 戻り値は自動返信の送信に必要な情報も含む
// 対象が緊急連絡でない・存在しない場合は chat_id: null, admin_user_id: null, isFirst: false を返す
// 既に他の採用担当が確認していた場合は isFirst: false を返す（chat_id / admin_user_id は入る）
export const acknowledgeUrgent = (messageId) => {
  const database = getDb()

  const result = database
    .prepare("UPDATE chats SET ack_at = ? WHERE message_id = ? AND is_urgent = 1 AND ack_at = ''")
    .run(new Date().toISOString(), messageId)
  const isFirst = Number(result.changes) > 0

  const row = database
    .prepare(
      `SELECT c.chat_id, r.admin_user_id
         FROM chats c
         JOIN relations r ON r.chat_id = c.chat_id
        WHERE c.message_id = ? AND c.is_urgent = 1`
    )
    .get(messageId)

  if (row == null) {
    return { isFirst: false, chat_id: null, admin_user_id: null }
  }

  return { isFirst, chat_id: row.chat_id, admin_user_id: row.admin_user_id }
}

// 実際に表示されたIDだけを既読にする。ID未指定の旧クライアントは更新しない。
// 緊急連絡（is_urgent = 1）も通常のメッセージと同様に既読対象になる
// （自動返信の送信タイミングでは readEvent が発生しないため、ここでは既読は変わらない）
export const markMessagesAsRead = (chatId, readerUserId, messageIds) => {
  if (!Array.isArray(messageIds) || !messageIds.length) return []
  const database = getDb()
  const relation = database.prepare(
    "SELECT admin_user_id, student_user_id FROM relations WHERE chat_id = ?"
  ).get(chatId)
  if (!relation || ![relation.admin_user_id, relation.student_user_id].includes(readerUserId)) return []
  const senderId = readerUserId === relation.admin_user_id ? relation.student_user_id : relation.admin_user_id
  const update = database.prepare(
    "UPDATE chats SET is_read = 1 WHERE message_id = ? AND chat_id = ? AND user_id = ? AND is_read = 0"
  )
  const readIds = []
  database.exec("BEGIN")
  try {
    for (const id of new Set(messageIds.filter(id => typeof id === "string"))) {
      if (update.run(id, chatId, senderId).changes > 0) readIds.push(id)
    }
    database.exec("COMMIT")
    return readIds
  } catch (error) {
    database.exec("ROLLBACK")
    throw error
  }
}
// #endregion


// 一斉送信は全件を同一トランザクションで保存する。
// request_id を保存し、応答が途切れた後の再試行でも二重送信しない。
export const broadcastMessage = (adminUserId, contents, requestId) => {
  const reject = (message) => {
    const error = new Error(message)
    error.code = "BROADCAST_VALIDATION"
    throw error
  }
  const database = getDb()
  const admin = database.prepare("SELECT is_admin FROM users WHERE user_id = ?").get(adminUserId)
  if (admin?.is_admin !== 1) reject("一斉送信は管理者のみ利用できます")
  if (typeof contents !== "string" || !contents.trim() || contents.trim().length > 5000) {
    reject("本文を1〜5000文字で入力してください")
  }
  if (typeof requestId !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(requestId)) {
    reject("送信識別子が不正です")
  }
  const text = contents.trim()
  database.exec("BEGIN IMMEDIATE")
  try {
    const previous = database.prepare(
      "SELECT contents, recipient_count FROM broadcast_requests WHERE admin_user_id = ? AND request_id = ?"
    ).get(adminUserId, requestId)
    if (previous) {
      if (previous.contents !== text) reject("再送信時の本文が一致しません")
      database.exec("COMMIT")
      return { recipientCount: previous.recipient_count, messages: [], replayed: true }
    }
    // 担当外・未割り当ては対象外。送信先はサーバーで担当関係から決定する。
    const students = database.prepare(
      `SELECT r.student_user_id, MIN(r.chat_id) AS chat_id
         FROM relations r JOIN users u ON u.user_id = r.student_user_id
        WHERE r.admin_user_id = ? AND u.is_admin = 0
        GROUP BY r.student_user_id ORDER BY r.student_user_id`
    ).all(adminUserId)
    const messages = students.map(student => insertMessage({
      chat_id: student.chat_id, user_id: adminUserId, contents: text, is_urgent: false
    }))
    database.prepare(
      "INSERT INTO broadcast_requests (admin_user_id, request_id, contents, recipient_count) VALUES (?, ?, ?, ?)"
    ).run(adminUserId, requestId, text, students.length)
    database.exec("COMMIT")
    return { recipientCount: students.length, messages, replayed: false }
  } catch (error) {
    database.exec("ROLLBACK")
    throw error
  }
}


// トークンのハッシュを保存し、再起動後も認証を維持する。
export const createSession = (userId) => {
  const database = getDb()
  const now = Date.now()
  database.prepare("DELETE FROM auth_sessions WHERE expires_at <= ?").run(now)
  const token = randomBytes(32).toString("hex")
  database.prepare(
    "INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)"
  ).run(createHash("sha256").update(token).digest("hex"), userId, now + 12 * 60 * 60 * 1000)
  return token
}
export const resolveSession = (token) => {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null
  const row = getDb().prepare(
    "SELECT user_id FROM auth_sessions WHERE token_hash = ? AND expires_at > ?"
  ).get(createHash("sha256").update(token).digest("hex"), Date.now())
  return row ? { userId: row.user_id } : null
}
