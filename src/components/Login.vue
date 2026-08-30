<script setup>
import { inject, ref } from "vue"
import { useRouter } from "vue-router"
import { login } from "../chatDataSource.js"

// #region global state
const loginUser = inject("loginUser")
// #endregion

// #region local variable
const router = useRouter()
// #endregion

// #region reactive variable
const inputId = ref("")
const inputPassword = ref("")
const errorMessage = ref("")
// 送信中フラグ（二重送信を防ぐ）
const isSubmitting = ref(false)
// #endregion

// #region browser event handler
// ID・パスワードのどちらの入力欄でも Enter でログインできるようにする
// 日本語入力では変換を確定するときにも Enter が飛んでくるため、変換中は実行しない
const onEnterKey = (event) => {
  if (event.isComposing) {
    return
  }
  onLogin()
}

const onLogin = async () => {
  if (isSubmitting.value) {
    return
  }

  isSubmitting.value = true
  try {
    // 認証はサーバ側（DB）で行う
    const user = await login(inputId.value, inputPassword.value)

    if (user == null) {
      errorMessage.value = "IDまたはパスワードが正しくありません"
      return
    }

    errorMessage.value = ""
    loginUser.value = user

    // 採用担当はチャット一覧へ、候補者は自分のチャット画面へ遷移する
    router.push({ name: user.is_admin ? "chat_list" : "chat_student" })
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isSubmitting.value = false
  }
}
// #endregion
</script>

<template>
  <div class="login-page">
    <p class="login-logo">楽楽WORKS</p>
    <div class="login-card">
      <h1 class="login-title">ログイン</h1>
      <div class="login-field">
        <p class="login-label">ID</p>
        <input
          type="text"
          v-model="inputId"
          class="login-input"
          @keydown.enter="onEnterKey"
        />
      </div>
      <div class="login-field">
        <p class="login-label">パスワード</p>
        <input
          type="password"
          v-model="inputPassword"
          class="login-input"
          @keydown.enter="onEnterKey"
        />
      </div>
      <button type="button" @click="onLogin" :disabled="isSubmitting" class="login-button">
        {{ isSubmitting ? "ログイン中..." : "ログイン" }}
      </button>
      <p v-if="errorMessage" class="login-error">{{ errorMessage }}</p>
    </div>
  </div>
</template>

<style scoped src="../css/login.css"></style>
