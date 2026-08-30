import test from "node:test"
import assert from "node:assert/strict"
import { canReadChat, visibleUnreadMessageIds, applyReadMessageIds } from "../src/chatReadState.js"
const makeDocument = (options = {}) => ({
  visibilityState: options.hidden ? "hidden" : "visible",
  hasFocus: () => !options.blurred,
  querySelector: () => options.dialog ? {} : null
})
const area = {
  getBoundingClientRect: () => ({top: 0, bottom: 100, width: 300, height: 100}),
  querySelectorAll: () => [
    {dataset: {messageId: "visible"}, getBoundingClientRect: () => ({top: 10, bottom: 50})},
    {dataset: {messageId: "offscreen"}, getBoundingClientRect: () => ({top: 110, bottom: 150})}
  ]
}
const messages = () => [
  {message_id: "visible", user_id: "student", is_read: false},
  {message_id: "offscreen", user_id: "student", is_read: false}
]

test("背景タブ・非アクティブウィンドウ・一斉送信ダイアログ中は既読にしない", () => {
  for (const options of [{hidden: true}, {blurred: true}, {dialog: true}]) {
    assert.equal(canReadChat(makeDocument(options)), false)
    assert.deepEqual(visibleUnreadMessageIds(area, messages(), "admin", makeDocument(options)), [])
  }
})
test("画面に見えている相手のメッセージだけを既読候補にする", () => {
  assert.deepEqual(visibleUnreadMessageIds(area, messages(), "admin", makeDocument()), ["visible"])
  assert.deepEqual(visibleUnreadMessageIds(area, messages(), "student", makeDocument()), [])
})
test("既読通知より後に届いたメッセージやIDのない通知で未読を消さない", () => {
  const list = messages()
  assert.equal(applyReadMessageIds(list, ["visible"]), 1)
  assert.equal(list[1].is_read, false)
  assert.equal(applyReadMessageIds(list, undefined), 0)
  assert.equal(applyReadMessageIds(list, ["visible"]), 0)
})

test("古い読み込みの完了で別チャットを既読にしない", async () => {
  const { readFileSync } = await import("node:fs")
  const { parse, compileScript } = await import("@vue/compiler-sfc")
  const vue = await import("vue")
  const file = new URL("../src/components/ChatAdmin.vue", import.meta.url)
  const compiled = compileScript(parse(readFileSync(file, "utf8")).descriptor, {id: "race"}).content
  const body = compiled.replace(/import[\s\S]*?from ["'][^"']+["']/g, "").replace("export default", "return")
  const route = vue.reactive({params: {chat_id: "chat1"}})
  const pending = new Map()
  const reads = []
  const noop = () => {}
  const deps = {
    ...vue, useRoute: () => route, useRouter: () => ({replace: noop}),
    inject: () => vue.ref({user_id: "admin1"}), onMounted: noop, onUnmounted: noop,
    fetchChatList: async () => [], fetchChatMessages: id => new Promise(resolve => pending.set(id, resolve)),
    markMessagesAsRead: async (id, reader, ids) => { reads.push(id); return ids },
    onBroadcastComplete: noop, onPublishEvent: noop, onReadEvent: noop, sendChatMessage: noop,
    formatDateLabel: noop, formatTime: noop, formatTimeStamp: noop, toInitial: noop,
    AppHeader: {}, AdminBroadcast: {}, applyReadMessageIds,
    visibleUnreadMessageIds: (area, list) => list.filter(m => !m.is_read).map(m => m.message_id)
  }
  const component = new Function("deps", "with (deps) {" + body + "}")(deps)
  const ui = component.setup({}, {expose: noop})
  ui.chatList.push(
    {chat_id: "chat1", unread_count: 1, urgent_unread_count: 1},
    {chat_id: "chat4", unread_count: 1, urgent_unread_count: 1}
  )
  const old = ui.loadMessages("chat1")
  route.params.chat_id = "chat4"
  await vue.nextTick()
  pending.get("chat4")([{message_id: "new", user_id: "student4", is_read: false, is_urgent: true}])
  await vue.nextTick()
  await vue.nextTick()
  pending.get("chat1")([{message_id: "old", user_id: "student1", is_read: false}])
  await old
  await vue.nextTick()
  assert.deepEqual(ui.messageList.map(m => m.message_id), ["new"])
  assert.ok(!reads.includes("chat1"))
  assert.equal(ui.chatList[0].urgent_unread_count, 1)
  assert.equal(ui.chatList[1].urgent_unread_count, 0)
  assert.equal(ui.chatList[1].unread_count, 0)
})
