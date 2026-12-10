# POSPI 103

**Build Companies. Trade Ideas. Shape the Market.**

고등학교 진로 프로젝트용 **실시간 스타트업 모의 주식시장**입니다. 약 31명의 학생이 4~5명 창업팀으로 스타트업을 운영하면서, 7일 동안 서로의 회사 주식을 사고팔고, 매일 배정되는 경영 카드를 투표로 골라 회사를 키웁니다.

- 프론트엔드: HTML5 · CSS3 · Vanilla JavaScript · Vite · Chart.js · Lucide Icons
- 백엔드: **Firebase** — Authentication(**Google 로그인 전용**), Cloud Firestore(실시간 구독), Cloud Functions 2세대(거래·투표·관리자 처리), Cloud Scheduler(5분마다 자동 처리)
- 모든 화면은 한국어, PC와 모바일(하단 내비게이션) 지원

---

## 빠르게 둘러보기 (데모 모드)

Firebase 설정 없이 바로 실행할 수 있습니다.

```bash
npm install
npm run dev        # http://localhost:5173
```

`.env`가 비어 있으면 **로컬 데모 모드**로 실행되고, 화면 상단에 노란 배너로 표시됩니다.

- 데이터는 이 브라우저(localStorage)에만 저장됩니다. **다른 사용자와의 실시간 거래는 불가능**합니다(같은 브라우저의 다른 탭끼리만 동기화).
- 로그인 화면의 데모 계정을 눌러 바로 체험할 수 있습니다(관리자, 창업팀 학생, 투자자).
- "Google 계정으로 로그인"을 누르면 가상의 새 Google 계정으로 로그인해 첫 가입 단계(닉네임 + 초대 코드 `DEMO2026`)를 체험합니다.
- 데모의 거래·투표·스케줄 규칙은 실제 서버와 **같은 엔진 코드**(`functions/src/engine.js`)를 사용합니다.
- Firebase가 설정된 상태에서도 주소 뒤에 `?demo`를 붙이면 데모 모드로 열 수 있습니다.

---

## 실제 운영 설정 (Firebase)

### 1. Firebase 프로젝트 준비

1. [Firebase 콘솔](https://console.firebase.google.com)에서 프로젝트를 만듭니다.
2. **요금제를 Blaze(종량제)로 변경**합니다. Cloud Functions 배포와 예약 실행(Cloud Scheduler)에 필요합니다. 31명 규모는 무료 사용량 안에서 운영되도록 설정되어 있습니다(아래 "비용 줄이기" 참고). **예산 알림을 꼭 설정하세요.**
3. **Firestore Database**를 만듭니다. 위치는 `asia-northeast3 (서울)`을 권장합니다.
4. **Authentication → 로그인 방법**에서 `Google`만 사용 설정합니다(이메일/비밀번호는 꺼 둡니다). 서버도 Google 계정이 아닌 가입 요청을 거부합니다.
   로그인은 **학교 계정(@gclass.ice.go.kr)만** 허용됩니다. Google 로그인 창에 학교 도메인 힌트(`hd`)를 주고, 앱·서버 함수·보안 규칙이 각각 이메일 도메인과 인증 여부를 다시 확인합니다. 개인 Gmail로 로그인을 시도하면 바로 로그아웃되고 데이터에 접근할 수 없습니다. (도메인을 바꾸려면 `.env`의 `VITE_ALLOWED_EMAIL_DOMAIN`, `functions/.env.<프로젝트ID>`의 `ALLOWED_EMAIL_DOMAIN`, `firestore.rules`의 `allowedEmail()`을 함께 바꿉니다.)
5. **Authentication → 설정 → 승인된 도메인**에 실제 접속 주소(예: `프로젝트ID.web.app`)를 추가합니다.
6. **프로젝트 설정 → 일반 → 내 앱**에서 웹 앱을 추가하고 SDK 구성 값을 복사합니다.

### 2. 환경 변수

```bash
cp .env.example .env                                  # 웹 앱 구성 값 입력 (공개용 키)
cp functions/.env.example functions/.env.pospi-103    # ADMIN_EMAILS 에 교사 이메일 입력 (파일명 = .env.<프로젝트ID>)
```

- `.env`에는 웹용 공개 구성 값만 넣습니다. **서비스 계정 키(비공개 키)는 절대 브라우저 코드나 `.env`에 넣지 마세요.** 서버 권한은 Cloud Functions 안에서만 사용됩니다.
- `ADMIN_EMAILS`에 적힌 Google 계정으로 로그인하면 자동으로 관리자가 됩니다(초대 코드 없이 가입 가능). 예: `ADMIN_EMAILS=교사계정@gclass.ice.go.kr`
- `functions/.env.*` 파일은 `.gitignore`에 포함되어 공개 저장소에 올라가지 않습니다.

### 3. 배포

```bash
npm install -g firebase-tools
firebase login
firebase use --add            # 만든 프로젝트 선택
cd functions && npm install && cd ..
npm run deploy                # 빌드 → Hosting, Functions, Firestore 규칙·인덱스 배포
```

배포 후 `marketTick` 함수가 **5분마다** 실행되며 Asia/Seoul 기준으로 다음을 처리합니다.

| 시각 (KST) | 자동 처리 |
|---|---|
| 시작일 00:05 | 시장 개장, 1일차 시작 |
| 매일 00:05 | 새 운영일 시작, 기업별 카드 3장 무작위 배정, 일일 거래 횟수 초기화, 당일 시작 주가 기록 |
| 매일 21:00 | 투표 마감 → 집계 → 선정 카드 실행 → 지표·주가 갱신 → 결과 피드 전파 |
| 종료일 21:00 | 마지막 투표 처리 후 폐장, 최종 주가 확정 |

처리는 정해진 시각 뒤 최대 5분 안에 이루어집니다. 21:00 이후의 투표는 서버가 시각으로 거부하므로 처리가 몇 분 늦어도 결과는 같습니다. 시각은 관리자 페이지에서 바꿀 수 있고(스케줄러가 실행마다 설정을 읽음), 같은 날 작업은 문서 ID로 **중복 실행되지 않습니다**. 스케줄러가 없는 개발 환경에서는 관리자 페이지의 "수동 실행" 버튼을 사용합니다(서버에서 관리자 권한을 다시 검사).

### 비용 줄이기 (예산 1,000원 목표)

이 앱은 31명·7일 규모에서 무료 사용량 안에 들어가도록 설정되어 있습니다.

- 함수: 평소 인스턴스 0개(대기 비용 없음), 최대 2개, 메모리 256MiB. 예약 실행은 5분 간격 1개 작업(한 달 약 8,600회, 할 일이 없으면 설정 문서 1건만 읽음). Cloud Scheduler는 결제 계정당 작업 3개까지 무료입니다.
- Firestore: 가격 차트는 필요한 기간만 조회하고, 순위는 새 거래가 있을 때만 다시 계산합니다.
- 배포 이미지(Artifact Registry): `firebase deploy` 중 "이미지 정리 정책(cleanup policy)" 설정을 물으면 **Yes**(기본 1일)를 선택하세요. 오래된 이미지 보관 비용이 생기지 않습니다.

**예산 알림 설정(권장)**: [Google Cloud 콘솔 → 결제 → 예산 및 알림](https://console.cloud.google.com/billing/budgets)에서 프로젝트 `pospi-103`을 선택해 예산 1,000원, 알림 기준 50%·90%·100%로 만듭니다. 단, **예산은 알림만 보내고 결제를 자동으로 멈추지 않습니다.** 알림을 받으면 Firebase 콘솔에서 함수를 삭제하거나 요금제를 Spark로 되돌리면 과금이 멈춥니다.

### 4. 운영 순서 (교사용)

1. `ADMIN_EMAILS`의 Google 계정으로 로그인 → 관리자 메뉴가 보입니다.
2. **학급·회원** 탭에서 학급을 만들고 초대 코드를 학생에게 알려 줍니다.
3. **CSV로 학생·팀 가져오기**: `email,nickname,ticker,companyName,sector,description` 형식(email은 학생의 Google 계정). 학생이 그 계정으로 처음 로그인하면 닉네임과 창업팀이 자동 배정됩니다.
4. **기업 관리** 탭에서 기업 정보(로고 URL, 소개 등)를 다듬고 창업자를 확인한 뒤 **승인**합니다.
5. **시장 설정** 탭에서 시작일·종료일과 규칙을 확인합니다.
6. 시작일이 되면 자동 개장되며, **시장 운영** 탭에서 개장·일시 정지·재개·폐장, 투표 일시 정지, 공지, 초기화(확인 문구 입력 필요)를 할 수 있습니다.

---

## 기본 규칙 (관리자 페이지에서 변경 가능)

| 항목 | 기본값 |
|---|---|
| 화폐 단위 | 원 |
| 개인 초기 자금 | 100,000원 (1회만 지급) |
| 기업 초기 운영 자금 | 100,000원 |
| 기업 초기 주가 | 10,000원 |
| 기업 발행 주식 | 100주 (창업자 20주 거래 불가 + 거래소 물량 80주) |
| 창업자 지분 | 4명 팀 5주씩, 5명 팀 4주씩 (나머지는 앞 순서부터 1주씩) |
| 1회 거래 한도 / 하루 거래 횟수 | 50,000원(수수료 제외) / 5회 |
| 거래 수수료 | 1% |
| 주가 변동 | 거래 1회당 `min(0.5%, 거래금액/100,000 × 1%)`, 하루 시작가 대비 ±10%, 최저 10원 |
| 기본 주가 | `초기 주가 × [1 + 0.005 × (종합점수 − 50)]`, 경영 활동 후 `시장 주가 × (새 기본 주가 / 이전 기본 주가)` |
| 주가 무작위 변동 | 기본 꺼짐. 켜면 개장 중 설정한 간격(기본 10분)마다 서버가 각 기업 주가를 ±최대 폭(기본 1%) 안에서 무작위로 변동(일일 ±10%·최저가 유지, 가격 기록에 '무작위'로 남음) |
| 경영 카드 | 6종, 기업별 매일 3장(서버 난수), 같은 카드 최대 2회 실행, 투표 마감 21:00 |

> 참고: 초기 주가 10,000원·발행 100주 설정에서는 1회 최대 5주(50,000원)까지 살 수 있고, 기업당 거래 가능한 물량은 80주입니다.

---

## 로그인

- **Google 계정 로그인만** 제공합니다. 처음 로그인한 학생은 닉네임과 학급 초대 코드를 한 번 입력하면 가입이 끝나고 초기 자금이 지급됩니다.
- **로그인 상태 유지**를 체크하면 브라우저를 닫아도 로그인이 유지되고, 해제하면 탭을 닫을 때 로그아웃됩니다(공용 컴퓨터용).
- 팝업이 막히는 환경(일부 모바일 인앱 브라우저)에서는 자동으로 리디렉션 방식으로 로그인합니다.

## 보안과 동시성

- **클라이언트는 Firestore에 아무것도 직접 쓰지 못합니다**(`firestore.rules`의 기본 규칙이 모든 쓰기를 거부). 잔액·보유 주식·주가·거래 기록·카드·투표·경영 결과는 모두 Cloud Functions가 검증 후 기록합니다.
- 거래(`placeTrade`)는 하나의 **Firestore 트랜잭션** 안에서 명세의 12단계(인증 → 시장 개장 → 기업 확인 → 잔액·보유량 → 거래 횟수 → 가격·수수료 → 현금·주식 변경 → 거래 기록 → 주가 변동 → 새 주가 → 주가 기록 → 결과 반환)를 원자적으로 처리합니다. 같은 기업에 동시 주문이 오면 트랜잭션이 직렬화·재시도되어 잔액·물량·주가가 충돌하지 않습니다.
- 공급량 불변식 `창업자 지분 + 투자자 보유 + 거래소 잔여 = 발행 주식`을 매 거래마다 서버에서 검사합니다.
- 모든 서버 함수와 보안 규칙은 **인증된 학교 계정(@gclass.ice.go.kr)**인지 다시 확인합니다.
- 관리자 권한은 **커스텀 클레임 + DB 역할을 모두 확인**합니다. 학생이 자기 역할을 바꿀 수 없습니다.
- 초기 자금은 `ledger/grant_{uid}` 문서를 `create`로만 써서 중복 지급이 불가능합니다.
- 이메일은 본인과 관리자만 읽을 수 있고, 다른 학생에게는 닉네임·총자산·수익률·순위만 공개됩니다.
- 학급별로 데이터가 분리되어 **예시(데모) 학급의 데이터와 계정은 실제 학급의 거래·순위에 섞이지 않습니다.**
- 모든 관리자 작업은 `adminLogs`에 기록됩니다.

## 실시간 동기화

Firestore `onSnapshot`으로 시장 설정, 기업, 내 프로필·보유 주식, 거래, 피드, 오늘의 카드·투표를 구독합니다. 연결이 끊기면 상단에 "재연결 중"과 경고 배너가 표시되고, 다시 연결되면 화면이 서버 데이터를 재조회합니다. 페이지를 떠나면 구독을 해제합니다. 투자자 순위는 서버 함수(`getLeaderboard`)가 계산하며 새 거래가 들어오면 자동으로 다시 불러옵니다.

## 데이터 구조 (명세 테이블 → Firestore 컬렉션)

| 명세 | Firestore | 비고 |
|---|---|---|
| classrooms / classroom_members | `classrooms`, `classrooms/{id}/members` | 초대 코드, 활성 여부, 예시 데이터 여부 |
| profiles | `profiles`(비공개), `publicProfiles`(닉네임) | 현금·역할·거래 횟수 |
| companies / company_members / company_metrics | `companies` | 창업자 목록·지분, 6개 지표, 카드 사용 횟수 |
| holdings | `holdings/{uid}_{companyId}` | |
| trades | `trades` | 수정·삭제 불가(규칙) |
| stock_ticks | `ticks` | 가격이 바뀔 때마다 기록, 차트 원본 |
| wallet_ledger | `ledger` | |
| management_cards | `cards` | 비용·효과 변경 가능 |
| daily_card_offers | `offers/{companyId}_{date}` | 하루 1회 배정(문서 ID로 보장), 투표 집계 포함 |
| card_votes | `votes/{companyId}_{date}_{uid}` | 1인 1표, 마감 전 변경 |
| company_actions | `actions/{companyId}_{date}` | 기업별 하루 1회 실행 |
| market_settings / market_days | `settings/market`, `days/{date}` | |
| company_daily_stats | `dailyStats/{companyId}_{date}` | 시가·종가·고가·저가·거래량 |
| market_events / admin_logs | `events`, `adminLogs` | |

## 폴더 구조

```
├── index.html, vite.config.js, .env.example
├── src/
│   ├── main.js                 # 라우터, 앱 셸
│   ├── pages/                  # login, dashboard, exchange, company, management, portfolio, ranking, feed, admin
│   ├── components/             # sidebar, header, stock-card, stock-chart, management-card, vote-panel, trade-modal, notification, icons
│   ├── services/               # backend(모드 선택), firebase-backend, demo-backend, realtime(상태·구독)
│   ├── styles/                 # main, dashboard, exchange, management, responsive
│   └── utils/                  # calculations, format, validation
├── functions/src/
│   ├── engine.js               # 거래·주가·카드·투표·스케줄 규칙(순수 함수, 프론트 데모와 공유)
│   ├── index.js                # registerProfile, placeTrade, castVote, getLeaderboard, admin, marketTick
│   ├── market.js               # 운영일 시작, 투표 마감·실행, 개장/폐장
│   └── admin.js                # 관리자 작업
├── firestore.rules, firestore.indexes.json, firebase.json
├── scripts/seed-emulator.js    # 에뮬레이터 예시 데이터
└── tests/                      # 엔진·데모 시나리오 테스트, tests/emulator 통합 테스트
```

## 테스트

```bash
npm test                 # 엔진 단위 테스트 + 데모 시나리오 + 재연결 처리 (Node 22)
npm run test:emulator    # Firebase 에뮬레이터 통합 테스트 (firebase-tools, Java 11+ 필요)
```

통합 테스트는 실제 Cloud Functions와 Firestore 트랜잭션·보안 규칙으로 다음을 확인합니다.

1. 두 사용자가 같은 기업 주식을 동시에 매수 (물량·잔액·체결가 연쇄 검증)
2. 잔액 부족 · 3. 보유 수량 초과 매도 · 4. 하루 거래 횟수 초과(새 운영일 초기화 포함) · 5. 자기 회사 주식 매수
6. 비창업자 투표 · 7. 중복 투표와 변경 · 8. 마감 후 투표 · 9. 다시 열어도 카드 고정
10. 최대 사용 카드 제외 · 11. 운영 자금 부족(카드 제외, 실행 거부) · 12. 폐장 후 거래
13. 연결 끊김·재연결(`tests/realtime.test.js`) · 14. 경영 결과 중복 실행 방지
그 외 초대 코드 검증, 초기 자금 중복 지급 방지, 관리자 권한, 보안 규칙(직접 쓰기·타인 정보 읽기 차단)

로컬 에뮬레이터로 앱 전체를 실행하려면 `.env`에 `VITE_USE_EMULATORS=true`, 아무 `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID=demo-startup-exchange`를 넣고, `functions/.env.local`에 `ADMIN_EMAILS=admin@gclass.ice.go.kr`을 넣은 뒤 `npm run emulators`, `npm run seed:emulator`, `npm run dev`를 차례로 실행합니다. 에뮬레이터의 Google 로그인 창에서 `student1@gclass.ice.go.kr` 같은 이메일로 계정을 추가하면 예시 명단대로 창업팀이 배정됩니다. (통합 테스트는 에뮬레이터에서만 이메일 계정을 사용합니다.)
