import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { ref } from "vue"

const source = readFileSync(new URL("../src/urgentNotification.js", import.meta.url), "utf8")
const body = source.replace(/import[\s\S]*?from "[^"\n]+"\s*/g, "")
  .replace(/export /g, "").replace(/if \(import.meta.hot\)[\s\S]*$/, "")
const notice = { message_id: "m1", student_user_name: "山田", category: "面接", detail: "欠席連絡" }
function setup({ permission, secure = false, pending = async () => [notice], acknowledge = async () => {}, nativeError = false, serviceWorker } = {}) {
  const handlers = {}, natives = []
  class NativeNotification {
    static permission = permission
    constructor(title, options) {
      if (nativeError) throw new Error("OS通知エラー")
      Object.assign(this, { title, options }); natives.push(this)
    }
    close() { this.closed = true }
  }
  const subscribe = name => callback => { handlers[name] = callback; return () => delete handlers[name] }
  const api = new Function("ref", "acknowledgeUrgent", "fetchPendingUrgentNotices", "onReconnect", "onUrgentAcknowledged", "onUrgentNotice", "Notification", "navigator", "window", "console",
    body + "; return {startUrgentNotifier, stopUrgentNotifier, urgentPopups, confirmUrgentNotice}")(
    ref, acknowledge, pending, subscribe("reconnect"), subscribe("ack"), subscribe("notice"),
    permission === undefined ? undefined : NativeNotification, serviceWorker ? { serviceWorker } : {}, { isSecureContext: secure }, { info() {}, warn() {}, error() {}, table() {} }
  )
  return { ...api, handlers, natives }
}

test("HTTP・通知非対応でもログイン時の未確認通知と新着を画面内に表示する", async () => {
  const app = setup()
  await app.startUrgentNotifier()
  assert.equal(app.urgentPopups.value[0].summary, "面接：欠席連絡")
  app.handlers.notice(notice)
  app.handlers.notice({ ...notice, message_id: "m2" })
  assert.equal(app.urgentPopups.value.length, 2)
  await app.handlers.reconnect()
  assert.equal(app.urgentPopups.value.length, 2)
  await app.stopUrgentNotifier()
  assert.equal(app.urgentPopups.value.length, 0)
  assert.deepEqual(app.handlers, {})
})

test("ブラウザで拒否されていても画面内に表示し、勝手に確認しない", async () => {
  let calls = 0
  const app = setup({ permission: "denied", secure: true, acknowledge: async () => calls++ })
  await app.startUrgentNotifier()
  assert.equal(app.urgentPopups.value.length, 1)
  assert.equal(app.natives.length, 0)
  assert.equal(calls, 0)
})

test("許可済みならOS通知も併用し、OS通知失敗でも画面内の通知を保持する", async () => {
  for (const nativeError of [false, true]) {
    const app = setup({ permission: "granted", secure: true, nativeError })
    await app.startUrgentNotifier()
    assert.equal(app.urgentPopups.value.length, 1)
    assert.equal(app.natives.length, nativeError ? 0 : 1)
  }
})

test("確認失敗時は残して再試行でき、成功後に閉じる", async () => {
  let calls = 0
  const app = setup({ acknowledge: async id => {
    assert.equal(id, "m1")
    if (++calls === 1) throw new Error("offline")
  } })
  await app.startUrgentNotifier()
  await app.confirmUrgentNotice("m1")
  assert.match(app.urgentPopups.value[0].error, /もう一度/)
  assert.equal(app.urgentPopups.value[0].confirming, false)
  await app.confirmUrgentNotice("m1")
  assert.equal(app.urgentPopups.value.length, 0)
  await app.handlers.reconnect()
  assert.equal(app.urgentPopups.value.length, 0)
})

test("確認の連打で自動返信を重複送信しない", async () => {
  let finish, calls = 0
  const app = setup({ acknowledge: () => { calls++; return new Promise(resolve => { finish = resolve }) } })
  await app.startUrgentNotifier()
  const confirming = app.confirmUrgentNotice("m1")
  await app.confirmUrgentNotice("m1")
  assert.equal(calls, 1)
  finish()
  await confirming
})

test("他の担当者が確認した通知を閉じ、古い取得結果から復活させない", async () => {
  let finish
  const app = setup({ pending: () => new Promise(resolve => { finish = resolve }) })
  const starting = app.startUrgentNotifier()
  await app.handlers.ack({ message_id: "m1" })
  finish([notice])
  await starting
  assert.equal(app.urgentPopups.value.length, 0)
})

test("ログアウト後に遅れて取得した通知を表示しない", async () => {
  let finish
  const app = setup({ pending: () => new Promise(resolve => { finish = resolve }) })
  const starting = app.startUrgentNotifier()
  await app.stopUrgentNotifier()
  finish([notice])
  await starting
  assert.equal(app.urgentPopups.value.length, 0)
})


test("Service Workerの有効化後にOS通知を出し、確認イベントで両方を閉じる", async () => {
  let registered, messageHandler, closed = false
  const shown = []
  const registration = {
    active: {},
    getNotifications: async () => shown.length && !closed ? [{ close() { closed = true } }] : [],
    showNotification: async (title, options) => shown.push({ title, options })
  }
  const app = setup({ permission: "granted", secure: true, serviceWorker: {
    register: async path => { registered = path },
    ready: Promise.resolve(registration),
    addEventListener: (name, handler) => { messageHandler = handler },
    removeEventListener() {}
  } })
  await app.startUrgentNotifier()
  assert.equal(registered, "/sw.js")
  assert.equal(shown[0].options.tag, "m1")
  assert.equal(app.urgentPopups.value.length, 1)
  assert.equal(typeof messageHandler, "function")
  await app.handlers.ack({ message_id: "m1" })
  assert.equal(app.urgentPopups.value.length, 0)
  assert.equal(closed, true)
  await app.stopUrgentNotifier()
})
