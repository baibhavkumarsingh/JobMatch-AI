import { defineConfig } from 'wxt';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  manifest: ({ browser }) => ({
    name: 'JobMatch AI',
    short_name: 'JobMatch AI',
    description:
      'Free, local-first career portal scanner and resume matcher for Chrome and Microsoft Edge.',
    version: '0.9.0',
    version_name: '0.9.0-rc.1',
    minimum_chrome_version: '114',
    action: {
      default_title: 'Open JobMatch AI',
    },
    permissions: ['sidePanel', 'offscreen', 'storage', 'tabs', 'alarms', 'scripting'],
    optional_host_permissions: ['https://*/*', 'http://*/*'],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    content_security_policy: {
      extension_pages: "script-src 'self'; object-src 'self';",
    },
    ...(browser === 'edge'
      ? {
          author: 'JobMatch AI',
        }
      : {}),
  }),
});
