import { createApp } from 'vue'
import App from './App.vue'
import ComponentShowcase from './ComponentShowcase.vue'

const root = new URLSearchParams(window.location.search).has('showcase')
  ? ComponentShowcase
  : App

createApp(root).mount('#app')
