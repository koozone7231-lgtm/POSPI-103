/**
 * POSPI 103 Cloud Functions (2세대, 서울 리전)
 * 잔액·주식·주가·카드·투표는 모두 이 함수들만 변경한다(Firestore 규칙은 클라이언트 쓰기를 전면 차단).
 */
import { onCall } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { setGlobalOptions } from 'firebase-functions/v2';
import { defineString } from 'firebase-functions/params';
import {
  db, auth, refs, FieldValue, REGION, handle, requireAuth, getSettings, addEvent, ensureBootstrap, str,
} from './common.js';
import { executeTrade, assertCanVote, MarketError, round2, kstParts } from './engine.js';
import { runScheduler } from './market.js';
import { adminAction } from './admin.js';

// 비용 최소화: 인스턴스 최대 2개(한 인스턴스가 동시 요청 여러 개를 처리), 메모리 256MiB, 평소에는 0개(대기 비용 없음)
setGlobalOptions({ region: REGION, maxInstances: 2, memory: '256MiB', minInstances: 0 });

/** 관리자로 자동 지정할 이메일 목록(쉼표 구분). 배포 시 입력 */
const ADMIN_EMAILS = defineString('ADMIN_EMAILS', { default: '' });

const ts = () => FieldValue.serverTimestamp();

// ───────────────────────── 가입 완료(프로필 생성 + 초기 자금 1회 지급) ─────────────────────────
export const registerProfile = onCall(handle(async (req) => {
  const uid = requireAuth(req);
  // 이 서비스는 Google 로그인만 허용한다(에뮬레이터 테스트에서는 이메일 계정도 허용).
  const provider = req.auth.token?.firebase?.sign_in_provider;
  if (provider !== 'google.com' && process.env.FUNCTIONS_EMULATOR !== 'true') {
    throw new MarketError('permission-denied', 'Google 계정으로만 가입할 수 있습니다.');
  }
  await ensureBootstrap();
  const user = await auth.getUser(uid);
  const email = (user.email || '').toLowerCase();
  const admins = ADMIN_EMAILS.value().split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  const isAdmin = !!email && admins.includes(email);

  let existing = await refs.profile(uid).get();
  if (existing.exists) {
    // ADMIN_EMAILS에 나중에 추가된 교사 계정은 다음 로그인 때 관리자로 승격
    if (isAdmin && existing.data().role !== 'admin') {
      await refs.profile(uid).update({ role: 'admin' });
      await refs.publicProfile(uid).set({ role: 'admin' }, { merge: true });
      existing = await refs.profile(uid).get();
    }
    await syncClaims(uid, existing.data());
    return { ok: true, already: true, profile: existing.data() };
  }

  const nickname = str(req.data?.nickname, 20);
  const inviteCode = str(req.data?.inviteCode, 32).toUpperCase();
  if (nickname.length < 1) throw new MarketError('invalid-argument', '닉네임을 입력하세요.');

  let classroom = null;
  if (inviteCode) {
    const q = await db.collection('classrooms').where('inviteCode', '==', inviteCode).limit(1).get();
    if (q.empty || q.docs[0].data().isActive === false) throw new MarketError('invalid-argument', '유효하지 않거나 비활성화된 초대 코드입니다.');
    classroom = { id: q.docs[0].id, ...q.docs[0].data() };
  } else if (!isAdmin) {
    throw new MarketError('invalid-argument', '학급 초대 코드를 입력하세요.');
  }

  const rosterRef = classroom && email ? refs.roster(classroom.id, email) : null;

  const profile = await db.runTransaction(async (tx) => {
    const pref = refs.profile(uid);
    const [psnap, rsnap] = await Promise.all([tx.get(pref), rosterRef ? tx.get(rosterRef) : Promise.resolve(null)]);
    if (psnap.exists) return psnap.data();
    const s = await getSettings(tx);
    const roster = rsnap?.exists ? rsnap.data() : null;
    const finalNick = roster?.nickname || nickname;
    const cash = isAdmin ? 0 : s.initialCash;
    const data = {
      nickname: finalNick, email, role: isAdmin ? 'admin' : 'student',
      classroomId: classroom?.id ?? null, isDemo: !!classroom?.isDemo,
      cash, initialCash: cash, realizedPnl: 0, suspended: false,
      tradeCount: null, companyId: null, createdAt: ts(),
    };
    tx.create(pref, data);
    tx.set(refs.publicProfile(uid), {
      nickname: finalNick, classroomId: data.classroomId, isDemo: data.isDemo, role: data.role, companyId: null,
    });
    if (!isAdmin) {
      // ledger/grant_{uid} 문서는 create로만 쓰므로 초기 자금이 두 번 지급될 수 없다.
      tx.create(refs.grant(uid), {
        userId: uid, delta: cash, balanceAfter: cash, reason: 'initial_grant', classroomId: data.classroomId, createdAt: ts(),
      });
    }
    if (classroom) {
      tx.set(db.doc(`classrooms/${classroom.id}/members/${uid}`), { uid, joinedAt: ts() });
    }
    if (roster) tx.update(rosterRef, { claimedBy: uid, claimedAt: ts() });
    return data;
  });

  // 명단에 창업팀이 지정되어 있으면 자동으로 공동 창업자로 등록
  if (rosterRef) {
    const r = await rosterRef.get();
    const ticker = r.exists ? r.data().companyTicker : null;
    if (ticker) {
      const cq = await db.collection('companies').where('classroomId', '==', classroom.id).where('ticker', '==', ticker).limit(1).get();
      if (!cq.empty) {
        const { addFounder } = await import('./admin.js');
        await addFounder(cq.docs[0].id, uid, 'roster').catch((e) => console.warn('roster founder', e.message));
      }
    }
  }
  await syncClaims(uid, profile);
  return { ok: true, profile: { ...profile, createdAt: null } };
}));

async function syncClaims(uid, profile) {
  const claims = { classroomId: profile.classroomId || null };
  if (profile.role === 'admin') claims.admin = true;
  await auth.setCustomUserClaims(uid, claims);
}

// ───────────────────────── 주식 거래 ─────────────────────────
export const placeTrade = onCall(handle(async (req) => {
  const uid = requireAuth(req);
  const companyId = str(req.data?.companyId, 64);
  const side = req.data?.side;
  const quantity = Number(req.data?.quantity);
  if (!companyId) throw new MarketError('invalid-argument', '기업을 선택하세요.');

  return db.runTransaction(async (tx) => {
    const cref = refs.company(companyId);
    const pref = refs.profile(uid);
    const href = refs.holding(uid, companyId);
    const [s, csnap, psnap, hsnap] = await Promise.all([getSettings(tx), tx.get(cref), tx.get(pref), tx.get(href)]);
    const day = s.currentDay;
    const sref = day ? refs.dailyStats(companyId, day.id) : null;
    const stsnap = sref ? await tx.get(sref) : null;

    const company = csnap.exists ? { id: companyId, ...csnap.data() } : null;
    const r = executeTrade({
      settings: s, day, company, profile: psnap.exists ? psnap.data() : null,
      holding: hsnap.exists ? hsnap.data() : null, uid, side, quantity,
    });

    const tradeRef = db.collection('trades').doc();
    tx.update(cref, { ...r.company, updatedAt: ts() });
    tx.update(pref, r.profile);
    tx.set(href, {
      userId: uid, companyId, classroomId: company.classroomId, ...r.holding, updatedAt: ts(),
    });
    tx.set(tradeRef, { ...r.trade, createdAt: ts() });
    tx.set(db.collection('ledger').doc(), {
      userId: uid, ...r.ledger, tradeId: tradeRef.id, classroomId: company.classroomId, createdAt: ts(),
    });
    tx.set(db.collection('ticks').doc(), { ...r.tick, createdAt: ts() });
    if (stsnap?.exists) {
      const st = stsnap.data();
      tx.update(sref, {
        closePrice: r.company.currentPrice,
        highPrice: Math.max(st.highPrice, r.company.currentPrice),
        lowPrice: Math.min(st.lowPrice, r.company.currentPrice),
        volume: st.volume + quantity, amount: round2(st.amount + r.trade.amount), tradeCount: st.tradeCount + 1,
      });
    }
    const verb = side === 'buy' ? '매수' : '매도';
    addEvent(tx, {
      classroomId: company.classroomId, companyId, type: side,
      message: `${r.trade.nickname}님이 ${company.name}(${company.ticker}) ${quantity.toLocaleString('ko-KR')}주를 ${verb}했습니다.`,
      payload: { tradeId: tradeRef.id, price: r.trade.price, priceAfter: r.trade.priceAfter },
    });
    if (r.movement) {
      const label = { 'limit-up': '상한가 도달', 'limit-down': '하한가 도달', surge: '급등(+5%)', plunge: '급락(−5%)' }[r.movement];
      addEvent(tx, {
        classroomId: company.classroomId, companyId, type: r.movement.includes('up') || r.movement === 'surge' ? 'surge' : 'plunge',
        message: `${company.name}(${company.ticker}) ${label}! 현재가 ${r.company.currentPrice.toLocaleString('ko-KR')}`,
      });
    }
    return { ok: true, trade: { ...r.trade, id: tradeRef.id }, cash: r.profile.cash, remainingTrades: r.remainingTrades };
  });
}));

// ───────────────────────── 경영 카드 투표 ─────────────────────────
export const castVote = onCall(handle(async (req) => {
  const uid = requireAuth(req);
  const companyId = str(req.data?.companyId, 64);
  const cardId = str(req.data?.cardId, 40);
  return db.runTransaction(async (tx) => {
    const s = await getSettings(tx);
    const day = s.currentDay;
    const cref = refs.company(companyId);
    const csnap = await tx.get(cref);
    const oref = day ? refs.offer(companyId, day.id) : null;
    const osnap = oref ? await tx.get(oref) : null;
    const vref = day ? refs.vote(companyId, day.id, uid) : null;
    const vsnap = vref ? await tx.get(vref) : null;
    const company = csnap.exists ? { id: companyId, ...csnap.data() } : null;
    assertCanVote({ settings: s, day, company, uid, offer: osnap?.exists ? osnap.data() : null, cardId });
    const pSnap = await tx.get(refs.profile(uid));
    if (pSnap.data()?.suspended) throw new MarketError('permission-denied', '정지된 계정입니다.');

    const offer = osnap.data();
    const tally = { ...offer.tally };
    const prev = vsnap.exists ? vsnap.data().cardId : null;
    if (prev === cardId) return { ok: true, tally, unchanged: true };
    if (prev && prev in tally) tally[prev] = Math.max(0, tally[prev] - 1);
    tally[cardId] = (tally[cardId] || 0) + 1;
    if (vsnap.exists) tx.update(vref, { cardId, updatedAt: ts() });
    else tx.create(vref, { companyId, dayId: day.id, uid, cardId, createdAt: ts(), updatedAt: ts() });
    tx.update(oref, { tally, voteCount: (offer.voteCount || 0) + (prev ? 0 : 1) });
    return { ok: true, tally, changed: !!prev };
  });
}));

// ───────────────────────── 투자자 순위 ─────────────────────────
export const getLeaderboard = onCall(handle(async (req) => {
  const uid = requireAuth(req);
  const me = await refs.profile(uid).get();
  const classroomId = req.data?.classroomId && req.auth.token?.admin ? req.data.classroomId : me.data()?.classroomId;
  if (!classroomId) return { rows: [] };
  const [profiles, holdings, companies] = await Promise.all([
    db.collection('profiles').where('classroomId', '==', classroomId).get(),
    db.collection('holdings').where('classroomId', '==', classroomId).get(),
    db.collection('companies').where('classroomId', '==', classroomId).get(),
  ]);
  const price = Object.fromEntries(companies.docs.map((d) => [d.id, d.data().currentPrice]));
  const stock = {};
  holdings.docs.forEach((h) => {
    const d = h.data();
    stock[d.userId] = (stock[d.userId] || 0) + d.quantity * (price[d.companyId] || 0);
  });
  const rows = profiles.docs
    // 학급 참여자 전원(학급에 참여한 관리자 포함). 학급 미참여 관리자는 classroomId 가 없어 애초에 조회되지 않는다
    .filter((p) => !p.data().suspended)
    .map((p) => {
      const d = p.data();
      const total = round2(d.cash + (stock[p.id] || 0));
      return {
        uid: p.id, nickname: d.nickname, isDemo: !!d.isDemo, totalAssets: total,
        returnRate: d.initialCash ? (total - d.initialCash) / d.initialCash : 0, realizedPnl: d.realizedPnl || 0,
      };
    })
    .sort((a, b) => b.totalAssets - a.totalAssets)
    .map((r, i) => ({ ...r, rank: i + 1 }));
  return { rows, at: kstParts() };
}));

// ───────────────────────── 관리자 ─────────────────────────
export const admin = onCall({ timeoutSeconds: 300 }, handle(adminAction));

// ───────────────────────── 스케줄러(5분마다, Asia/Seoul) ─────────────────────────
// 운영일 시작(00:05)·투표 마감(21:00)·개장/폐장을 처리한다. 할 일이 없으면 설정 문서 1건만 읽고 끝난다.
// 5분 간격 = 한 달 약 8,600회 실행으로 무료 사용량 안. 투표 마감 시각 이후의 투표는 castVote 가 시각으로 거부하므로
// 실행이 몇 분 늦어도 결과는 같다.
export const marketTick = onSchedule({ schedule: 'every 5 minutes', timeZone: 'Asia/Seoul', retryCount: 0, memory: '256MiB', maxInstances: 1 }, async () => {
  await ensureBootstrap();
  const done = await runScheduler(new Date());
  if (done.length) console.log('scheduler', done.join(', '));
});
