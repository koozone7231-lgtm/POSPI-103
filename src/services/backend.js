import { MODE } from '../config.js';

/** 현재 모드에 맞는 백엔드 구현을 불러온다(데모 모드에서는 Firebase SDK를 받지 않는다). */
export async function loadBackend() {
  if (MODE === 'firebase') {
    const { firebaseBackend } = await import('./firebase-backend.js');
    return firebaseBackend;
  }
  const { demoBackend } = await import('./demo-backend.js');
  return demoBackend;
}
