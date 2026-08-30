<script setup>
import { computed, inject, onMounted, onUnmounted, reactive, ref } from "vue"
import { useRouter } from "vue-router"
import { fetchChatList, onPublish, onBroadcastComplete } from "../chatDataSource.js"
import { formatTimeStamp, toInitial } from "../chatFormat.js"
import AppHeader from "./AppHeader.vue"
import AdminBroadcast from "./AdminBroadcast.vue"

// #region global state
// ログイン中の採用担当
const loginUser = inject("loginUser")
// #endregion

// #region local variable
const router = useRouter()
// 投稿メッセージの購読解除に使う
let unsubscribePublish = null
let unsubscribeBroadcast = null
// #endregion

// #region reactive variable
// 検索欄の入力値
const searchWord = ref("")
// 緊急かつ未読のチャットだけに絞り込むトグル。初期は全件表示にしておく
const isUrgentOnly = ref(false)
// チャット一覧（Relation + 最新のChat をまとめたもの）
const chatList = reactive([])
// 読み込み中フラグ
const isLoading = ref(true)
// 読み込みに失敗したときのメッセージ
const errorMessage = ref("")
// #endregion

// #region computed
// 緊急未読の絞り込みと検索欄の入力で絞り込んだチャット一覧
// 絞り込み → 検索の順に掛けることで、両方の併用ができるようにしている
const filteredChatList = computed(() => {
  // 古い一覧データに urgent_unread_count が無くても落ちないよう ?? 0 で受ける
  const urgentFiltered = isUrgentOnly.value
    ? chatList.filter((chat) => (chat.urgent_unread_count ?? 0) > 0)
    : chatList

  const word = searchWord.value.trim().toLowerCase()
  if (word === "") {
    return urgentFiltered
  }
  return urgentFiltered.filter((chat) => {
    return (
      chat.student_user_name.toLowerCase().includes(word) ||
      chat.last_message.toLowerCase().includes(word)
    )
  })
})

// 未読が1件以上あるチャットの件数
const unreadChatCount = computed(() => {
  return chatList.filter((chat) => chat.unread_count > 0).length
})
// #endregion

// #region lifecycle
onMounted(async () => {
  unsubscribeBroadcast = onBroadcastComplete(loadChatList)
  await loadChatList()
  // 一覧を開いている間に届いたメッセージを反映する
  unsubscribePublish = onPublish(onReceivePublish)
})

onUnmounted(() => {
  unsubscribePublish?.()
  unsubscribeBroadcast?.()
})
// #endregion

// #region browser event handler
// チャットを選択したら chat_admin 画面へ遷移する
// 一覧へは戻らせないため、履歴を残さない replace で遷移する
const onSelectChat = (chatId) => {
  router.replace({ name: "chat_admin", params: { chat_id: chatId } })
}

// 検索欄をクリアする
const onClearSearch = () => {
  searchWord.value = ""
}

// 緊急未読のみの絞り込みを切り替える
const onToggleUrgentOnly = () => {
  isUrgentOnly.value = !isUrgentOnly.value
}
// #endregion

// #region socket event handler
// 新しいメッセージが届いたら、一覧の最新メッセージと未読件数を更新する
const onReceivePublish = (message) => {
  const chat = chatList.find((row) => row.chat_id === message.chat_id)
  if (chat == null) {
    return
  }

  chat.last_message = message.contents
  chat.time_stamp = message.time_stamp
  // 候補者から届いたものだけを未読として数える
  if (message.user_id === chat.student_user_id) {
    chat.unread_count += 1
    // 緊急マークは候補者からの緊急メッセージだけで立てる
    if (message.is_urgent) {
      chat.urgent_unread_count = (chat.urgent_unread_count ?? 0) + 1
    }
  }

  // 最新のチャットが上に来るよう並べ直す
  chatList.sort((a, b) => b.time_stamp.localeCompare(a.time_stamp))
}
// #endregion

// #region local methods
// チャット一覧をDBから読み込む
const loadChatList = async () => {
  isLoading.value = true
  try {
    const list = await fetchChatList(loginUser.value.user_id)
    chatList.splice(0, chatList.length, ...list)
    errorMessage.value = ""
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isLoading.value = false
  }
}
// #endregion
</script>

<template>
  <div class="app-shell">
    <AppHeader :display-name="loginUser?.user_name ?? ''">
      <template v-if="loginUser?.is_admin" #actions>
        <AdminBroadcast :session-token="loginUser?.session_token ?? ''" />
      </template>
    </AppHeader>

    <div class="app-body">
      <!-- 左サイドバー：チャット一覧 -->
      <aside class="side-panel">
        <div class="side-panel-header chat-list-side-header">
          <!-- 検索欄 -->
          <div class="chat-list-search-row">
            <input
              v-model="searchWord"
              type="text"
              class="side-search"
              placeholder="名前・メッセージで検索"
            />
            <button
              v-if="searchWord !== ''"
              type="button"
              class="side-search-clear"
              @click="onClearSearch"
            >
              クリア
            </button>
          </div>
          <div class="side-sort-row">
            <button
              type="button"
              class="side-urgent-filter"
              :class="{ 'is-active': isUrgentOnly }"
              @click="onToggleUrgentOnly"
            >
              緊急の未読のみ
            </button>
            <span class="side-sort">新着順<span class="side-sort-caret">▽</span></span>
          </div>
        </div>

        <!-- チャット一覧 -->
        <p v-if="isLoading" class="side-empty">読み込み中です...</p>
        <p v-else-if="errorMessage" class="side-empty">読み込めませんでした</p>
        <p v-else-if="filteredChatList.length === 0" class="side-empty">
          該当するチャットはありません
        </p>
        <ul v-else class="side-list">
          <li
            v-for="chat in filteredChatList"
            :key="chat.chat_id"
            class="side-item"
            :class="{
              'side-item-unread': chat.unread_count > 0,
              'side-item-urgent': (chat.urgent_unread_count ?? 0) > 0
            }"
            @click="onSelectChat(chat.chat_id)"
          >
            <span class="avatar avatar-md">{{ toInitial(chat.student_user_name) }}</span>
            <span class="side-item-body">
              <!-- 緊急マークは見逃されやすいので、時刻の下ではなく候補者名の横に並べる -->
              <span class="side-item-name-row">
                <span class="side-item-name">{{ chat.student_user_name }}</span>
                <span v-if="(chat.urgent_unread_count ?? 0) > 0" class="side-badge-urgent">緊急</span>
              </span>
              <span class="side-item-message">{{ chat.last_message }}</span>
            </span>
            <span class="side-item-meta">
              <span class="side-item-time">{{ formatTimeStamp(chat.time_stamp) }}</span>
              <span v-if="chat.unread_count > 0" class="side-badge">
                {{ chat.unread_count }}
              </span>
            </span>
          </li>
        </ul>
      </aside>

      <!-- 右側：チャットを選ぶまでは空 -->
      <section class="chat-panel">
        <div class="chat-panel-blank chat-list-blank">
          <p v-if="errorMessage" class="chat-list-blank-error">{{ errorMessage }}</p>
          <template v-else>
            <p>左の一覧からチャットを選んでください</p>
            <p class="chat-list-blank-note">未読のあるチャット：{{ unreadChatCount }}件</p>
          </template>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped src="../css/chat-list.css"></style>
