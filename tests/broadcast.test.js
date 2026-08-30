import test from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

// 実運用DBに接続しない。実行ごとに独立した一時DBを作る。
process.env.CHAT_DB_PATH = join(mkdtempSync(join(tmpdir(), "chat-broadcast-")), "test.db")
const { initDb, broadcastMessage, fetchChatList, fetchStudentChat, markMessagesAsRead, insertMessage, createSession, resolveSession } = await import("../db/index.js")
initDb()
const { default: registerEvents } = await import("../socket_event/index.js")
const db = new DatabaseSync(process.env.CHAT_DB_PATH)
db.exec("PRAGMA foreign_keys = ON")

function reset() {
  db.exec("DELETE FROM auth_sessions; DELETE FROM broadcast_requests; DELETE FROM chats; DELETE FROM relations; DELETE FROM users")
  const user = db.prepare("INSERT INTO users VALUES (?, ?, ?, ?)")
  for (const [id, admin] of [["admin1", 1], ["admin2", 1], ["student1", 0], ["student2", 0], ["student3", 0], ["student4", 0]]) {
    user.run(id, id, "test-password", admin)
  }
  db.exec("INSERT INTO relations VALUES ('chat1', 'admin1', 'student1'), ('chat2', 'admin2', 'student2'), ('chat4', 'admin1', 'student4')")
}
const count = () => db.prepare("SELECT COUNT(*) AS count FROM chats").get().count
const requestId = "test-request-00000001"

test("担当学生にだけ保存し担当外と未割り当てには送信しない", () => {
  reset()
  const result = broadcastMessage("admin1", "  全員へのお知らせ  ", requestId)
  assert.equal(result.recipientCount, 2)
  assert.equal(count(), 2)
  assert.ok(result.messages.every(message => message.user_id === "admin1" && message.contents === "全員へのお知らせ"))
  assert.equal(fetchStudentChat("student2").chat_id, "chat2")
  assert.equal(fetchStudentChat("student3"), null)
  assert.equal(fetchChatList("admin2")[0].unread_count, 0)
  assert.deepEqual(result.messages.map(message => message.chat_id), ["chat1", "chat4"])
  assert.equal(new Set(result.messages.map(message => message.chat_id)).size, 2)
})

test("同じ依頼IDの再試行は保存も再配信も重複しない", () => {
  reset()
  broadcastMessage("admin1", "お知らせ", requestId)
  const replay = broadcastMessage("admin1", "お知らせ", requestId)
  assert.equal(replay.recipientCount, 2)
  assert.equal(replay.replayed, true)
  assert.deepEqual(replay.messages, [])
  assert.equal(count(), 2)
  assert.throws(() => broadcastMessage("admin1", "別の本文", requestId))
  assert.equal(count(), 2)
})

test("学生・空欄・文字数超過・不正な依頼IDを拒否する", () => {
  reset()
  for (const args of [
    ["student1", "本文", requestId], ["unknown", "本文", requestId],
    ["admin1", "  ", requestId], ["admin1", "あ".repeat(5001), requestId],
    ["admin1", "本文", "bad"], ["admin1", null, requestId]
  ]) assert.throws(() => broadcastMessage(...args))
  assert.equal(count(), 0)
})

test("保存途中の失敗は全メッセージと送信記録をロールバックする", () => {
  reset()
  db.exec("CREATE TRIGGER fail_broadcast BEFORE INSERT ON chats WHEN NEW.chat_id = 'chat4' BEGIN SELECT RAISE(ABORT, 'test failure'); END")
  try {
    assert.throws(() => broadcastMessage("admin1", "本文", requestId))
    assert.equal(count(), 0)
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM broadcast_requests").get().count, 0)
  } finally {
    db.exec("DROP TRIGGER fail_broadcast")
  }
  assert.equal(broadcastMessage("admin1", "本文", requestId).recipientCount, 2)
})

test("担当学生ゼロなら他の学生がいても0件を返す", () => {
  reset()
  db.exec("DELETE FROM relations WHERE admin_user_id = 'admin1'")
  assert.equal(broadcastMessage("admin1", "本文", requestId).recipientCount, 0)
})

test("socketで認証必須・学生拒否・送信者偽装防止・再接続後の再試行を確認", () => {
  reset()
  const emitted = []
  const io = { sockets: { emit: (...args) => emitted.push(args) } }
  function connection() {
    const handlers = new Map()
    registerEvents(io, { on: (event, fn) => handlers.set(event, fn), broadcast: { emit() {} } })
    return (event, payload) => {
      let response
      handlers.get(event)(payload, value => { response = value })
      return response
    }
  }
  const call = connection()
  const payload = { contents: "全員に送信", request_id: requestId, user_id: "admin2", is_admin: true }
  assert.equal(call("broadcastMessageEvent", payload).ok, false)
  const student = call("loginEvent", { user_id: "student1", password: "test-password" }).data
  assert.equal(call("broadcastMessageEvent", { ...payload, session_token: student.session_token }).ok, false)
  assert.equal(count(), 0)
  assert.equal(call("loginEvent", { user_id: "admin1", password: "wrong" }).data, null)
  const admin = call("loginEvent", { user_id: "admin1", password: "test-password" }).data
  const response = call("broadcastMessageEvent", { ...payload, session_token: admin.session_token })
  assert.equal(response.ok, true)
  assert.equal(response.data.recipientCount, 2)
  assert.ok(emitted.filter(([name]) => name === "publishEvent").every(([, message]) => message.user_id === "admin1"))
  const afterReconnect = connection()
  assert.equal(afterReconnect("broadcastMessageEvent", { ...payload, session_token: admin.session_token }).ok, true)
  assert.equal(count(), 2)
  assert.equal(emitted.filter(([name]) => name === "publishEvent").length, 2)
  db.prepare("UPDATE users SET is_admin = 0 WHERE user_id = ?").run("admin1")
  assert.equal(afterReconnect("broadcastMessageEvent", { ...payload, session_token: admin.session_token }).ok, false)
})

test.after(() => db.close())

test("一斉送信と一覧更新は既存メッセージの未読状態を変えない", () => {
  reset()
  const incoming = insertMessage({chat_id: "chat1", user_id: "student1", contents: "まだ読んでいません"})
  const previous = insertMessage({chat_id: "chat4", user_id: "student4", contents: "こちらも未読"})
  const result = broadcastMessage("admin1", "一斉送信", requestId)
  fetchChatList("admin1")
  const readState = id => db.prepare("SELECT is_read FROM chats WHERE message_id = ?").get(id).is_read
  assert.equal(readState(incoming.message_id), 0)
  assert.equal(readState(previous.message_id), 0)
  for (const message of result.messages) assert.equal(readState(message.message_id), 0)
  assert.deepEqual(markMessagesAsRead("chat1", "admin1", [incoming.message_id]), [incoming.message_id])
  assert.equal(readState(previous.message_id), 0)
  assert.equal(readState(result.messages[0].message_id), 0)
})

test("既読APIは指定IDだけ更新し、他チャット・自分の送信・IDなしを無視する", () => {
  reset()
  const first = insertMessage({chat_id: "chat1", user_id: "student1", contents: "表示済み"})
  const later = insertMessage({chat_id: "chat1", user_id: "student1", contents: "未表示"})
  const other = insertMessage({chat_id: "chat4", user_id: "student4", contents: "別チャット"})
  const mine = insertMessage({chat_id: "chat1", user_id: "admin1", contents: "自分の送信"})
  assert.deepEqual(markMessagesAsRead("chat1", "admin1"), [])
  assert.deepEqual(markMessagesAsRead("chat1", "admin2", [first.message_id]), [])
  assert.deepEqual(markMessagesAsRead("chat1", "admin1", [first.message_id, other.message_id, mine.message_id]), [first.message_id])
  assert.equal(db.prepare("SELECT is_read FROM chats WHERE message_id = ?").get(later.message_id).is_read, 0)
  assert.equal(db.prepare("SELECT is_read FROM chats WHERE message_id = ?").get(other.message_id).is_read, 0)
})


test("DB再接続後も認証を維持し、期限切れと偽造トークンを拒否する", async () => {
  reset()
  const token = createSession("admin1")
  assert.deepEqual(resolveSession(token), {userId: "admin1"})
  const reloaded = await import("../db/index.js?session-restart-test")
  assert.deepEqual(reloaded.resolveSession(token), {userId: "admin1"})
  assert.notEqual(db.prepare("SELECT token_hash FROM auth_sessions").get().token_hash, token)
  assert.equal(resolveSession("bad"), null)
  assert.equal(resolveSession("0".repeat(64)), null)
  db.exec("UPDATE auth_sessions SET expires_at = 0")
  assert.equal(resolveSession(token), null)
})

test("自動返信と一斉送信が共存し未閲覧メッセージの未読を維持する", () => {
  reset()
  const incoming = insertMessage({chat_id: "chat1", user_id: "student1", contents: "緊急です", is_urgent: true})
  const other = insertMessage({chat_id: "chat4", user_id: "student4", contents: "こちらも緊急です", is_urgent: true})
  const events = []
  const handlers = new Map()
  registerEvents({sockets: {emit: (...args) => events.push(args)}}, {
    on: (name, fn) => handlers.set(name, fn), broadcast: {emit() {}}
  })
  const call = (name, payload) => {
    let result
    handlers.get(name)(payload, response => { result = response })
    assert.equal(result.ok, true)
    return result.data
  }
  const admin = call("loginEvent", {user_id: "admin1", password: "test-password"})
  assert.equal(call("broadcastMessageEvent", {
    session_token: admin.session_token, contents: "全担当学生へ", request_id: requestId
  }).recipientCount, 2)
  assert.equal(call("acknowledgeUrgentEvent", {message_id: incoming.message_id}), true)
  assert.equal(call("acknowledgeUrgentEvent", {message_id: incoming.message_id}), false)
  const replies = events.filter(([name, message]) =>
    name === "publishEvent" && message.contents.startsWith("確認しました"))
  assert.equal(replies.length, 1)
  assert.equal(replies[0][1].chat_id, "chat1")
  for (const id of [incoming.message_id, other.message_id, replies[0][1].message_id]) {
    assert.equal(db.prepare("SELECT is_read FROM chats WHERE message_id = ?").get(id).is_read, 0)
  }
  const chats = fetchChatList("admin1")
  assert.ok(chats.every(chat => chat.unread_count === 1 && chat.urgent_unread_count === 1))
  assert.deepEqual(markMessagesAsRead("chat1", "admin1", [incoming.message_id]), [incoming.message_id])
  assert.equal(fetchChatList("admin1").find(chat => chat.chat_id === "chat4").urgent_unread_count, 1)
})
