import { createApp } from "vue"
import App from "./App.vue"
import router from "./router"
import vuetify from "./plugins/vuetify"
// 全画面共通のCSS（Vuetify のリセットより後に読み込む）
import "./css/base.css"
import "./css/app-header.css"
import "./css/chat-common.css"

createApp(App).use(vuetify).use(router).mount("#app")
