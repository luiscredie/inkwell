import type { CapacitorConfig } from '@capacitor/cli';

// Two targets (INKWELL_TARGET):
//   dev      (default) opens the published site https://inkwell.com.br — development only, never for the stores
//   release  opens the app's own copy of the site (node build-release.mjs -> build/release); card images and prices
//            still come from inkwell.com.br. See README.md, "Dev e release".
const release = process.env.INKWELL_TARGET === 'release';

const config: CapacitorConfig = {
  appId: 'br.com.inkwell.app',
  appName: 'Inkwell',
  webDir: release ? 'build/release' : 'www',
  server: release
    ? { androidScheme: 'https', errorPath: undefined }
    : { url: 'https://inkwell.com.br/feed/', errorPath: 'offline.html', allowNavigation: ['inkwell.com.br', '*.supabase.co'] },
  // Android leaves push-notifications out: it needs Firebase, which the app doesn't have (native.js: iPhone only). Without
  // it the store app has no Firebase library and doesn't ask for the notifications permission.
  android: { allowMixedContent: false, backgroundColor: '#0b192c',
    includePlugins: ['@capacitor-community/keep-awake', '@capacitor/app', '@capacitor/filesystem', '@capacitor/haptics', '@capacitor/preferences', '@capacitor/share'] },
  ios: { contentInset: 'never', backgroundColor: '#0b192c', limitsNavigationsToAppBoundDomains: true },
  // a notice that arrives with the app open still shows as a banner (sininho no celular, Luis 22/12/2026)
  plugins: { PushNotifications: { presentationOptions: ['banner', 'list', 'sound'] } },
};
export default config;
