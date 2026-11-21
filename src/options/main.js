import { createApp } from 'vue';

import { applyAtlasDarkTheme } from '../shared/theme-tokens.js';
import App from './App.vue';
import router from './router';
import './style.css';

applyAtlasDarkTheme();
createApp(App).use(router).mount('#app');
