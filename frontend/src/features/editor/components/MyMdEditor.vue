<template>
    <MdEditor ref="editorRef" v-model="editorContent" :toolbars="mybars" :theme="theme" :onUploadImg="handleUploadImg"
        :preview="layout === 'split'" :class="`editor-layout--${layout}`" :emoji="customEmojis" style="height: 100%">
        <template #defToolbars>
            <Emoji :emojis="allEmojis">
            </Emoji>
            <ExportPDF :modelValue="editorContent" />
        </template>
    </MdEditor>
</template>


<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue'

import { MdEditor } from 'md-editor-v3';
import type { ToolbarNames } from 'md-editor-v3';
import 'md-editor-v3/lib/style.css';
import type { ExposeParam } from 'md-editor-v3';
import type { EditorView } from '@codemirror/view';
import type { EditorLayout } from '../types/editor';
import { Emoji, ExportPDF } from '@vavt/v3-extension'
import { uploadImage } from '../../documents/api/documents';
// 只导入 Emoji 组件需要的样式
import "@vavt/v3-extension/lib/asset/Emoji.css";
import '@vavt/v3-extension/lib/asset/ExportPDF.css';

const mybars: ToolbarNames[] = ['bold', 'code', 'image', 'mermaid', 'katex', 'fullscreen', '-', 0, 1]; // 你的固定配置
//自定义表情包
const customEmojis = [
    '🤡', '💀'
];
//官方表情包
const componentDefaultEmojis = Emoji.props.emojis.default
// 2. 合并：官方默认表情 + 你的自定义表情
const allEmojis = [...componentDefaultEmojis, ...customEmojis]

const title = ref('')
const editorContent = ref('')
const settingContent = ref(false)


//获取编辑器实例
const editorRef = ref<ExposeParam>();

//定义Props，接受父组件传值
const { theme, layout = 'split' } = defineProps<{ theme?: 'light' | 'dark'; layout?: EditorLayout }>()

watch([editorRef, () => layout], ([editor, mode]) => {
    if (!editor) return
    if (mode === 'preview') editor.togglePreviewOnly(true)
    else editor.togglePreview(mode === 'split')
}, { flush: 'post' })

//定义Emit(向父组件传值)
const emit = defineEmits<{
    'update:title': [val: string]
    'update:editorContent': [val: string]
    'editor-ready': [editorView: EditorView]
}>()

//将编辑器的方法暴漏给父组件
defineExpose({
    //获取选中文本
    getSelectedText: () => {
        return editorRef.value?.getSelectedText()
    },
    //替换选中文本
    replaceRange: (from:number,to:number,expectedText:string,replacement:string) => {
         const view = editorRef.value?.getEditorView()

         if(!view)  return false

         const documentLength = view.state.doc.length

         if(from < 0 || to < from || to > documentLength) {
             return false
         }

         const currentText = view.state.sliceDoc(from,to)

         if(currentText !== expectedText){
            return false
         }

         view.dispatch({
            changes: {
                from,to,insert:replacement,
            }
         })

         return true

    },
    
    setContent: (content:string) => {
        settingContent.value = true
        editorContent.value = content

        nextTick(() => {
            settingContent.value = false
        })
    },
    getContent: () => {
        return editorContent.value
    },
    getEditorView:():EditorView|undefined => {
         return editorRef.value?.getEditorView()
    }
})

let editorReadyEmitted = false

const emitEditorReady = () => {
    if (editorReadyEmitted) return true

    const editorView = editorRef.value?.getEditorView()

    if (!editorView) return false

    editorReadyEmitted = true
    emit('editor-ready', editorView)
    return true
}

onMounted(() => {
    if (emitEditorReady()) return

    let retryCount = 0
    const waitEditorReady = () => {
        if (emitEditorReady()) return

        retryCount += 1
        if (retryCount < 20) {
            requestAnimationFrame(waitEditorReady)
        }
    }

    requestAnimationFrame(waitEditorReady)
})




//防抖
const debounce = (fn: Function, delay: number) => {
    let timer: any = null
    return (...args: any[]) => {
        clearTimeout(timer)
        timer = setTimeout(() => fn(...args), delay)
    }
}

const parseMarkdown = (text: string) => {
    if (!text) {
        title.value = ''
        emit('update:title', '未命名文档')
        return
    }
    const firstLine = text.split('\n')[0]
    title.value = firstLine?.startsWith('# ') ? firstLine.slice(2) : firstLine || '未命名文档'
    title.value = title.value === "" ? '未命名文档' : title.value
    emit('update:title', title.value)
}


const handleUploadImg = async (files: File[], callBack: (urls: string[]) => void) => {
    if (!files.length) {
        ElMessage.warning('请选择有效的图片文件')
        return
    }
    if (files.some(file => !/\.(jpe?g|png|gif|webp)$/i.test(file.name) ||
        !/^image\/(jpeg|png|gif|webp)$/i.test(file.type))) {
        ElMessage.warning('仅支持 JPG/PNG/GIF/WEBP 格式图片')
        return
    }
    if (files.some(file => file.size > 5 * 1024 * 1024)) {
        ElMessage.warning('图片大小不能超过 5 MB')
        return
    }

    const urls: string[] = []
    for (const file of files) {
        const formData = new FormData()
        formData.append('image', file)
        try {
            const res = await uploadImage(formData)
            urls.push(res.data.url)
        } catch {
            // 请求层统一显示 Element Plus 错误；保留已上传成功的图片。
            break
        }
    }
    // 空数组会触发编辑器插入空内容并产生负数选区，导致重试失效。
    if (urls.length) callBack(urls)
}

// 防抖
const debounceParse = debounce(parseMarkdown, 300)


// 编辑器内容变化
watch(editorContent, (newVal) => {
    emit('update:editorContent', newVal)
    debounceParse(newVal)  // 解析标题
})


</script>

<style scoped>
.editor-layout--edit :deep(.md-editor-toolbar-item) {
    min-width: 40px;
    min-height: 44px;
    justify-content: center;
}

.editor-layout--preview :deep(.md-editor-toolbar-wrapper),
.editor-layout--preview :deep(.md-editor-content-wrapper > .md-editor-custom-scrollbar:first-child) {
    display: none;
}

/* 限制预览模式下的图片大小 */
:deep(.md-preview img) {
    max-width: 200px !important;
    max-height: 200px !important;
    border-radius: 4px;
    /* 可选：加圆角更美观 */
}

/* 限制编辑模式下的图片大小（如果编辑器支持实时预览） */
:deep(.md-editor-content img) {
    max-width: 200px !important;
    max-height: 200px !important;
}

/* 修复自定义图片表情的显示 */
:deep(.emojis li) {
    height: 32px !important;
    line-height: 32px !important;
    width: 32px !important;
}

:deep(.emojis li img) {
    max-width: 100% !important;
    max-height: 100% !important;
    object-fit: contain;
}
</style>
