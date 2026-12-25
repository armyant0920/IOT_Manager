import { createRouter, createWebHistory } from 'vue-router';
import { connectLive, loadAuth, loadCatalog, loadDevices, loadNotifications, loadRules, state } from './store';
import DeviceView from './views/DeviceView.vue';
import DevicesView from './views/DevicesView.vue';
import LoginView from './views/LoginView.vue';
import NotificationsView from './views/NotificationsView.vue';
import RuleEditView from './views/RuleEditView.vue';
import RulesView from './views/RulesView.vue';
import SettingsView from './views/SettingsView.vue';

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'devices', component: DevicesView },
    { path: '/devices/:id', name: 'device', component: DeviceView, props: true },
    { path: '/rules', name: 'rules', component: RulesView },
    { path: '/rules/new', name: 'rule-new', component: RuleEditView },
    { path: '/rules/:id', name: 'rule-edit', component: RuleEditView, props: true },
    { path: '/notifications', name: 'notifications', component: NotificationsView },
    { path: '/settings', name: 'settings', component: SettingsView },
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
    await Promise.all([loadCatalog(), loadDevices(), loadRules(), loadNotifications()]);
    connectLive();
  }
  return true;
});
