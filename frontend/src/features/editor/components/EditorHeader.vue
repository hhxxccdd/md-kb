<template>
  <header class="editor-header" :class="{ 'editor-header--compact': layout !== 'split' }">
    <div class="editor-header-left">
      <button
        class="editor-header-back"
        type="button"
        aria-label="返回文档列表"
        @click="emit('back')"
      >
        <el-icon size="24"> <Back /> </el-icon>
      </button>

      <p class="editor-header-title" :title="title">{{ title }}</p>

      <span class="editor-header-status" role="status">{{ status }}</span>
    </div>

    <div v-if="layout === 'split'" class="editor-header-right">
      <el-button
        text
        :loading="qualityChecking"
        :disabled="!canCheckQuality"
        @click="emit('quality-check')"
      >
        <el-icon><CircleCheck /></el-icon>
        <span>质量检查</span>
      </el-button>

      <el-button text class="export-button" @click="emit('export')">
        <el-icon><Download /></el-icon>
        <span>导出</span>
      </el-button>

      <div class="header-divider" aria-hidden="true"></div>

      <div class="editor-header-collaboration">
        <div class="online-users">
          <el-avatar
            v-for="user in onlineUsers"
            :key="user.id"
            :size="30"
            :src="user.avatar || undefined"
            :title="user.username"
          >
            {{ user.username.slice(0, 1) }}
          </el-avatar>
        </div>

        <el-button v-if="canInvite" type="primary" @click="emit('invite')">
          邀请协作
        </el-button>
      </div>
    </div>

    <div v-else class="editor-header-mobile">
      <div class="editor-mode" role="group" aria-label="文档视图">
        <button type="button" :aria-pressed="layout === 'edit'" @click="emit('mode', 'edit')">
          编辑
        </button>
        <button type="button" :aria-pressed="layout === 'preview'" @click="emit('mode', 'preview')">
          预览
        </button>
      </div>

      <span v-if="onlineUsers.length" class="online-count">{{ onlineUsers.length }} 人在线</span>

      <el-dropdown trigger="click" placement="bottom-end" @command="handleAction">
        <button type="button" class="editor-more">
          更多 <el-icon aria-hidden="true"><ArrowDown /></el-icon>
        </button>
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item command="quality-check" :disabled="!canCheckQuality || qualityChecking">
              {{ qualityChecking ? '正在检查…' : '质量检查' }}
            </el-dropdown-item>
            <el-dropdown-item command="export">导出 Markdown</el-dropdown-item>
            <el-dropdown-item v-if="canInvite" command="invite">邀请协作</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </header>
</template>

<script setup lang="ts">
import { ArrowDown, Back, Download, CircleCheck } from "@element-plus/icons-vue";
import type { OnlineUser } from "../../collaboration/types/collaboration";
import type { EditorLayout, EditorMode } from "../types/editor";

defineProps<{
  title: string;
  status: string;
  layout: EditorLayout;
  onlineUsers: OnlineUser[];
  canInvite: boolean;
  qualityChecking:boolean;
  canCheckQuality: boolean;
}>();

const emit = defineEmits<{
  back: [];
  export: [];
  invite: [];
  "quality-check": [];
  mode: [mode: EditorMode];
}>();

const actions = {
  "quality-check": () => emit("quality-check"),
  export: () => emit("export"),
  invite: () => emit("invite"),
};

function handleAction(action: keyof typeof actions) {
  actions[action]();
}
</script>

<style scoped>
.editor-header {
  width: 100%;
  min-height: 50px;
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 4px 20px 4px 12px;
}

.editor-header-left,
.editor-header-right {
  display: flex;
  align-items: center;
}

.editor-header-left {
  flex: 1;
  min-width: 0;
  gap: 12px;
}

.editor-header-right {
  flex: none;
  justify-content: flex-end;
  gap: 10px;
}

.editor-header-back {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 40px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #2563eb;
  cursor: pointer;
}

.editor-header-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 18px;
  font-weight: 600;
  color: #182334;
}

.editor-header-status {
  flex: none;
  max-width: 45%;
  font-size: 13px;
  color: #64748b;
  overflow-wrap: anywhere;
  text-align: end;
}

.export-button {
  height: 34px;
  padding: 0 10px;
  color: #475569;
}

.header-divider {
  width: 1px;
  height: 22px;
  margin: 0 4px;
  background: #e5e7eb;
}

.editor-header-collaboration {
  display: flex;
  align-items: center;
  gap: 10px;
}

.online-users {
  display: flex;
  align-items: center;
  max-width: 132px;
  overflow-x: auto;
}

.online-users :deep(.el-avatar) {
  flex: none;
  border: 2px solid #ffffff !important;
}

.online-users :deep(.el-avatar + .el-avatar) {
  margin-left: -8px;
}

.editor-header--compact {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 4px;
  padding: 4px 12px 8px;
  background: #fff;
  border-bottom: 1px solid #e5e7eb;
}

.editor-header--compact .editor-header-left {
  gap: 8px;
}

.editor-header--compact .editor-header-back {
  width: 40px;
  height: 44px;
}

.editor-header--compact .editor-header-title {
  flex: 1;
  font-size: 16px;
}

.editor-header--compact .editor-header-status {
  max-width: 42%;
  font-size: 12px;
}

.editor-header-mobile {
  display: flex;
  align-items: center;
  gap: 8px;
}

.editor-mode {
  display: inline-flex;
  flex: none;
  padding: 3px;
  gap: 2px;
  border-radius: 8px;
  background: #edf2f8;
}

.editor-mode button,
.editor-more {
  border: 0;
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  color: #475569;
  cursor: pointer;
}

.editor-mode button {
  min-width: 54px;
  height: 44px;
  background: transparent;
  border-radius: 6px;
}

.editor-mode button[aria-pressed="true"] {
  background: #fff;
  color: #1d4ed8;
  box-shadow: 0 1px 3px rgb(15 23 42 / 12%);
}

.online-count {
  margin-inline-start: auto;
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}

.editor-header-mobile :deep(.el-dropdown) {
  flex: none;
  margin-inline-start: auto;
}

.online-count + :deep(.el-dropdown) {
  margin-inline-start: 0;
}

.editor-more {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 44px;
  padding: 0 10px;
  background: transparent;
  border-radius: 6px;
}
</style>
