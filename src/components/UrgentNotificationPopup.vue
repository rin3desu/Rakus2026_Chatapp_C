<script setup>
import { urgentPopups, confirmUrgentNotice } from "../urgentNotification.js"
</script>

<template>
  <aside v-if="urgentPopups.length" class="urgent-popup" aria-label="緊急連絡の通知" @click.stop>
    <div role="alert" aria-atomic="true">
      <h2>緊急連絡 <span v-if="urgentPopups.length > 1">（未確認 {{ urgentPopups.length }}件）</span></h2>
      <p class="urgent-popup-name">{{ urgentPopups[0].student_user_name }}</p>
      <p>{{ urgentPopups[0].summary }}</p>
    </div>
    <p v-if="urgentPopups[0].error" role="alert">{{ urgentPopups[0].error }}</p>
    <button type="button" :disabled="urgentPopups[0].confirming"
      @click="confirmUrgentNotice(urgentPopups[0].message_id)">
      {{ urgentPopups[0].confirming ? "確認中…" : "確認" }}
    </button>
    <small>確認すると自動返信が送信されます。</small>
  </aside>
</template>

<style scoped>
.urgent-popup {
  position: fixed;
  right: 20px;
  bottom: 20px;
  z-index: 1000;
  box-sizing: border-box;
  width: min(380px, calc(100vw - 32px));
  max-height: calc(100dvh - 40px);
  overflow-y: auto;
  padding: 20px;
  border: 2px solid #00a6ce;
  border-radius: 14px;
  background: white;
  color: #333;
  box-shadow: 0 6px 28px #0003;
  overflow-wrap: anywhere;
}
h2 { margin: 0 0 12px; font-size: 20px; }
h2 span { font-size: 14px; }
p { margin: 8px 0; white-space: pre-wrap; }
.urgent-popup-name { font-weight: bold; }
button {
  display: block;
  margin: 16px 0 8px auto;
  padding: 10px 28px;
  border: 0;
  border-radius: 8px;
  background: #007d9b;
  color: white;
  font: inherit;
  cursor: pointer;
}
button:hover { background: #00657e; }
button:disabled { opacity: .6; cursor: wait; }
small { display: block; font-size: 12px; }
</style>
