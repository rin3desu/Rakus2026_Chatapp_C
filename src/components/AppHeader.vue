<script setup>
// 全画面共通のヘッダ
// 緊急連絡の通知はブラウザの許可が必要で、ブラウザによっては自動の許可要求が無視されるため、
// 許可されていない採用担当にだけ、ここから許可を求めるボタンを出す
import { computed, inject, onMounted, ref } from "vue"
import { toInitial } from "../chatFormat.js"
import {
  enableUrgentNotification,
  ensureUrgentNotifier,
  notificationPermission
} from "../urgentNotification.js"

defineProps({
  // ヘッダ右のアバターに表示するログインユーザー名
  displayName: {
    type: String,
    default: ""
  }
})

// #region global state
// ログイン中のユーザー（App.vue が provide している）
const loginUser = inject("loginUser", ref(null))
// #endregion

// 採用担当かどうか
// 通知モジュール側の状態ではなくログイン状態から判断する
// （通知の購読が何らかの理由で始まっていなくても、ボタンから始め直せるようにするため）
const isAdmin = computed(() => loginUser.value?.is_admin === true)

// 許可要求ができる場合だけ表示する。拒否時の赤い警告は表示しない。
const needsPermission = computed(() => {
  return isAdmin.value && typeof Notification !== "undefined" && window.isSecureContext && notificationPermission.value === "default"
})

// 画面が表示された時点で購読が始まっていなければ始める
// App.vue の監視だけに頼らず、ヘッダを表示する画面からも確実に立ち上げる
onMounted(() => {
  if (isAdmin.value) {
    ensureUrgentNotifier()
  }
})

const onEnableNotification = () => {
  // ブラウザの権限を尊重し、ユーザー操作からのみ許可を要求する。
  if (needsPermission.value) return enableUrgentNotification()
}
</script>

<template>
  <header class="app-header">
    <p class="app-header-logo">楽楽WORKS</p>
    <div class="app-header-user">
      <button
        v-if="needsPermission"
        type="button"
        class="app-header-permission"
        @click="onEnableNotification"
      >
        緊急連絡の通知を許可
      </button>
      <p class="app-header-name">{{ displayName }}</p>
      <span class="app-header-avatar" :title="displayName">{{ toInitial(displayName) }}</span>
      <slot name="actions" />
    </div>
  </header>
</template>
