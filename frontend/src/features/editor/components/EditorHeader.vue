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
