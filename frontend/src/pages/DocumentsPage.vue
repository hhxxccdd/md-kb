<template>
  <div class="library">
    <header class="library-header">
      <div class="brand">CollabMD</div>
      <div class="header-actions">
        <el-button type="primary" @click="router.push('/edit')">新建文档</el-button>
        <el-avatar :size="32" :src="userInfo?.avatar" class="account-avatar" />
        <span class="account-name">{{ userInfo?.username }}</span>
        <el-button text @click="logoutVisible = true">退出</el-button>
      </div>
    </header>

    <div class="library-layout">
      <FolderNavigation
        :view="view"
        :folders="folders"
        :status="folderStatus"
        @select="select"
        @create="openAction({ kind: 'create' })"
        @retry="loadFolders"
      />
      <main class="document-panel">
        <div class="panel-header">
          <h1 :title="viewTitle">{{ viewTitle }}</h1>
          <div v-if="activeFolder" class="folder-actions">
            <el-button
              :disabled="folderStatus === 'loading'"
              @click="openAction({ kind: 'rename', folder: activeFolder })"
            >重命名</el-button>
            <el-button
              :disabled="folderStatus === 'loading'"
              @click="openAction({ kind: 'delete', folder: activeFolder })"
            >删除文件夹</el-button>
          </div>
          <div class="document-search">
            <el-autocomplete
              v-model="searchKeyword"
              :fetch-suggestions="querySearch"
              :loading="isSearching"
              placeholder="搜索所有可访问的文档"
              aria-label="搜索所有可访问的文档"
              clearable
              @select="handleSearchSelect"
            >
              <template #prefix>
                <Search :size="16" class="search-icon" aria-hidden="true" />
              </template>
            </el-autocomplete>
          </div>
        </div>
        <div v-if="status === 'loading'" class="list-message" role="status">正在加载文档…</div>
        <div v-else-if="status === 'error'" class="list-message" role="alert">
          文档加载失败
          <el-button @click="retryDocuments">重试</el-button>
        </div>
        <div v-else-if="documents.length === 0" class="list-message">{{ emptyMessage }}</div>
        <div v-else class="document-grid">
          <DocumentCard
            v-for="doc in documents"
            :key="doc.id"
            :doc="doc"
            :can-move="doc.owner_user_id === userInfo?.id && folderStatus === 'ready'"
            @refresh="reload"
            @move="openAction({ kind: 'move', doc: $event })"
          />
        </div>
      </main>
    </div>
  </div>

  <el-dialog
    :model-value="action !== null"
    :title="actionTitle"
    :style="{ maxWidth: 'calc(100vw - 32px)' }"
    :close-on-click-modal="!submitting"
    :close-on-press-escape="!submitting"
    :show-close="!submitting"
    width="440px"
    @update:model-value="onDialogVisibilityChange"
  >
    <div v-if="action?.kind === 'create' || action?.kind === 'rename'" class="action-field">
      <label for="folder-name">文件夹名称</label>
      <el-input id="folder-name" v-model="folderName" @keyup.enter="submitAction" />
    </div>
    <p v-else-if="action?.kind === 'delete'" class="action-message">
      确定删除「{{ action.folder.name }}」？里面的文档将保留，并移回「未分类」。
    </p>
    <div v-else-if="action?.kind === 'move'" class="action-field">
      <p class="action-message">{{ action.doc.title }}</p>
      <label for="move-target">目标文件夹</label>
      <el-select id="move-target" v-model="moveTarget" placeholder="选择目标文件夹">
        <el-option label="移至未分类（不放入文件夹）" value="unfiled" />
        <el-option
          v-for="folder in folders"
          :key="folder.id"
          :label="'文件夹 · ' + folder.name"
          :value="folder.id"
        />
      </el-select>
    </div>
    <template #footer>
      <el-button :disabled="submitting" @click="closeAction">取消</el-button>
      <el-button
        :type="action?.kind === 'delete' ? 'danger' : 'primary'"
        :loading="submitting"
        :disabled="action?.kind === 'move' && moveTarget === undefined"
        @click="submitAction"
      >{{ actionButton }}</el-button>
    </template>
  </el-dialog>

  <el-dialog v-model="logoutVisible" title="退出登录" width="min(400px, calc(100vw - 32px))">
    <span>你确定要退出登录吗？</span>
    <template #footer>
      <el-button @click="logoutVisible = false">取消</el-button>
      <el-button type="primary" @click="auth.logout()">退出登录</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { isAxiosError } from "axios";
import { storeToRefs } from "pinia";
import { computed, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import { ElInput, ElOption, ElSelect } from "element-plus";
import { Search } from "lucide-vue-next";
import "element-plus/es/components/input/style/css";
import "element-plus/es/components/option/style/css";
import "element-plus/es/components/select/style/css";
import { useAuthStore } from "../features/auth/stores/useAuthStore";
import { createFolder, deleteFolder, getFolders, moveDocument, renameFolder } from "../features/documents/api/folders";
import type { FolderItem } from "../features/documents/api/folders";
import DocumentCard from "../features/documents/components/DocumentCard.vue";
import FolderNavigation from "../features/documents/components/FolderNavigation.vue";
import { useDocumentLibrary } from "../features/documents/composables/useDocumentLibrary";
import { useDocumentSearch } from "../features/documents/composables/useDocumentSearch";
import type { DocumentItem } from "../features/documents/types/documents";

type Action =
  | { kind: "create" }
  | { kind: "rename" | "delete"; folder: FolderItem }
  | { kind: "move"; doc: DocumentItem };

const auth = useAuthStore();
const { userInfo } = storeToRefs(auth);
const router = useRouter();
const logoutVisible = ref(false);
const searchKeyword = ref("");
const { isSearching, querySearch } = useDocumentSearch();
const { view, documents, status, select, reload } = useDocumentLibrary(() => userInfo.value?.id);
const folders = ref<FolderItem[]>([]);
const folderStatus = ref<"loading" | "ready" | "error">("loading");
const action = ref<Action | null>(null);
const folderName = ref("");
const moveTarget = ref<number | "unfiled">();
const submitting = ref(false);
let folderRequest: Promise<void> | undefined;

const activeFolder = computed(() => folders.value.find((folder) => folder.id === view.value));
const viewTitle = computed(() => {
  if (view.value === "owned") return "我的全部";
  if (view.value === "unfiled") return "未分类";
  if (view.value === "collaborating") return "与我协作";
  return activeFolder.value?.name ?? "文件夹";
});
const emptyMessage = computed(() => {
  if (view.value === "unfiled") return "没有未分类的文档";
  if (view.value === "collaborating") return "还没有加入别人的协作文档";
  if (typeof view.value === "number") return "此文件夹还没有文档";
  return "还没有文档";
});
const actionTitle = computed(() => {
  switch (action.value?.kind) {
    case "create": return "新建文件夹";
    case "rename": return "重命名文件夹";
    case "delete": return "删除文件夹";
    case "move": return "移动文档";
    default: return "";
  }
});
const actionButton = computed(() => {
  switch (action.value?.kind) {
    case "create": return "创建";
    case "delete": return "删除文件夹";
    case "move": return "确认移动";
    default: return "保存";
  }
});

function handleSearchSelect(item: Record<string, unknown>) {
  const document = item.doc;
  if (document && typeof document === "object" && "id" in document && typeof document.id === "number") {
    void router.push("/edit/" + document.id);
  }
}

function loadFolders() {
  if (folderRequest) return folderRequest;
  folderStatus.value = "loading";
  folderRequest = getFolders().then(({ data }) => {
    folders.value = data;
    folderStatus.value = "ready";
  }).catch(() => {
    folderStatus.value = "error";
  }).finally(() => {
    folderRequest = undefined;
  });
  return folderRequest;
}

async function refreshFolderCatalog() {
  await loadFolders();
  if (typeof view.value === "number" && folderStatus.value === "ready" && !activeFolder.value) {
    await select("unfiled");
  }
}

async function retryDocuments() {
  if (typeof view.value !== "number") {
    await reload();
    return;
  }
  await Promise.all([reload(), refreshFolderCatalog()]);
}

function openAction(next: Action) {
  folderName.value = next.kind === "rename" ? next.folder.name : "";
  moveTarget.value = next.kind === "move" && typeof view.value === "number" ? view.value : undefined;
  action.value = next;
}

function closeAction() {
  if (!submitting.value) action.value = null;
}

function onDialogVisibilityChange(visible: boolean) {
  if (!visible) closeAction();
}

async function submitAction() {
  const operation = action.value;
  const target = moveTarget.value;
  if (!operation || submitting.value || (operation.kind === "move" && target === undefined)) return;

  const name = folderName.value.trim();
  if ((operation.kind === "create" || operation.kind === "rename") && (!name || [...name].length > 50)) {
    ElMessage.warning("文件夹名称须为 1–50 个字符");
    return;
  }

  submitting.value = true;
  try {
    if (operation.kind === "create") {
      const { data: folder } = await createFolder(name);
      folders.value.push(folder);
      void select(folder.id);
    } else if (operation.kind === "rename") {
      const { data: folder } = await renameFolder(operation.folder.id, name);
      folders.value = folders.value.map((item) => item.id === folder.id ? folder : item);
    } else if (operation.kind === "delete") {
      await deleteFolder(operation.folder.id);
      folders.value = folders.value.filter((item) => item.id !== operation.folder.id);
      if (view.value === operation.folder.id) void select("unfiled");
      else void reload();
    } else if (operation.kind === "move" && target !== undefined) {
      await moveDocument(operation.doc.id, target === "unfiled" ? null : target);
      ElMessage.success("文档已移动");
      void reload();
    }
    action.value = null;
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 404) {
      await refreshFolderCatalog();
      if (folderStatus.value !== "ready") return;
      if (operation.kind === "move" && typeof target === "number"
        && !folders.value.some(({ id }) => id === target)) {
        moveTarget.value = undefined;
      }
      if ((operation.kind === "rename" || operation.kind === "delete")
        && !folders.value.some(({ id }) => id === operation.folder.id)) {
        action.value = null;
      }
    }
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  void loadFolders();
  void reload();
});
</script>

<style scoped>
.library {
  min-height: 100vh;
  background: #f5f7fa;
  color: #1d2129;
}

.library-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 12px clamp(16px, 3vw, 36px);
  background: #fff;
  border-bottom: 1px solid #e5e6eb;
}

.brand {
  font-size: 20px;
  font-weight: 700;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.account-name {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.library-layout {
  display: grid;
  grid-template-columns: minmax(190px, 236px) minmax(0, 1fr);
  align-items: start;
  gap: 24px;
  max-width: 1480px;
  margin: 0 auto;
  padding: 24px clamp(16px, 3vw, 36px);
}

.document-panel {
  container: document-panel / inline-size;
}

.panel-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto 280px;
  align-items: center;
  gap: 10px 12px;
  min-height: 44px;
  margin-bottom: 16px;
}

.panel-header h1 {
  margin: 0;
  font-size: 24px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.folder-actions {
  grid-column: 2;
  display: flex;
}

.document-search {
  grid-column: 3;
  min-width: 0;
}

.document-search :deep(.el-autocomplete) {
  width: 100%;
}

.document-search :deep(.el-input__wrapper) {
  min-height: 36px;
  border-radius: 8px;
}

.search-icon {
  color: #687382;
}

.document-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 255px), 1fr));
  gap: 16px;
}

.list-message {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 56px 16px;
  border: 1px solid #e5e6eb;
  border-radius: 12px;
  background: #fff;
  color: #687382;
  text-align: center;
}

.action-field {
  display: grid;
  gap: 10px;
}

.action-message {
  margin: 0;
  overflow-wrap: anywhere;
}

@container document-panel (max-width: 620px) {
  .panel-header {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .document-search {
    grid-column: 1 / -1;
    grid-row: 2;
  }
}

@media (max-width: 700px) {
  .library-header,
  .header-actions {
    gap: 8px;
  }

  .account-name,
  .account-avatar {
    display: none;
  }

  .library-layout {
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
  }
}
</style>
