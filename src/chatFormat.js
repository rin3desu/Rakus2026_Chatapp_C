// チャット画面（chat_list / chat_admin）で共通して使う表示整形の関数

// タイムスタンプを一覧表示用の文字列に整形する
// 今日なら「HH:mm」、それ以外は「M/D」を返す
export const formatTimeStamp = (timeStamp) => {
  const date = new Date(timeStamp)
  if (Number.isNaN(date.getTime())) {
    return ""
  }

  if (isToday(date)) {
    return formatTime(date)
  }
  return `${date.getMonth() + 1}/${date.getDate()}`
}

// タイムスタンプを「HH:mm」に整形する
export const formatTime = (timeStamp) => {
  const date = timeStamp instanceof Date ? timeStamp : new Date(timeStamp)
  if (Number.isNaN(date.getTime())) {
    return ""
  }

  const hours = String(date.getHours()).padStart(2, "0")
  const minutes = String(date.getMinutes()).padStart(2, "0")
  return `${hours}:${minutes}`
}

// タイムスタンプを日付の区切り線用の文字列に整形する
export const formatDateLabel = (timeStamp) => {
  const date = new Date(timeStamp)
  if (Number.isNaN(date.getTime())) {
    return ""
  }

  if (isToday(date)) {
    return "今日"
  }
  return `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`
}

// ユーザーIDの先頭1文字をアイコン代わりに使う
export const toInitial = (userId) => {
  return (userId ?? "").charAt(0).toUpperCase()
}

// 指定した日付が今日かどうかを判定する
const isToday = (date) => {
  const now = new Date()
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
}
