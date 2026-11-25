// Service worker registration (vite-plugin-pwa). Updates are applied on the
// next navigation; the field app keeps working offline from the precache.
import { registerSW } from 'virtual:pwa-register';

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return;
  const update = registerSW({
    immediate: true,
    onNeedRefresh() {
      // Never interrupt a field worker mid-edit; refresh silently when hidden.
      const apply = () => document.visibilityState === 'hidden' && update(true);
      document.addEventListener('visibilitychange', apply);
    },
  });
}
