<script setup>
import { computed, inject, nextTick, onMounted, onUnmounted, reactive, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import {
  fetchChatList,
  onBroadcastComplete,
  fetchChatMessages,
  markMessagesAsRead,
  onPublish as onPublishEvent,
  onRead as onReadEvent,
  sendChatMessage
} from "../chatDataSource.js"
import { formatDateLabel, formatTime, formatTimeStamp, toInitial } from "../chatFormat.js"
import AppHeader from "./AppHeader.vue"
import { visibleUnreadMessageIds, applyReadMessageIds } from "../chatReadState.js"
import AdminBroadcast from "./AdminBroadcast.vue"

// #region global state
// ログイン中の採用担当
const loginUser = inject("loginUser")
// #endregion

// #region local variable
const route = useRoute()
const router = useRouter()

// 投稿メッセージの購読解除に使う
let unsubscribePublish = null
let unsubscribeBroadcast = null
// 既読通知の購読解除に使う
let unsubscribeRead = null
let disposed = false
let loadVersion = 0
let loadedChatId = null
// #endregion

// #region reactive variable
// 左サイドバーのチャット一覧
const chatList = reactive([])
// 検索欄の入力値
const searchWord = ref("")
// 「緊急の未読のみ」に絞り込んでいるか
const isUrgentOnly = ref(false)
// 表示中チャットのメッセージ一覧
const messageList = reactive([])
// メッセージ入力欄の値
const chatContent = ref("")
// メッセージ読み込み中フラグ
const isLoadingMessages = ref(true)
// 送信中フラグ（二重送信を防ぐ）
const isSending = ref(false)
// 通信に失敗したときのメッセージ
const errorMessage = ref("")
// メッセージ表示領域（送信時に最下部までスクロールする）
const messageArea = ref(null)
// #endregion

// #region computed
// ログイン中のユーザーID
const loginUserId = computed(() => loginUser.value?.user_id ?? "")

// ログイン中のユーザー名（画面には user_id ではなくこちらを表示する）
const loginUserName = computed(() => loginUser.value?.user_name ?? "")

// URL から表示対象のチャットIDを取得する
const currentChatId = computed(() => route.params.chat_id)

// 表示中のチャット
const currentChat = computed(() => {
  return chatList.find((chat) => chat.chat_id === currentChatId.value) ?? null
})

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

// 送信ボタンを押せるかどうか
const canSend = computed(() => {
  return chatContent.value.trim() !== "" && currentChatId.value != null && !isSending.value
})

// 日付の区切り線を挟んだ表示用のメッセージ一覧
const displayMessageList = computed(() => {
  const rows = []
  let previousDateLabel = ""

  messageList.forEach((message) => {
    const dateLabel = formatDateLabel(message.time_stamp)
    if (dateLabel !== previousDateLabel) {
      rows.push({ type: "date", key: `date-${message.message_id}`, dateLabel })
      previousDateLabel = dateLabel
    }

    // 1対1のチャットなので、送信者は自分（採用担当）か相手（候補者）のどちらか
    const isMine = message.user_id === loginUserId.value
    rows.push({
      type: "message",
      key: message.message_id,
      message,
      isMine,
      userName: message.user_name ?? message.user_id
    })
  })

  return rows
})
// #endregion

// #region lifecycle
// タブへ戻ったときも、実際に表示されている行だけを既読にする。
const onViewportRead = () => markAsRead(currentChatId.value)
onMounted(async () => {
  window.addEventListener("focus", onViewportRead)
  document.addEventListener("visibilitychange", onViewportRead)
  unsubscribePublish = onPublishEvent(onReceivePublish)
  unsubscribeRead = onReadEvent(onReceiveRead)
  unsubscribeBroadcast = onBroadcastComplete(loadChatList)
  await loadChatList()
  if (!disposed) await loadMessages(currentChatId.value)
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener("focus", onViewportRead)
  document.removeEventListener("visibilitychange", onViewportRead)
  unsubscribePublish?.()
  unsubscribeBroadcast?.()
  unsubscribeRead?.()
})

// サイドバーで別のチャットを選ぶと chat_id だけが変わるため、その変化を監視する
watch(currentChatId, async (chatId) => {
  chatContent.value = ""
  await loadMessages(chatId)
})
// #endregion

// #region browser event handler
// メッセージをサーバに送信する
// 保存されたメッセージは publishEvent で配信され、onReceivePublish が一覧に追加する
const onPublish = async () => {
  if (!canSend.value) {
    return
  }

  const contents = chatContent.value.trim()
  isSending.value = true
  try {
    await sendChatMessage(currentChatId.value, loginUserId.value, contents)
    // 送信できたので入力欄を初期化する
    chatContent.value = ""
    errorMessage.value = ""
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isSending.value = false
  }
}

// Enter で送信し、Shift+Enter では改行する（Shift+Enter は .exact により素通しになる）
// 日本語入力では変換を確定するときにも Enter が飛んでくるため、変換中は送信しない
const onEnterKey = (event) => {
  if (event.isComposing) {
    return
  }
  // 改行が入力欄に残らないよう、送信するときだけ既定の動作を止める
  event.preventDefault()
  onPublish()
}

// サイドバーでチャットを選択したら、そのチャットに切り替える
// 一覧へは戻らせないため、履歴を残さない replace で遷移する
const onSelectChat = (chatId) => {
  if (chatId === currentChatId.value) {
    return
  }
  router.replace({ name: "chat_admin", params: { chat_id: chatId } })
}

// 検索欄をクリアする
const onClearSearch = () => {
  searchWord.value = ""
}

// 「緊急の未読のみ」の絞り込みを切り替える
const onToggleUrgentOnly = () => {
  isUrgentOnly.value = !isUrgentOnly.value
}
// #endregion

// #region socket event handler
// サーバから配信されたメッセージを画面に反映する
const onReceivePublish = async (message) => {
  // サイドバーの最新メッセージを更新する
  const chat = chatList.find((row) => row.chat_id === message.chat_id)
  if (chat != null) {
    chat.last_message = message.contents
    chat.time_stamp = message.time_stamp
    if (message.user_id === chat.student_user_id) {
      chat.unread_count += 1
      // 緊急マークは候補者からの緊急メッセージだけで立てる
      // 古い一覧データに urgent_unread_count が無くても落ちないよう ?? 0 で受ける
      if (message.is_urgent) {
        chat.urgent_unread_count = (chat.urgent_unread_count ?? 0) + 1
      }
    }
    chatList.sort((a, b) => b.time_stamp.localeCompare(a.time_stamp))
  }

  // 表示中のチャット以外は一覧に追加しない
  if (message.chat_id !== currentChatId.value) {
    return
  }
  // 同じメッセージを二重に表示しない
  if (messageList.some((row) => row.message_id === message.message_id)) {
    return
  }

  messageList.push(message)
  await scrollToBottom()

  // 表示中なので、相手から届いたものはその場で既読にする
  if (message.user_id !== loginUserId.value) {
    await markAsRead(message.chat_id)
  }
}

// 相手（候補者）がメッセージを読んだことを画面に反映する
// リロードしなくても「既読」が付くようにするための処理
const onReceiveRead = (data) => {
  if (data?.chat_id !== currentChatId.value) return
  applyReadMessageIds(messageList, data.message_ids)
}
// #endregion

// #region local methods
// サイドバーのチャット一覧をDBから読み込む
const loadChatList = async () => {
  try {
    const list = await fetchChatList(loginUserId.value)
    chatList.splice(0, chatList.length, ...list)
    errorMessage.value = ""
  } catch (error) {
    errorMessage.value = error.message
  }
}

// 指定したチャットのメッセージをDBから読み込む
const loadMessages = async (chatId) => {
  const version = ++loadVersion
  loadedChatId = null
  isLoadingMessages.value = true
  try {
    const messages = await fetchChatMessages(chatId)
    if (disposed || version !== loadVersion || chatId !== currentChatId.value) return
    messageList.splice(0, messageList.length, ...messages)
    loadedChatId = chatId
    errorMessage.value = ""
  } catch (error) {
    if (disposed || version !== loadVersion) return
    messageList.splice(0, messageList.length)
    errorMessage.value = error.message
    return
  } finally {
    if (version === loadVersion) isLoadingMessages.value = false
  }
  await scrollToBottom()
  await markAsRead(chatId)
}

// 相手から届いた未読メッセージを既読にする
const markAsRead = async (chatId) => {
  if (disposed || chatId !== currentChatId.value || loadedChatId !== chatId) return
  const ids = visibleUnreadMessageIds(messageArea.value, messageList, loginUserId.value)
  if (!ids.length) return
  try {
    const readIds = await markMessagesAsRead(chatId, loginUserId.value, ids)
    if (disposed || chatId !== currentChatId.value) return
    const confirmed = new Set(readIds)
    const urgentChanged = messageList.filter(message =>
      !message.is_read && message.is_urgent && confirmed.has(message.message_id)
    ).length
    const changed = applyReadMessageIds(messageList, readIds)
    const chat = chatList.find(row => row.chat_id === chatId)
    if (chat) {
      chat.unread_count = Math.max(0, chat.unread_count - changed)
      chat.urgent_unread_count = Math.max(0, (chat.urgent_unread_count ?? 0) - urgentChanged)
    }
  } catch (error) {
    errorMessage.value = error.message
  }
}

// メッセージ表示領域を最下部までスクロールする
const scrollToBottom = async () => {
  await nextTick()
  if (messageArea.value != null) {
    messageArea.value.scrollTop = messageArea.value.scrollHeight
  }
}
// #endregion
</script>

<template>
  <div class="app-shell">
    <AppHeader :display-name="loginUserName">
      <template v-if="loginUser?.is_admin" #actions>
        <AdminBroadcast :session-token="loginUser?.session_token ?? ''" />
      </template>
    </AppHeader>

    <div class="app-body">
      <!-- 左側サイドバー：チャット一覧 -->
      <aside class="side-panel">
        <div class="side-panel-header chat-admin-side-header">
          <!-- 検索欄 -->
          <div class="chat-admin-search-row">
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

        <p v-if="filteredChatList.length === 0" class="side-empty">
          該当するチャットはありません
        </p>
        <ul v-else class="side-list">
          <li
            v-for="chat in filteredChatList"
            :key="chat.chat_id"
            class="side-item"
            :class="{
              'side-item-active': chat.chat_id === currentChatId,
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

      <!-- 右側：チャット本体 -->
      <section class="chat-panel">
        <header class="chat-panel-header">
          <span class="avatar avatar-lg">
            {{ toInitial(currentChat?.student_user_name ?? "") }}
          </span>
          <div class="chat-panel-title">
            <p class="chat-panel-name">{{ currentChat?.student_user_name ?? "チャット" }}</p>
          </div>
        </header>

        <!-- メッセージ一覧 -->
        <div ref="messageArea" class="message-area" @scroll="onViewportRead" @click="onViewportRead">
          <p v-if="isLoadingMessages" class="message-empty">読み込み中です...</p>
          <p v-else-if="displayMessageList.length === 0" class="message-empty">
            メッセージはまだありません
          </p>
          <template v-else>
            <template v-for="row in displayMessageList" :key="row.key">
              <div v-if="row.type === 'date'" class="date-pill-row">
                <span class="date-pill">{{ row.dateLabel }}</span>
              </div>
              <div
                v-else
                class="message-row"
                :data-message-id="row.message.message_id"
                :class="{ 'message-row-mine': row.isMine }"
              >
                <span
                  v-if="!row.isMine"
                  class="avatar avatar-sm"
                  :title="row.userName"
                >{{ toInitial(row.userName) }}</span>
                <div class="message-block">
                  <span v-if="row.message.is_urgent" class="urgent-tag">
                    <svg class="icon-warning" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 2 23 21H1z" fill="#ffd21e" />
                      <path d="M11 9h2v6h-2zm0 7.5h2v2h-2z" fill="#3a2b00" />
                    </svg>
                    <span class="urgent-tag-text">
                      {{ row.message.category
                      }}<span v-if="row.message.detail" class="urgent-tag-sep"> ｜ </span
                      >{{ row.message.detail }}
                    </span>
                  </span>
                  <!-- 時刻・既読は吹き出しと同じ行に置き、緊急タグではなく吹き出しの横に並べる -->
                  <div class="message-line">
                    <div class="bubble" :class="row.isMine ? 'bubble-mine' : 'bubble-other'">
                      {{ row.message.contents }}
                    </div>
                    <div class="message-meta">
                      <span v-if="row.isMine && row.message.is_read">既読</span>
                      <span>{{ formatTime(row.message.time_stamp) }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </template>
          </template>
        </div>

        <p v-if="errorMessage" class="chat-error">{{ errorMessage }}</p>

        <!-- メッセージ入力欄・送信ボタン -->
        <div class="input-bar">
          <div class="input-pill">
            <textarea
              v-model="chatContent"
              class="input-pill-text chat-admin-input"
              rows="1"
              placeholder="メッセージを入力してください"
              @keydown.enter.exact="onEnterKey"
            ></textarea>
            <button
              type="button"
              class="send-button"
              :disabled="!canSend"
              @click="onPublish"
            >
              <svg class="send-icon" viewBox="0 0 24 24" aria-hidden="true">
                <path d="M2.4 20.6 22 12 2.4 3.4l0 6.7L16 12 2.4 13.9z" />
              </svg>
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped src="../css/chat-admin.css"></style>
