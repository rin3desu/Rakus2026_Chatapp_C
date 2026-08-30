<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from "vue"
import { sendBroadcastMessage } from "../chatDataSource.js"

const props = defineProps({ sessionToken: { type: String, default: "" } })
const menu = ref(null)
const dialog = ref(null)
const contents = ref("")
const isSending = ref(false)
const errorMessage = ref("")
const resultMessage = ref("")
let requestId = null

// 失敗後の再試行は同じ識別子で送り、サーバー側で重複を防ぐ。
watch(contents, () => {
  requestId = null
  errorMessage.value = ""
  resultMessage.value = ""
})

const openDialog = () => {
  menu.value.open = false
  dialog.value.showModal()
}
const closeDialog = () => {
  if (isSending.value) return
  dialog.value.close()
  menu.value?.querySelector("summary")?.focus()
}
const closeMenuOutside = (event) => {
  if (menu.value && !menu.value.contains(event.target)) menu.value.open = false
}
onMounted(() => document.addEventListener("click", closeMenuOutside))
onUnmounted(() => document.removeEventListener("click", closeMenuOutside))

const submit = async () => {
  if (isSending.value || !contents.value.trim() || contents.value.trim().length > 5000) return
  if (!props.sessionToken) {
    errorMessage.value = "一斉送信を利用するには再ログインしてください。"
    return
  }
  isSending.value = true
  errorMessage.value = ""
  resultMessage.value = ""
  try {
    // IPアドレスへのHTTP接続でも利用できるgetRandomValuesを使う。
    requestId ??= Array.from(crypto.getRandomValues(new Uint8Array(16)),
      value => value.toString(16).padStart(2, "0")).join("")
    const result = await sendBroadcastMessage(props.sessionToken, contents.value.trim(), requestId)
    // 本文は成功後にだけ消す。失敗時は識別子も含めて保持する。
    contents.value = ""
    requestId = null
    // 本文変更のwatchが結果表示を消さないよう、次の更新まで待つ。
    await nextTick()
    resultMessage.value = result.recipientCount === 0
      ? "送信対象の担当学生が登録されていません。"
      : result.recipientCount + "人の学生に送信しました。"
  } catch (error) {
    errorMessage.value = error.message + " 本文は保持しています。同じ本文で再試行しても重複送信されません。"
  } finally {
    isSending.value = false
  }
}
</script>

<template>
  <details ref="menu" class="admin-broadcast-menu" @keydown.esc.prevent="menu.open = false">
    <summary aria-label="管理者メニュー" class="admin-broadcast-trigger">
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true">
        <circle cx="12" cy="5" r="2" />
        <circle cx="12" cy="12" r="2" />
        <circle cx="12" cy="19" r="2" />
      </svg>
    </summary>
    <div class="admin-broadcast-popover">
      <button type="button" @click="openDialog">一斉送信</button>
    </div>
  </details>
  <dialog
    ref="dialog"
    class="admin-broadcast-dialog"
    aria-labelledby="broadcast-title"
    aria-describedby="broadcast-description"
    @cancel.prevent="closeDialog"
  >
    <form @submit.prevent="submit" :aria-busy="isSending">
      <h2 id="broadcast-title">担当学生全員へ一斉送信</h2>
      <p id="broadcast-description">
        ログイン中の管理者が担当する学生全員のチャットに送信します。現在の選択や検索条件には関係なく送信されます。
      </p>
      <label for="broadcast-contents">送信する内容</label>
      <textarea
        id="broadcast-contents"
        v-model="contents"
        rows="7"
        maxlength="5000"
        placeholder="用件を入力してください"
        :disabled="isSending"
        autofocus
        required
      ></textarea>
      <p class="admin-broadcast-count">{{ contents.length }} / 5000文字</p>
      <p v-if="errorMessage" class="admin-broadcast-error" role="alert">{{ errorMessage }}</p>
      <router-link v-if="!sessionToken || errorMessage.includes('再ログイン')" to="/" @click="closeDialog">再ログインする</router-link>
      <p v-if="resultMessage" class="admin-broadcast-result" role="status">{{ resultMessage }}</p>
      <div class="admin-broadcast-actions">
        <button type="button" :disabled="isSending" @click="closeDialog">
          {{ resultMessage ? "閉じる" : "キャンセル" }}
        </button>
        <button
          type="submit"
          class="admin-broadcast-send"
          :disabled="isSending || !contents.trim() || contents.trim().length > 5000 || !sessionToken"
        >{{ isSending ? "送信中…" : "担当学生全員に送信" }}</button>
      </div>
    </form>
  </dialog>
</template>

<style scoped src="../css/admin-broadcast.css"></style>
