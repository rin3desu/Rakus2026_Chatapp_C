<script setup>
import { inject, ref, reactive, computed, onMounted, onUnmounted, nextTick } from "vue"
import {
  fetchChatMessages,
  onBroadcastComplete,
  fetchStudentChat,
  markMessagesAsRead,
  onPublish as onPublishEvent,
  onRead as onReadEvent,
  sendChatMessage
} from "../chatDataSource.js"
// 時刻整形・日付ラベル・アバター頭文字は ChatAdmin.vue と同じ共通ヘルパを使う
import { formatDateLabel, formatTime, toInitial } from "../chatFormat.js"
import AppHeader from "./AppHeader.vue"
import { visibleUnreadMessageIds, applyReadMessageIds } from "../chatReadState.js"

// #region global state
// ログイン中の候補者
const loginUser = inject("loginUser")
// #endregion

// #region local variable
// 投稿メッセージの購読解除に使う
let unsubscribePublish = null
let unsubscribeBroadcast = null
// 既読通知の購読解除に使う
let unsubscribeRead = null
let disposed = false

const URGENT_CATEGORIES = ["面接", "インターン", "その他イベント"]
const URGENT_DETAILS = ["欠席連絡", "日程変更", "Zoomに入れない", "その他"]
// #endregion

// #region reactive variable
// Relation から取得した自分のチャット（{ chat_id, admin_user_id, admin_user_name }）
const chat = ref(null)
// menu -> category -> detail -> message
const step = ref("menu")
const isUrgent = ref(false)
const selectedCategory = ref("")
const selectedDetail = ref("")
const messageContent = ref("")
const chatList = reactive([])
// 送信中フラグ（二重送信を防ぐ）
const isSending = ref(false)
// 通信に失敗したときのメッセージ
const errorMessage = ref("")
// メッセージ表示領域（送信時に最下部までスクロールする）
const messageArea = ref(null)
// #endregion

// #region computed
// ログインしているか（未ログインの場合はチャット不可）
const isLoggedIn = computed(() => loginUser.value != null)

// ログイン中のユーザーID
const loginUserId = computed(() => loginUser.value?.user_id ?? "")

// 自分のチャットID
const chatId = computed(() => chat.value?.chat_id ?? "")

// 担当してくれている採用担当の名前
const partnerName = computed(() => chat.value?.admin_user_name ?? "採用担当者")

// メッセージ表示用の整形済みリスト
// ChatAdmin.vue の displayMessageList と同じく、日付が変わる位置に type: "date" の区切り行を挟む
const displayMessageList = computed(() => {
  const rows = []
  let previousDateLabel = ""

  chatList.forEach((message) => {
    const dateLabel = formatDateLabel(message.time_stamp)
    if (dateLabel !== previousDateLabel) {
      rows.push({ type: "date", key: `date-${message.message_id}`, dateLabel })
      previousDateLabel = dateLabel
    }

    // 1対1のチャットなので、送信者は自分（候補者）か相手（採用担当）のどちらか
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
const onViewportRead = () => markAsRead()
onMounted(async () => {
  window.addEventListener("focus", onViewportRead)
  document.addEventListener("visibilitychange", onViewportRead)
  unsubscribePublish = onPublishEvent(onReceivePublish)
  unsubscribeRead = onReadEvent(onReceiveRead)
  unsubscribeBroadcast = onBroadcastComplete(async () => { if (!chatId.value) await loadChat() })
  await loadChat()
})
onUnmounted(() => {
  disposed = true
  window.removeEventListener("focus", onViewportRead)
  document.removeEventListener("visibilitychange", onViewportRead)
  unsubscribePublish?.()
  unsubscribeBroadcast?.()
  unsubscribeRead?.()
})

// #endregion

// #region browser event handler
// 「緊急」ボタン：カテゴリ選択へ進む
const onStartUrgent = () => {
  isUrgent.value = true
  step.value = "category"
}

// 「メッセージ」ボタン：入力画面へ進む
const onStartMessage = () => {
  isUrgent.value = false
  step.value = "message"
}

// 緊急連絡のカテゴリを選択する
const onSelectCategory = (category) => {
  selectedCategory.value = category
  step.value = "detail"
}

// 緊急連絡の内容を選択する
const onSelectDetail = (detail) => {
  selectedDetail.value = detail
  step.value = "message"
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

// 一つ前の画面に戻る
const onBack = () => {
  if (step.value === "message") {
    step.value = isUrgent.value ? "detail" : "menu"
  } else if (step.value === "detail") {
    step.value = "category"
  } else if (step.value === "category") {
    step.value = "menu"
  }
}

// 最初の画面に戻し、入力内容をリセットする
const resetToMenu = () => {
  step.value = "menu"
  isUrgent.value = false
  selectedCategory.value = ""
  selectedDetail.value = ""
  messageContent.value = ""
}

// 投稿メッセージをサーバに送信して保存する
// 保存されたメッセージは publishEvent で配信され、onReceivePublish が一覧に追加する
const onPublish = async () => {
  if (!isLoggedIn.value || chatId.value === "" || messageContent.value.trim() === "") {
    return
  }
  if (isSending.value) {
    return
  }

  isSending.value = true
  try {
    await sendChatMessage(chatId.value, loginUserId.value, messageContent.value.trim(), {
      is_urgent: isUrgent.value,
      category: isUrgent.value ? selectedCategory.value : "",
      detail: isUrgent.value ? selectedDetail.value : ""
    })
    errorMessage.value = ""
    resetToMenu()
  } catch (error) {
    errorMessage.value = error.message
  } finally {
    isSending.value = false
  }
}
// #endregion

// #region socket event handler
// サーバから配信されたメッセージのうち、自分のチャットのものを画面に表示する
const onReceivePublish = async (message) => {
  if (message.chat_id !== chatId.value) {
    return
  }
  // 同じメッセージを二重に表示しない
  if (chatList.some((row) => row.message_id === message.message_id)) {
    return
  }

  chatList.push(message)
  await scrollToBottom()

  // 表示中なので、採用担当から届いたものはその場で既読にする
  if (message.user_id !== loginUserId.value) {
    await markAsRead()
  }
}

// 相手（採用担当）がメッセージを読んだことを画面に反映する
// リロードしなくても「既読」が付くようにするための処理
const onReceiveRead = (data) => {
  if (data?.chat_id !== chatId.value) return
  applyReadMessageIds(chatList, data.message_ids)
}
// #endregion

// #region local methods
// 自分のチャットと、そのメッセージをDBから読み込む
const loadChat = async () => {
  if (!isLoggedIn.value) {
    return
  }

  try {
    chat.value = await fetchStudentChat(loginUserId.value)
    if (chat.value == null) {
      errorMessage.value = "担当の採用担当者が割り当てられていません"
      return
    }

    const messages = await fetchChatMessages(chat.value.chat_id)
    if (disposed) return
    chatList.splice(0, chatList.length, ...messages)
    errorMessage.value = ""
  } catch (error) {
    errorMessage.value = error.message
    return
  }

  await scrollToBottom()
  await markAsRead()
}

// 採用担当から届いた未読メッセージを既読にする
const markAsRead = async () => {
  if (disposed || !chatId.value) return
  const requestedChatId = chatId.value
  const ids = visibleUnreadMessageIds(messageArea.value, chatList, loginUserId.value)
  if (!ids.length) return
  try {
    const readIds = await markMessagesAsRead(requestedChatId, loginUserId.value, ids)
    if (disposed || requestedChatId !== chatId.value) return
    applyReadMessageIds(chatList, readIds)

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
    <AppHeader :display-name="loginUser?.user_name ?? ''" />

    <div class="app-body">
      <!-- 左サイドバー：担当の採用担当者 -->
      <aside class="side-panel">
        <div class="side-panel-header student-side-header">
          <span class="side-sort">新着順<span class="side-sort-caret">▽</span></span>
        </div>
        <ul class="side-list">
          <li v-if="chat != null" class="side-item side-item-static">
            <span class="avatar avatar-md">{{ toInitial(partnerName) }}</span>
            <span class="side-item-body">
              <span class="side-item-name">{{ partnerName }}</span>
              <span class="side-item-message">
                {{ chatList.length === 0 ? "" : chatList[chatList.length - 1].contents }}
              </span>
            </span>
          </li>
        </ul>
      </aside>

      <!-- 右側：チャット本体 -->
      <section class="chat-panel">
        <!-- 相手の名前 -->
        <header class="chat-panel-header">
          <span class="avatar avatar-lg">{{ toInitial(partnerName) }}</span>
          <div class="chat-panel-title">
            <p class="chat-panel-name">{{ partnerName }}</p>
          </div>
        </header>

        <!-- 未ログイン時はチャット不可 -->
        <div v-if="!isLoggedIn" class="student-guard">
          <p>ログインが必要です</p>
          <router-link to="/">ログイン画面へ</router-link>
        </div>

        <template v-else>
          <!-- チャット画面（アイコン・内容・タイムスタンプ・既読） -->
          <main ref="messageArea" class="message-area" @scroll="onViewportRead" @click="onViewportRead">
            <p v-if="displayMessageList.length === 0" class="message-empty">
              メッセージはまだありません
            </p>
            <template v-for="row in displayMessageList" :key="row.key">
              <!-- 日付が変わったところに日付ピルを挟む -->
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
                    <div
                      class="bubble"
                      :class="row.isMine ? 'bubble-mine' : 'bubble-other'"
                    >{{ row.message.contents }}</div>

                    <div class="message-meta">
                      <span v-if="row.isMine && row.message.is_read">既読</span>
                      <time :datetime="row.message.time_stamp">{{ formatTime(row.message.time_stamp) }}</time>
                    </div>
                  </div>
                </div>
              </div>
            </template>
          </main>

          <p v-if="errorMessage" class="chat-error">{{ errorMessage }}</p>

          <!-- 選択済みの回答は進行中のステップに応じてタグで表示する -->
          <div
            v-if="step !== 'menu'"
            class="student-step-guide"
            :data-step="step"
          >
            <div v-if="isUrgent" class="student-step-tags">
              <span class="student-urgent-pill">
                <svg class="icon-warning" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 2 23 21H1z" fill="#ffd21e" />
                  <path d="M11 9h2v6h-2zm0 7.5h2v2h-2z" fill="#3a2b00" />
                </svg>
                緊急
              </span>
              <span v-if="step !== 'category' && selectedCategory" class="student-answer-tag">
                {{ selectedCategory }}
              </span>
              <span v-if="step === 'message' && selectedDetail" class="student-answer-tag">
                {{ selectedDetail }}
              </span>
            </div>
            <p v-if="step === 'category'" class="student-step-text">
              関係するイベントを選択してください ( 1 / 3 )
            </p>
            <p v-else-if="step === 'detail'" class="student-step-text">
              内容を選択してください ( 2 / 3 )
            </p>
            <p v-else-if="isUrgent" class="student-step-text">
              具体的な内容を記入してください ( 3 / 3 )
            </p>
            <p v-else class="student-step-text">メッセージを入力してください</p>
            <button type="button" class="student-back" @click="onBack">戻る</button>
          </div>
          <!-- 選択バー -->
          <footer
            class="student-footer"
            :class="{ 'student-footer-input': step === 'message' }"
          >
            <!-- 初期状態：緊急連絡 / メッセージ -->
            <div v-if="step === 'menu'" class="student-menu">
              <button type="button" class="student-menu-button" @click="onStartUrgent">
                <svg class="student-menu-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M12 2.2 23.4 21.8H0.6z" fill="#ffd21e" />
                  <path d="M10.9 8.6h2.2v6.4h-2.2zm0 7.8h2.2v2.2h-2.2z" fill="#2b2b2b" />
                </svg>
                <span class="student-menu-label">
                  <span class="student-menu-title">緊急連絡</span>
                  <span class="student-menu-note">当日の連絡はこちら</span>
                </span>
              </button>
              <button type="button" class="student-menu-button" @click="onStartMessage">
                <svg class="student-menu-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M12 3C6.5 3 2 6.6 2 11c0 2.4 1.4 4.6 3.5 6.1L4.8 21.4l4.6-2.5c.8.1 1.7.2 2.6.2 5.5 0 10-3.6 10-8s-4.5-8-10-8z"
                    fill="#00a8de"
                  />
                  <circle cx="8" cy="11" r="1.3" fill="#fff" />
                  <circle cx="12" cy="11" r="1.3" fill="#fff" />
                  <circle cx="16" cy="11" r="1.3" fill="#fff" />
                </svg>
                <span class="student-menu-label">
                  <span class="student-menu-title">メッセージ</span>
                </span>
              </button>
            </div>

            <!-- 1/3：関係するイベント -->
            <div v-else-if="step === 'category'" class="student-choices student-choices-3">
              <button
                v-for="category in URGENT_CATEGORIES"
                :key="category"
                type="button"
                class="student-choice-button"
                @click="onSelectCategory(category)"
              >{{ category }}</button>
            </div>

            <!-- 2/3：内容 -->
            <div v-else-if="step === 'detail'" class="student-choices student-choices-4">
              <button
                v-for="detail in URGENT_DETAILS"
                :key="detail"
                type="button"
                class="student-choice-button"
                @click="onSelectDetail(detail)"
              >{{ detail }}</button>
            </div>

            <!-- 3/3：入力欄 -->
            <div v-else-if="step === 'message'" class="input-bar">
              <div class="input-pill">
                <textarea
                  v-model="messageContent"
                  class="input-pill-text"
                  rows="1"
                  placeholder="メッセージを入力してください"
                  @keydown.enter.exact="onEnterKey"
                ></textarea>
                <button
                  type="button"
                  class="send-button"
                  :disabled="isSending || messageContent.trim() === ''"
                  @click="onPublish"
                >
                  <svg class="send-icon" viewBox="0 0 24 24" aria-hidden="true">
                    <path d="M2.4 20.6 22 12 2.4 3.4l0 6.7L16 12 2.4 13.9z" />
                  </svg>
                </button>
              </div>
            </div>
          </footer>
        </template>
      </section>
    </div>
  </div>
</template>

<style scoped src="../css/chat-student.css"></style>
