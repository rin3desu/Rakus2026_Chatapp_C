// 背景タブ・別ウィンドウ・ダイアログ表示中は閲覧扱いにしない。
export const canReadChat = (doc = document) =>
  doc.visibilityState === "visible" && doc.hasFocus() && !doc.querySelector("dialog[open]")

// スクロール領域内に見えている相手の未読メッセージだけを抽出する。
export const visibleUnreadMessageIds = (area, messages, readerId, doc = document) => {
  if (!area || !canReadChat(doc)) return []
  const bounds = area.getBoundingClientRect()
  if (bounds.width <= 0 || bounds.height <= 0) return []
  const unread = new Set(messages.filter(m => m.user_id !== readerId && !m.is_read).map(m => m.message_id))
  return Array.from(area.querySelectorAll("[data-message-id]")).filter(element => {
    const rect = element.getBoundingClientRect()
    return unread.has(element.dataset.messageId) && rect.bottom > bounds.top && rect.top < bounds.bottom
  }).map(element => element.dataset.messageId)
}

// 通知後に届いた別のメッセージまで既読にしない。
export const applyReadMessageIds = (messages, ids) => {
  const read = new Set(Array.isArray(ids) ? ids : [])
  let changed = 0
  for (const message of messages) {
    if (read.has(message.message_id) && !message.is_read) {
      message.is_read = true
      changed++
    }
  }
  return changed
}
