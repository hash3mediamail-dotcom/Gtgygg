import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hash3media.app',
  appName: 'Hash3 Media',
  webDir: 'dist',
  server: {
    hostname: 'localhost',
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: [
      'hash3media.ai.studio',
      'hash3-media.firebaseapp.com',
      'accounts.google.com',
      '*.google.com',
      '*.paypal.com',
      '*.flutterwave.com',
      '*.paystack.co',
    ],
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#F0F2F5',
    // Universal Android compatibility across Oppo, Honor, Vivo, Tecno, Infinix, iTel, Samsung
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      backgroundColor: '#1877F2',
      showSpinner: false,
    },
  },
};

export default config;
