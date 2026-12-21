import { createApp } from 'vue';
import { IonicVue } from '@ionic/vue';
import '@ionic/core/css/core.css';
import App from './App.vue';
import { app, applySettings } from './core/app-state.js';
import { boot } from './core/boot.js';
import { installGlobalEvents } from './core/global-events.js';
import { onRoute } from './core/navigation.js';

applySettings();

const vueApp = createApp(App);
vueApp.use(IonicVue, { mode: 'ios' });
vueApp.mount('#app');

installGlobalEvents();

window.addEventListener('hashchange', function () {
  if (app.boot === 'ready') onRoute();
});

boot();
