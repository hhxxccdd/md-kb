<template>
  <nav class="library-nav" aria-label="文档导航">
    <div class="nav-links" role="group" aria-label="文档视图">
      <button
        v-for="item in fixedViews"
        :key="item.view"
        type="button"
        class="nav-item"
        :aria-current="view === item.view ? 'page' : undefined"
        @click="emit('select', item.view)"
      >
        <component :is="item.icon" :size="17" aria-hidden="true" />
        <span>{{ item.label }}</span>
      </button>
    </div>
    <div class="nav-divider"></div>
    <div class="folder-heading">
      <h2>我的文件夹</h2>
      <button
        type="button"
        class="add-folder"
        aria-label="新建文件夹"
        title="新建文件夹"
        :disabled="status !== 'ready'"
        @click="emit('create')"
      >
        <FolderPlus :size="18" aria-hidden="true" />
      </button>
    </div>
    <p v-if="status === 'loading'" class="folder-message" role="status">正在加载文件夹…</p>
    <div v-else-if="status === 'error'" class="folder-message" role="alert">
      文件夹加载失败
      <button type="button" class="folder-retry" @click="emit('retry')">重试</button>
    </div>
    <p v-else-if="folders.length === 0" class="folder-message">暂无文件夹</p>
    <div v-else class="nav-links folder-links" role="group" aria-label="私人文件夹">
      <button
        v-for="folder in folders"
        :key="folder.id"
        type="button"
        class="nav-item"
        :aria-current="view === folder.id ? 'page' : undefined"
        :title="folder.name"
        @click="emit('select', folder.id)"
      >
        <Folder :size="17" aria-hidden="true" />
        <span>{{ folder.name }}</span>
      </button>
    </div>
  </nav>
</template>

<script setup lang="ts">
import { Files, Folder, FolderPlus, Inbox, UsersRound } from "lucide-vue-next";
import type { FolderItem } from "../api/folders";
import type { LibraryView } from "../composables/useDocumentLibrary";

defineProps<{
  folders: FolderItem[];
  view: LibraryView;
  status: "loading" | "ready" | "error";
}>();

const emit = defineEmits<{
  select: [view: LibraryView];
  create: [];
  retry: [];
}>();

const fixedViews = [
  { view: "owned", label: "我的全部", icon: Files },
  { view: "unfiled", label: "未分类", icon: Inbox },
  { view: "collaborating", label: "与我协作", icon: UsersRound },
] as const;
</script>

<style scoped>
.library-nav {
  min-width: 0;
  padding: 12px;
  background: #fff;
  border: 1px solid #e5e6eb;
  border-radius: 12px;
}

.nav-links {
  display: grid;
  gap: 4px;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #4e5969;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.nav-item svg {
  flex: none;
}

.nav-item span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-item:hover {
  background: #f5f7fa;
}

.nav-item[aria-current='page'] {
  background: #edf5ff;
  color: #1262c4;
  font-weight: 600;
}

.nav-divider {
  margin: 12px 4px;
  border-top: 1px solid #e5e6eb;
}

.folder-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 0 8px 6px 12px;
}

.folder-heading h2 {
  margin: 0;
  color: #4e5969;
  font-size: 13px;
}

.add-folder,
.folder-retry {
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #1262c4;
  cursor: pointer;
}

.add-folder {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
}

.add-folder:hover:not(:disabled),
.folder-retry:hover {
  background: #edf5ff;
}

.add-folder:disabled {
  color: #a2a9b2;
  cursor: default;
}

.folder-message {
  margin: 6px 12px 10px;
  color: #687382;
  font-size: 13px;
}

@media (max-width: 700px) {
  .nav-links {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .folder-links {
    grid-template-columns: repeat(auto-fill, minmax(115px, 1fr));
  }

  .nav-item {
    gap: 6px;
    padding-inline: 8px;
    font-size: 13px;
  }
}
</style>
