# 율곡관 스마트 세탁실

300명 이상이 거주하는 기숙사에서 삼성 세탁기·건조기의 **작동 상태와 기기가 보고한 남은 시간**을 확인하기 위한 읽기 전용 웹 프로토타입입니다. 원격 제어 기능은 없습니다.

## 현재 구현과 확인 범위

- 세탁기 5대·건조기 5대의 대시보드 UI와 시각적 잔여 시간 표시
- 토큰 계정의 세탁기·건조기를 자동으로 찾아 SmartThings 기기 이름의 번호(예: "Dryer 3")로 번호를 매기고 동시에 조회하는 서버 연결 경로 (실제 건조기 1대로 확인)
- PowerShell에서 실제 SmartThings API로 작동 상태·남은 시간·진행률을 받아오는 데 성공
- 서버가 10초마다 직접 조회하고, 대시보드는 서버의 최신 값만 읽음 (Live / Offline 표시)
- 상태 변화를 SQLite에 기록하고, 대시보드의 기기별 자세히 보기 창에서 사용 기록(시작·일시정지·연장·중간 정지·완료)을 확인
- 관리자 페이지(`/admin`)에서 구역별 세탁기·건조기 추가·삭제·이름 변경, SmartThings 기기 연결, 점검 중 표시
- 실제 데이터가 없으면 미연동·확인 불가로 표시하고, 예시 데이터는 별도로 구분
- 관리자 로그인(암호화 쿠키, 5회 실패 시 잠금), 토큰 만료 1시간 전 배너, 만료·권한 오류·요청 제한 처리

웹사이트에서 실제 토큰을 입력한 뒤 정상 동작하는지에 대한 최종 확인은 소유자가 수행해야 합니다. 실제 세탁기 응답 확인, 장기 OAuth 갱신, 학생 전체에게 제공할 공유 운영 구조는 아직 구현되지 않았습니다. 조회 간격을 줄여도 세탁기 자체의 보고 주기가 더 빨라지는 것은 아닙니다.

## 구성

로컬 컴퓨터에서 실행하는 Next.js(App Router) + TypeScript 프로젝트입니다. 화면과 API가 한 앱에 있으며 별도 서버가 필요 없습니다.

기존 Sites **버전 6**(원본 커밋 `d87a1679c26a5d1fe3cc1aff72073d3114b1ebda`)에서 가져와 다시 구성했습니다. 이 저장소는 기존 웹사이트(https://sinsa-smart-laundry.yeeuni0276.chatgpt.site/)에 배포되지 않으며, 기존 사이트는 이 변경의 영향을 받지 않습니다.

## 로컬 실행

Node.js **22.13 이상**이 필요합니다 (내장 `node:sqlite` 사용).

```sh
npm install
npm run gen-key > .env.local   # 암호화 키 생성 (최초 1회)
# .env.local에 LAUNDRY_ADMIN_USER, LAUNDRY_ADMIN_PASSWORD 추가
npm run dev                    # http://localhost:3000
```

- 대시보드에서 관리자로 로그인한 뒤 SmartThings 계정 창의 "계정 추가"로 Samsung 계정에 로그인합니다. 서버에 `LAUNDRY_ST_CLIENT_ID`/`LAUNDRY_ST_CLIENT_SECRET`이 있어야 합니다. 토큰을 직접 붙여 넣는 방식은 없어졌습니다.
- `.env.local`에 키가 없으면 임시 키를 사용하므로 서버를 재시작하면 토큰을 다시 연결해야 합니다.
- 운영 빌드: `npm run build && npm start`
- 검사: `npm test`, `npm run lint` (oxlint), `npm run format:check` (oxfmt), `npm run typecheck` (TypeScript 7)
- 서식 맞추기: `npm run format`

## 완료 알림 (Web Push)

작동 중인 기기의 자세히 보기 창에서 **이 기기 끝나면 알림**을 누르면, 그 기기가 끝나 대기 상태가 될 때 알림이 옵니다. 기다리는 동안 남은 시간이 늘어나면(무게 감지, 헹굼 추가 등) 그때마다 "+N분" 알림도 옵니다. 알림을 신청한 기기 카드에는 종 모양이 표시되고, 같은 버튼으로 취소할 수 있습니다. 신청은 기록 DB(`push_subscriptions`)에 저장되어 서버를 재시작해도 남고, 알림을 보낸 뒤나 24시간이 지나면 지워집니다. 로그인은 필요 없습니다.

### 설정

```sh
npm run gen-vapid >> .env.local   # VAPID 키 한 쌍 생성 (최초 1회)
```

| 변수                        | 설명                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `LAUNDRY_VAPID_PUBLIC_KEY`  | 공개 키. 브라우저가 구독할 때 사용합니다.                                                                                         |
| `LAUNDRY_VAPID_PRIVATE_KEY` | 개인 키. **절대 커밋하지 마세요.** 키를 바꾸면 기존 신청은 모두 무효가 됩니다.                                                    |
| `LAUNDRY_VAPID_SUBJECT`     | 푸시 서비스가 연락할 주소(`mailto:you@example.com` 또는 `https://사이트`). 비우면 `https://` + `LAUNDRY_ALLOWED_HOSTS`의 첫 주소. |

키가 없거나 형식이 맞지 않으면 알림 기능은 꺼지고 버튼도 나타나지 않습니다. 키를 바꾼 뒤에는 서버를 재시작하세요.

### HTTPS 배포 (Linux)

휴대폰 브라우저는 HTTPS 사이트에서만 알림을 허용합니다(이 컴퓨터의 `localhost`는 예외라 개발 중 시험은 가능). 앱은 `localhost`에서만 듣기 때문에 같은 Linux 컴퓨터에서 Caddy·nginx·`tailscale serve` 같은 HTTPS 리버스 프록시를 앞에 둡니다.

1. `.env.local`에 `LAUNDRY_ALLOWED_HOSTS=laundry.example.com`처럼 사이트 주소를 넣습니다. 없으면 API가 403으로 거절합니다.
2. 프록시가 `X-Forwarded-Proto: https`를 붙여 `http://localhost:3000`으로 넘기게 합니다. 예: Caddy는 `laundry.example.com { reverse_proxy localhost:3000 }` 한 줄이면 됩니다.
3. `npm run build && npm start`로 실행합니다. `/sw.js`(서비스 워커)는 캐시되지 않도록 설정되어 있습니다.
4. 링크를 공유할 때 미리보기 이미지(`app/opengraph-image.png`)는 절대 주소가 필요합니다. `LAUNDRY_PUBLIC_URL=https://laundry.example.com`으로 정하거나, 비우면 `https://` + `LAUNDRY_ALLOWED_HOSTS`의 첫 주소를 씁니다. 빌드할 때 읽으므로 바꾼 뒤 다시 빌드하세요.

### 휴대폰별 안내

- **Android (Chrome, Samsung 인터넷 등)**: 사이트에서 바로 버튼을 누르고 알림을 허용하면 됩니다.
- **iPhone·iPad**: iOS/iPadOS **16.4 이상**에서, Safari의 공유 버튼 → **홈 화면에 추가**로 설치한 뒤 **홈 화면 아이콘으로 열어야** 알림을 받을 수 있습니다. Safari 탭에서는 버튼 대신 이 안내가 보입니다. 설치에 쓰는 앱 정보는 `app/manifest.ts`에 있습니다.
- 알림을 거부했다면 브라우저(또는 iPhone 설정 → 알림)에서 이 사이트의 알림을 다시 허용해야 합니다.

## 서버 배포 (Docker)

`compose.yaml`은 앱과 Caddy(HTTPS)를 함께 실행합니다. Caddy가 80·443 포트에서 Let's Encrypt 인증서를 자동으로 받아 앱으로 넘깁니다. 사용 기록 DB는 Docker 볼륨 `laundry-data`에 남습니다.

### 자동 배포 (GitHub Actions)

`main`에 push하면 `.github/workflows/deploy.yml`이 다음을 차례로 실행합니다. Pull request에서는 검사만 합니다.

1. **검사**: lint, 서식, 타입 검사, 테스트. 하나라도 실패하면 배포하지 않습니다.
2. **빌드**: GitHub의 ARM 러너에서 이미지를 만들어 `ghcr.io/johncakes/dorm_washing_machine_timer:<커밋>`으로 올립니다. 서버는 빌드하지 않습니다.
3. **배포**: 배포 전용 SSH 키로 서버에 접속합니다. 이 키는 `tools/server-deploy.sh`만 실행할 수 있습니다. 스크립트가 해당 커밋을 checkout하고 이미지를 받아 다시 시작한 뒤, 앱이 응답하는지 확인합니다. 앱은 이미지 안에 있으므로 서버의 checkout에는 `compose.yaml`, `Caddyfile`, `tools/server-deploy.sh`만 남깁니다(sparse checkout).

필요한 저장소 설정:

| 이름                 | 종류     | 값                                                                   |
| -------------------- | -------- | -------------------------------------------------------------------- |
| `DEPLOY_SSH_KEY`     | Secret   | 배포 전용 SSH 개인 키                                                |
| `DEPLOY_KNOWN_HOSTS` | Variable | 서버의 호스트 키(`known_hosts` 형식)                                 |
| `DEPLOY_TARGET`      | Variable | `사용자@서버주소`                                                    |
| `LAUNDRY_PUBLIC_URL` | Variable | 사이트 주소(링크 미리보기용, 빌드할 때 읽음)                         |
| `UMAMI_WEBSITE_ID`   | Variable | Umami Cloud 웹사이트 ID(사용 통계, 빌드할 때 읽음, 비우면 통계 없음) |

ghcr.io 패키지는 서버가 로그인 없이 받을 수 있도록 공개(Public)로 둡니다. 비밀 값은 이미지에 들어가지 않고 서버의 `.env`에만 있습니다.

### 서버 준비 (최초 1회)

1. 서버 방화벽(클라우드 보안 규칙과 서버 `iptables` 모두)에서 TCP 80·443을 엽니다.
2. 사이트 주소(예: DuckDNS 이름)가 서버 공인 IP를 가리키게 합니다.
3. `/srv/laundry`를 이 저장소의 git checkout으로 만들고, 그 안에 `.env`를 만들어 `chmod 600`으로 보호합니다. `.env.example`의 값에 더해 `SITE_HOST=사이트주소`를 넣습니다. `LAUNDRY_ALLOWED_HOSTS`와 `LAUNDRY_PUBLIC_URL`은 `SITE_HOST`에서 자동으로 정해집니다. 키는 개발용과 따로 새로 만드세요. `IMAGE_TAG`는 배포 스크립트가 채웁니다.
4. 배포 키의 공개 키를 서버의 `~/.ssh/authorized_keys`에 `command="/srv/laundry/tools/server-deploy.sh",restrict ssh-ed25519 …` 형식으로 넣습니다.

### 직접 배포·되돌리기

- GitHub Actions를 쓸 수 없을 때: `tools/deploy.sh [커밋]`. 서버에서 직접 빌드하므로 몇 분 걸리고 CPU를 많이 씁니다. 서버에는 소스가 없어 Docker가 GitHub에서 해당 커밋을 받아 빌드하므로, 커밋은 GitHub에 올라가 있어야 합니다.
- 이전 버전으로 되돌리기: `ssh oci /srv/laundry/tools/server-deploy.sh <이전 커밋 전체 해시>`. 서버는 최근 이미지 5개를 보관하고, 없으면 ghcr.io에서 다시 받습니다.
- 이 컴퓨터의 사용 기록을 서버로 옮기기: `tools/import-db.sh`. 서버의 기존 DB는 볼륨 안에 `laundry.db.before-import-<시각>`으로 남습니다. 토큰과 알림 신청은 옮기지 않으므로, 옮긴 뒤 `/admin`에서 토큰을 다시 연결합니다.

사이트 주소를 바꾸면 기존 알림 신청이 모두 무효가 되므로, 공개하기 전에 주소를 정하세요.

## 주요 파일

| 경로                                                    | 역할                                                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `app/page.tsx`, `app/admin/page.tsx`, `app/globals.css` | 대시보드, 관리자 페이지, 스타일                                                                                               |
| `app/api/laundry/live/route.ts`                         | 서버의 최신 조회 결과 (로그인 불필요)                                                                                         |
| `app/api/admin/*/route.ts`                              | 관리자 로그인·로그아웃, 토큰 연결, 기기 목록 편집                                                                             |
| `components/`                                           | 대시보드 UI (`LaundryDashboard`), 관리자 UI (`admin/`)                                                                        |
| `hooks/useLiveBoard.ts`                                 | 10초마다 서버의 최신 값 조회                                                                                                  |
| `lib/laundry/`                                          | 브라우저·서버 공용 타입, 표시 문구, API 클라이언트                                                                            |
| `lib/server/`                                           | 삼성 API 조회(`smartthings`), 서버 조회(`poller`), 기록(`db`, `recorder`, `cycles`), 관리자 인증(`admin`), 요청 검사(`guard`) |
| `app/api/laundry/push/route.ts`                         | 알림 공개 키, 알림 신청·취소·목록 (로그인 불필요)                                                                             |
| `lib/server/push.ts`, `public/sw.js`, `app/manifest.ts` | 알림 신청 저장·완료 시 발송, 서비스 워커, 홈 화면 설치 정보                                                                   |
| `instrumentation.ts`                                    | 서버 시작 시 조회 시작                                                                                                        |
| `tests/`                                                | Vitest 테스트 (모의 삼성 응답 사용)                                                                                           |
| `LIVE-CONNECTION.md`                                    | 연결 구조 및 운영상 제약                                                                                                      |

## 보안 및 주의할 점

- **이 서버는 본인 컴퓨터나 tailnet 안에서만 쓰는 용도입니다.** API는 `localhost`·`127.0.0.1`·`[::1]`과 `LAUNDRY_ALLOWED_HOSTS`에 적은 주소로 온 요청에만 응답합니다.
- 대시보드는 누구나 볼 수 있고, 토큰과 기기 설정은 관리자 로그인 뒤에만 보입니다. 관리자 계정은 `.env.local`에 두며, 다른 사람이 접속할 수 있게 되기 전에 강한 비밀번호로 바꾸세요.
- SmartThings PAT는 관리자 페이지에서 입력합니다. 서버는 이를 AES-GCM으로 암호화해 기록 DB(`data/laundry.db`, Git 제외)에 저장하고, 응답에 다시 내보내지 않습니다.
- 실제 PAT, `LAUNDRY_SESSION_KEY`, 관리자 비밀번호는 Git에서 제외된 `.env.local`에만 두고 커밋하지 마세요.

## 다음 개발 작업

1. 소유자의 실제 PAT로 기존 비공개 사이트 연결 확인
2. 기숙사 공식 기기 소유·관리 계정 및 삼성 기관 API 이용 조건 확인
3. 정식 OAuth 등록, 자동 갱신 및 안전한 장기 자격 증명 저장
4. 기기 목록 설정화, 데이터 갱신 시각·오프라인 상태 검증, 운영 계정과 인수인계 정리

세탁물 회수 여부나 고장 원인을 추정하는 기능은 구현하지 않았습니다. 기존 타사 라이선스 파일은 보존했으며, 프로젝트 전체의 공개 라이선스는 별도로 정하지 않았습니다.
