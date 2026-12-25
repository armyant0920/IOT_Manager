import { createRouter, createWebHistory } from 'vue-router';
import { connectLive, loadAuth, loadCatalog, loadDevices, state } from './store';
import DeviceView from './views/DeviceView.vue';
import DevicesView from './views/DevicesView.vue';
import LoginView from './views/LoginView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'devices', component: DevicesView },
    { path: '/devices/:id', name: 'device', component: DeviceView, props: true },
    { path: '/login', name: 'login', component: LoginView },
    { path: '/:rest(.*)*', redirect: '/' },
  ],
});

router.beforeEach(async (to) => {
  const auth = state.auth ?? (await loadAuth().catch(() => undefined));
  if (!auth) return to.name === 'login' ? true : { name: 'login' };
  if (!auth.authenticated) return to.name === 'login' ? true : { name: 'login' };
  if (to.name === 'login') return { name: 'devices' };
  if (!state.devicesLoaded) {
    await Promise.all([loadCatalog(), loadDevices()]);
    connectLive();
  }
  return true;
});
