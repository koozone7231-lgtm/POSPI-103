const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

export const functionsRegion = env.VITE_FIREBASE_FUNCTIONS_REGION || 'asia-northeast3';
export const useEmulators = env.VITE_USE_EMULATORS === 'true';

const forceDemo = typeof location !== 'undefined' && new URLSearchParams(location.search).has('demo');

/** 'firebase' = 실제 다중 사용자 모드, 'demo' = 이 브라우저에만 저장되는 로컬 데모 */
export const MODE = !forceDemo && firebaseConfig.apiKey && firebaseConfig.projectId ? 'firebase' : 'demo';

export const APP = {
  name: 'STARTUP EXCHANGE',
  slogan: 'Build Companies. Trade Ideas. Shape the Market.',
};
