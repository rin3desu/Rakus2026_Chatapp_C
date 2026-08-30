import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { parse, compileScript } from "@vue/compiler-sfc"
import { ref, watch, nextTick } from "vue"

const source = readFileSync(new URL("../src/components/AdminBroadcast.vue", import.meta.url), "utf8")
const { descriptor } = parse(source)
const compiled = compileScript(descriptor, { id: "broadcast-test" }).content
const body = compiled.replace(/^import .* from .*$/gm, "").replace("export default", "return")
function setup(send, token = "test-token", browserCrypto = globalThis.crypto) {
  const component = new Function("ref", "watch", "nextTick", "onMounted", "onUnmounted", "sendBroadcastMessage", "crypto", body)(
    ref, watch, nextTick, () => {}, () => {}, send, browserCrypto
  )
  return component.setup({sessionToken: token}, {expose() {}})
}

test("空欄と未認証では送信しない", async () => {
  let calls = 0
  const ui = setup(async () => { calls++ })
  await ui.submit()
  ui.contents.value = "   "
  await nextTick()
  await ui.submit()
  const unauthenticated = setup(async () => { calls++ }, "")
  unauthenticated.contents.value = "本文"
  await nextTick()
  await unauthenticated.submit()
  assert.equal(calls, 0)
  assert.match(unauthenticated.errorMessage.value, /再ログイン/)
})

test("連打を抑止し、成功時に本文を消して件数を表示する", async () => {
  let finish, calls = 0
  const ui = setup(() => { calls++; return new Promise(resolve => { finish = resolve }) })
  ui.contents.value = "  お知らせ  "
  await nextTick()
  const sending = ui.submit()
  await ui.submit()
  assert.equal(calls, 1)
  assert.equal(ui.isSending.value, true)
  finish({recipientCount: 3})
  await sending
  assert.equal(ui.contents.value, "")
  assert.match(ui.resultMessage.value, /3人/)
  assert.equal(ui.isSending.value, false)
})

test("失敗時は本文を保持し同じIDで再試行する", async () => {
  const calls = []
  const ui = setup(async (...args) => { calls.push(args); throw new Error("タイムアウト") })
  ui.contents.value = "本文"
  await nextTick()
  await ui.submit()
  await ui.submit()
  assert.equal(ui.contents.value, "本文")
  assert.equal(calls[0][2], calls[1][2])
  assert.match(ui.errorMessage.value, /本文は保持/)
  ui.contents.value = "変更した本文"
  await nextTick()
  await ui.submit()
  assert.notEqual(calls[2][2], calls[1][2])
})

test("5000文字超過を拒否し、学生ゼロの結果を表示する", async () => {
  let calls = 0
  const ui = setup(async () => { calls++; return {recipientCount: 0} })
  ui.contents.value = "あ".repeat(5001)
  await nextTick()
  await ui.submit()
  assert.equal(calls, 0)
  ui.contents.value = "本文"
  await nextTick()
  await ui.submit()
  assert.match(ui.resultMessage.value, /登録されていません/)
})


test("HTTP接続でrandomUUIDがなくても送信し再試行IDを保持する", async () => {
  const calls = []
  const browserCrypto = { getRandomValues: array => globalThis.crypto.getRandomValues(array) }
  const ui = setup(async (...args) => { calls.push(args); throw new Error("通信切断") }, "token", browserCrypto)
  ui.contents.value = "HTTPからのお知らせ"
  await nextTick()
  await ui.submit()
  await ui.submit()
  assert.equal(calls.length, 2)
  assert.match(calls[0][2], /^[a-f0-9]{32}$/)
  assert.equal(calls[0][2], calls[1][2])
})

test("識別子生成に失敗してもエラーを表示し送信中状態を解除する", async () => {
  const ui = setup(() => assert.fail("送信してはいけない"), "token", {
    getRandomValues() { throw new Error("ID生成失敗") }
  })
  ui.contents.value = "本文"
  await nextTick()
  await ui.submit()
  assert.equal(ui.isSending.value, false)
  assert.match(ui.errorMessage.value, /ID生成失敗/)
  assert.equal(ui.contents.value, "本文")
})

test("学生未選択でも管理者だけに一斉送信メニューを表示する", async () => {
  const Vue = await import("vue")
  const { compile } = await import("@vue/compiler-dom")
  const { renderToString } = await import("@vue/server-renderer")
  const renderFile = filename => {
    const parsed = parse(readFileSync(new URL(filename, import.meta.url), "utf8"))
    return new Function("Vue", compile(parsed.descriptor.template.content, { mode: "function", prefixIdentifiers: true }).code)(Vue)
  }
  for (const isAdmin of [true, false]) {
    const app = Vue.createSSRApp({
      render: renderFile("../src/components/ChatList.vue"),
      setup: () => ({
        loginUser: {user_name: "テスト管理者", is_admin: isAdmin, session_token: "test"},
        filteredChatList: [], searchWord: "", isLoading: false, errorMessage: "",
        unreadChatCount: 0, isUrgentOnly: false, onToggleUrgentOnly() {}, onClearSearch() {}, onSelectChat() {}
      })
    })
    app.component("AppHeader", {
      props: ["displayName"], render: renderFile("../src/components/AppHeader.vue"),
      setup: () => ({toInitial: name => name.charAt(0), needsPermission: false, isBlocked: false, onEnableNotification() {}})
    })
    app.component("AdminBroadcast", {
      render: () => Vue.h("button", {"data-broadcast-test": "true"}, "一斉送信")
    })
    const html = await renderToString(app)
    assert.ok(html.includes("左の一覧からチャットを選んでください"))
    assert.equal(html.includes("data-broadcast-test"), isAdmin)
  }
})

test("通知を要求できる場合だけ許可ボタンを表示し、拒否時は再要求しない", async () => {
  const Vue = await import("vue")
  const file = new URL("../src/components/AppHeader.vue", import.meta.url)
  const script = compileScript(parse(readFileSync(file, "utf8")).descriptor, {id: "header"}).content
  const body = script.replace(/import[\s\S]*?from ["'][^"']+["']/g, "").replace("export default", "return")
  for (const [admin, permission, secure, supported, expected] of [
    [true, "default", true, true, true],
    [true, "denied", true, true, false],
    [true, "granted", true, true, false],
    [true, "default", false, true, false],
    [true, "default", true, false, false],
    [false, "default", true, true, false]
  ]) {
    let calls = 0
    const deps = {
      ...Vue, inject: () => Vue.ref({is_admin: admin}), onMounted() {},
      notificationPermission: Vue.ref(permission),
      Notification: supported ? {} : undefined, window: {isSecureContext: secure},
      enableUrgentNotification: () => { calls++ }, ensureUrgentNotifier() {}, toInitial() {}
    }
    const component = new Function("deps", "with (deps) {" + body + "}")(deps)
    const ui = component.setup({displayName: ""}, {expose() {}})
    assert.equal(ui.needsPermission.value, expected)
    ui.onEnableNotification()
    assert.equal(calls, expected ? 1 : 0)
  }
})
