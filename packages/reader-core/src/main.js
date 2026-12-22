import { createApp } from 'vue';
import '@ionic/core/css/core.css';
import App from './App.vue';
import { setupIonic } from './ionic.js';
import { app, applySettings } from './core/app-state.js';
import { boot } from './core/boot.js';
import { installGlobalEvents } from './core/global-events.js';
import { onRoute } from './core/navigation.js';

applySettings();
setupIonic({ mode: 'ios' });

const vueApp = createApp(App);
vueApp.mount('#app');

installGlobalEvents();

window.addEventListener('hashchange', function () {
  if (app.boot === 'ready') onRoute();
});

boot();
