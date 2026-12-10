/**
 * 서버 측 시장 운영 작업: 운영일 시작, 투표 마감·경영 활동 실행, 시장 개장/폐장.
 * 모든 작업은 문서 ID로 멱등성을 보장한다(같은 날 두 번 실행해도 결과가 같다).
 */
import { randomInt } from 'node:crypto';
import { db, refs, FieldValue, getSettings, getCards, addEvent, addAdminLog } from './common.js';
import {
  pickOffers, tallyVotes, decideWinner, applyCard, dayNumber, kstParts, addDays, planSchedule, METRIC_LABELS,
  randomMove, randomMoveDue,
} from './engine.js';

const ts = () => FieldValue.serverTimestamp();

/** 운영일 시작(매일 00:05 KST). 이미 시작된 날이면 남은 기업만 처리한다. */
export async function openDay(date, actor = 'system') {
  const settings = await getSettings();
  // 이전 운영일 투표가 남아 있으면 먼저 처리
  const prev = settings.currentDay;
  if (prev && prev.date < date && !prev.voteProcessedAt) await closeVoting(prev.date, actor);

  const created = await db.runTransaction(async (tx) => {
    const s = await getSettings(tx);
    const dref = refs.day(date);
    const dsnap = await tx.get(dref);
    if (dsnap.exists) return false;
    if (s.currentDay && s.currentDay.date > date) throw new Error('이미 더 늦은 운영일이 시작되었습니다.');
    const num = dayNumber(s, date);
    tx.set(dref, { date, dayNumber: num, openedAt: ts(), voteClosedAt: null, voteProcessedAt: null });
    tx.update(refs.settings(), {
      currentDay: { id: date, date, dayNumber: num, voteClosedAt: null, voteProcessedAt: null },
      updatedAt: ts(),
    });
    addEvent(tx, { type: 'market', message: `${num}일차 운영이 시작되었습니다. 오늘의 경영 카드가 배정되었습니다.`, payload: { date } });
    return true;
  });

  const companies = await db.collection('companies').where('status', 'in', ['approved', 'halted']).get();
  const cards = await getCards();
  let offered = 0;
  for (const c of companies.docs) {
    const done = await db.runTransaction(async (tx) => {
      const oref = refs.offer(c.id, date);
      const [osnap, csnap] = await Promise.all([tx.get(oref), tx.get(c.ref)]);
      if (osnap.exists || !csnap.exists) return false;
      const company = { id: c.id, ...csnap.data() };
      const s = await getSettings(tx);
      const offerCards = company.status === 'approved'
        ? pickOffers({ cards, cardUses: company.cardUses, capital: company.capital, settings: s, randomInt })
        : [];
      tx.set(oref, {
        companyId: c.id, classroomId: company.classroomId, dayId: date, cards: offerCards,
        tally: Object.fromEntries(offerCards.map((id) => [id, 0])), voteCount: 0, createdAt: ts(),
      });
      tx.update(c.ref, {
        dayOpenPrice: company.currentPrice, volumeToday: 0, amountToday: 0, tradesToday: 0, updatedAt: ts(),
      });
      tx.set(refs.dailyStats(c.id, date), {
        companyId: c.id, classroomId: company.classroomId, dayId: date,
        openPrice: company.currentPrice, closePrice: company.currentPrice,
        highPrice: company.currentPrice, lowPrice: company.currentPrice,
        volume: 0, amount: 0, tradeCount: 0,
      });
      tx.set(db.collection('ticks').doc(), {
        companyId: c.id, classroomId: company.classroomId, price: company.currentPrice, reason: 'open', createdAt: ts(),
      });
      return true;
    });
    if (done) offered += 1;
  }
  if (created) await addAdminLog(null, actor, 'open_day', { date, offered });
  return { date, created, offered };
}

/** 투표 마감(매일 21:00 KST) → 집계 → 선정 카드 실행 */
export async function closeVoting(date, actor = 'system') {
  // 1) 마감 표시를 먼저 기록해 이후 투표를 막는다.
  await db.runTransaction(async (tx) => {
    const s = await getSettings(tx);
    const dref = refs.day(date);
    const d = await tx.get(dref);
    if (!d.exists) throw new Error(`${date} 운영일이 없습니다.`);
    if (!d.data().voteClosedAt) tx.update(dref, { voteClosedAt: ts() });
    if (s.currentDay?.id === date && !s.currentDay.voteClosedAt) {
      tx.update(refs.settings(), { 'currentDay.voteClosedAt': new Date().toISOString() });
    }
  });

  const cards = await getCards();
  const byId = Object.fromEntries(cards.map((c) => [c.id, c]));
  const offers = await db.collection('offers').where('dayId', '==', date).get();
  let executed = 0;
  for (const o of offers.docs) {
    const r = await db.runTransaction(async (tx) => {
      const aref = refs.action(o.data().companyId, date);
      const asnap = await tx.get(aref);
      if (asnap.exists) return null; // 이미 처리됨(중복 실행 방지)
      const companyId = o.data().companyId;
      const cref = refs.company(companyId);
      const sref = refs.dailyStats(companyId, date);
      const [csnap, osnap, vsnap, st] = await Promise.all([
        tx.get(cref),
        tx.get(o.ref),
        tx.get(db.collection('votes').where('companyId', '==', companyId).where('dayId', '==', date)),
        tx.get(sref),
      ]);
      if (!csnap.exists) return null;
      const s = await getSettings(tx);
      const company = { id: companyId, ...csnap.data() };
      const offer = osnap.data();
      const founderSet = new Set(company.founderUids || []);
      const votes = {};
      vsnap.docs.forEach((v) => { if (founderSet.has(v.data().uid)) votes[v.data().uid] = v.data().cardId; });
      const tally = tallyVotes(votes, offer.cards);

      let status;
      let applied = null;
      let card = null;
      if (offer.cards.length === 0) status = 'skipped_no_offers';
      else {
        const decision = decideWinner({ tally, cards: offer.cards.map((id) => byId[id]).filter(Boolean) });
        status = decision.status;
        if (decision.status === 'executed') {
          card = byId[decision.cardId];
          applied = applyCard({ company, card, settings: s });
          status = applied.status;
        }
      }

      const action = {
        companyId, classroomId: company.classroomId, dayId: date, status, tally,
        cardId: applied?.action?.cardId ?? null, cardName: applied?.action?.cardName ?? null,
        cost: applied?.action?.cost ?? 0, metric: applied?.action?.metric ?? null, effect: applied?.action?.effect ?? 0,
        scoreBefore: applied?.action?.scoreBefore ?? company.compositeScore,
        scoreAfter: applied?.action?.scoreAfter ?? company.compositeScore,
        priceBefore: applied?.action?.priceBefore ?? company.currentPrice,
        priceAfter: applied?.action?.priceAfter ?? company.currentPrice,
        createdAt: ts(),
      };
      tx.create(aref, action);
      tx.update(o.ref, { tally, finalCardId: action.cardId, status });
      if (status === 'executed') {
        tx.update(cref, { ...applied.company, updatedAt: ts() });
        tx.set(db.collection('ticks').doc(), {
          companyId, classroomId: company.classroomId, price: applied.company.currentPrice, reason: 'action', createdAt: ts(),
        });
        if (st.exists) {
          const p = applied.company.currentPrice;
          tx.update(sref, {
            closePrice: p, highPrice: Math.max(st.data().highPrice, p), lowPrice: Math.min(st.data().lowPrice, p),
          });
        }
        addEvent(tx, {
          classroomId: company.classroomId, companyId, type: 'action',
          message: `${company.name}이(가) '${card.name}'을(를) 실행했습니다. ${METRIC_LABELS[card.metric]} +${card.effect}`,
          payload: action,
        });
      } else {
        const why = { skipped_tie: '투표 동률(같은 비용)로', skipped_no_votes: '투표가 없어', skipped_funds: '운영 자금이 부족해', skipped_no_offers: '선택 가능한 카드가 없어' }[status];
        addEvent(tx, { classroomId: company.classroomId, companyId, type: 'action', message: `${company.name}은(는) ${why} 오늘 경영 활동을 실행하지 않았습니다.`, payload: { status } });
      }
      return status;
    });
    if (r === 'executed') executed += 1;
  }

  await db.runTransaction(async (tx) => {
    const s = await getSettings(tx);
    tx.update(refs.day(date), { voteProcessedAt: ts() });
    if (s.currentDay?.id === date) tx.update(refs.settings(), { 'currentDay.voteProcessedAt': new Date().toISOString() });
  });
  await addAdminLog(null, actor, 'close_voting', { date, executed });
  return { date, executed, companies: offers.size };
}

export async function setMarketStatus(status, actor = 'system') {
  const now = kstParts();
  if (status === 'closed') {
    const s = await getSettings();
    if (s.currentDay && !s.currentDay.voteProcessedAt) await closeVoting(s.currentDay.date, actor);
  }
  await db.runTransaction(async (tx) => {
    const s = await getSettings(tx);
    if (s.status === status) return;
    if (s.status === 'closed' && status !== 'closed') {
      // 폐장 후 재개장은 허용하되 로그를 남긴다.
    }
    tx.update(refs.settings(), { status, updatedAt: ts() });
    const msg = { open: '시장이 개장되었습니다.', paused: '시장이 일시 정지되었습니다.', closed: '시장이 폐장되었습니다. 최종 주가가 확정되었습니다.' }[status] || `시장 상태: ${status}`;
    addEvent(tx, { type: 'market', message: msg, payload: { status, at: now } });
    addAdminLog(tx, actor, 'set_market_status', { from: s.status, to: status });
  });
  if (status === 'open') {
    const s = await getSettings();
    if (!s.currentDay || s.currentDay.date < now.date) await openDay(now.date, actor);
  }
}

/** 매분 실행되는 스케줄러 본체 */
export async function runScheduler(now = new Date()) {
  const s = await getSettings();
  const plan = planSchedule({ settings: s, now, latestDay: s.currentDay });
  const done = [];
  if (plan.closeVoteDay) { await closeVoting(plan.closeVoteDay); done.push(`closeVoting:${plan.closeVoteDay}`); }
  if (plan.closeMarket) { await setMarketStatus('closed'); done.push('closeMarket'); return done; }
  if (plan.openMarket) { await setMarketStatus('open'); done.push('openMarket'); }
  else if (plan.openDay) { await openDay(plan.openDay); done.push(`openDay:${plan.openDay}`); }
  return done;
}

/**
 * 관리자가 켠 경우, 개장 중인 상장 기업의 주가를 무작위로 변동한다(예약 실행에서 호출).
 * 기업별 트랜잭션이라 같은 시각의 매수·매도와 충돌하지 않는다. 가격 기록(ticks)에 reason 'random'으로 남는다.
 */
export async function runRandomMoves(now = new Date()) {
  const s = await getSettings();
  const lastMs = s.lastRandomAt?.toMillis ? s.lastRandomAt.toMillis() : 0;
  if (!randomMoveDue({ settings: s, nowMs: now.getTime(), lastMs })) return 0;
  await refs.settings().update({ lastRandomAt: now });
  const companies = await db.collection('companies').where('status', '==', 'approved').get();
  let moved = 0;
  for (const d of companies.docs) {
    const changed = await db.runTransaction(async (tx) => {
      const csnap = await tx.get(d.ref);
      const sref = refs.dailyStats(d.id, s.currentDay.id);
      const stsnap = await tx.get(sref);
      const c = csnap.data();
      if (!c || c.status !== 'approved') return false;
      const { priceAfter } = randomMove({ company: c, settings: s, rand: randomInt(1000000) / 1000000 });
      if (priceAfter === c.currentPrice) return false;
      tx.update(d.ref, { currentPrice: priceAfter, updatedAt: ts() });
      tx.set(db.collection('ticks').doc(), { companyId: d.id, classroomId: c.classroomId, price: priceAfter, reason: 'random', createdAt: ts() });
      if (stsnap.exists) {
        const st = stsnap.data();
        tx.update(sref, { closePrice: priceAfter, highPrice: Math.max(st.highPrice, priceAfter), lowPrice: Math.min(st.lowPrice, priceAfter) });
      }
      return true;
    });
    if (changed) moved += 1;
  }
  return moved;
}

export { addDays };
