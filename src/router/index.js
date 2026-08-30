import { createRouter, createWebHistory } from "vue-router"
import Chat from "../components/Chat.vue"
import Login from "../components/Login.vue"

import ChatList from "../components/ChatList.vue"
import ChatAdmin from "../components/ChatAdmin.vue"
import ChatStudent from "../components/ChatStudent.vue"

// ログイン中のユーザーを取り出す（App.vue が sessionStorage に保存している）
// ルーターからは inject が使えないため、ここでは保存先を直接読む
const getLoginUser = () => {
  try {
    const stored = sessionStorage.getItem("loginUser")
    return stored == null ? null : JSON.parse(stored)
  } catch {
    return null
  }
}

// 未ログイン、または権限が合わない場合はログイン画面へ戻す
const requireLogin = (requiredIsAdmin) => (to, from, next) => {
  const user = getLoginUser()
  if (user == null || user.is_admin !== requiredIsAdmin) {
    next({ name: "login" })
    return
  }
  next()
}

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: "/",
      name: "login",
      component: Login
    },{
      path: "/chat/",
      name: "chat",
      component: Chat,
      beforeEnter: (to, from, next) => {
        if(from.name === "login"){
          next()
        } else {
          next({ name:"login" })
        }
      },
    },{

      path: "/chat_list",
      name: "chat_list",
      component: ChatList,
      beforeEnter: requireLogin(true)
    },{
      path: "/chat_admin/:chat_id",
      name: "chat_admin",
      component: ChatAdmin,
      beforeEnter: requireLogin(true)
    },{
      path: "/chat_student",
      name: "chat_student",
      component: ChatStudent,
      beforeEnter: requireLogin(false)
    }
  ],
})

export default router
