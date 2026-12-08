import { createApp } from 'vue'
import { createPinia } from 'pinia'
import './style.css'
import './features/editor/styles/editor-layout.css'
import App from './App.vue'
import router from './app/router'


// 3. 创建 Pinia 实例
const pinia = createPinia()

const app = createApp(App)
app.use(router)
app.use(pinia)
app.mount('#app')
