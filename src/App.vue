<script setup>
import UrgentNotificationPopup from "./components/UrgentNotificationPopup.vue"
import { computed, onUnmounted, provide, ref, watch } from "vue"
import { startUrgentNotifier, stopUrgentNotifier } from "./urgentNotification.js"


// #region local variable
// リロードでログイン状態が消えないよう、タブ単位で保持する
const STORAGE_KEY = "loginUser"
// #endregion

// #region reactive state
// ログイン中のユーザー（{ user_id, user_name, is_admin }）。未ログインは null
const loginUser = ref(restoreLoginUser())
// 表示用のユーザー名
const userName = computed(() => loginUser.value?.user_name ?? "")
// #endregion

// #region global variable
provide("loginUser", loginUser)
provide("userName", userName)
// #endregion

// #region local methods
// 保存済みのログイン状態を復元する
function restoreLoginUser() {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY)
    return stored == null ? null : JSON.parse(stored)
  } catch {
    // プライベートブラウズなどで sessionStorage が使えない場合は未ログイン扱いにする
    return null
  }
}
// #endregion

// ログイン状態の変化を保存する
watch(loginUser, (user) => {
  try {
    if (user == null) {
      sessionStorage.removeItem(STORAGE_KEY)
    } else {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(user))
    }
  } catch {
    // 保存できなくてもアプリの動作は続ける
  }
})

// 採用担当でログインしている間だけ、緊急連絡のポップアップ通知を受け取る
// 画面をまたいで通知を出し続けるため、個々のチャット画面ではなくここで面倒を見る
watch(
  () => loginUser.value?.is_admin === true,
  (isAdmin) => {
    if (isAdmin) {
      startUrgentNotifier()
    } else {
      stopUrgentNotifier()
    }
  },
  { immediate: true }
)

onUnmounted(() => {
  stopUrgentNotifier()
})
</script>

<template>
  <router-view />
  <UrgentNotificationPopup v-if="loginUser?.is_admin === true" />
</template>
