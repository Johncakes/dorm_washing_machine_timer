# 율곡관 스마트 세탁실

300명 이상이 거주하는 기숙사에서 삼성 세탁기·건조기의 **작동 상태와 기기가 보고한 남은 시간**을 확인하기 위한 읽기 전용 웹 프로토타입입니다. 원격 제어 기능은 없습니다.

## 현재 구현과 확인 범위

- 세탁기 5대·건조기 5대의 대시보드 UI와 시각적 잔여 시간 표시
- 토큰 계정의 세탁기·건조기를 자동으로 찾아 SmartThings 기기 이름의 번호(예: "Dryer 3")로 번호를 매기고 동시에 조회하는 서버 연결 경로 (실제 건조기 1대로 확인)
- PowerShell에서 실제 SmartThings API로 작동 상태·남은 시간·진행률을 받아오는 데 성공
- 서버가 10초마다 직접 조회하고, 대시보드는 서버의 최신 값만 읽음 (Live / Offline 표시)
- 상태 변화를 SQLite에 기록하고, 관리자 페이지(`/admin`)에서 기기별 사용 기록(시작·일시정지·연장·중간 정지·완료)을 확인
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

- `/admin`에 로그인해 SmartThings 토큰을 연결합니다. 토큰은 24시간마다 새로 연결해야 합니다.
- `.env.local`에 키가 없으면 임시 키를 사용하므로 서버를 재시작하면 토큰을 다시 연결해야 합니다.
- 운영 빌드: `npm run build && npm start`
- 검사: `npm test`, `npm run lint` (oxlint), `npm run format:check` (oxfmt), `npm run typecheck` (TypeScript 7)
- 서식 맞추기: `npm run format`

## 주요 파일

| 경로                                                    | 역할                                                                                                                          |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `app/page.tsx`, `app/admin/page.tsx`, `app/globals.css` | 대시보드, 관리자 페이지, 스타일                                                                                               |
| `app/api/laundry/live/route.ts`                         | 서버의 최신 조회 결과 (로그인 불필요)                                                                                         |
| `app/api/admin/*/route.ts`                              | 관리자 로그인·로그아웃, 토큰 연결, 사용 기록                                                                                  |
| `components/`                                           | 대시보드 UI (`LaundryDashboard`), 관리자 UI (`admin/`)                                                                        |
| `hooks/useLiveBoard.ts`                                 | 10초마다 서버의 최신 값 조회                                                                                                  |
| `lib/laundry/`                                          | 브라우저·서버 공용 타입, 표시 문구, API 클라이언트                                                                            |
| `lib/server/`                                           | 삼성 API 조회(`smartthings`), 서버 조회(`poller`), 기록(`db`, `recorder`, `cycles`), 관리자 인증(`admin`), 요청 검사(`guard`) |
| `instrumentation.ts`                                    | 서버 시작 시 조회 시작                                                                                                        |
| `tests/`                                                | Vitest 테스트 (모의 삼성 응답 사용)                                                                                           |
| `LIVE-CONNECTION.md`                                    | 연결 구조 및 운영상 제약                                                                                                      |

## 보안 및 주의할 점

- **이 서버는 본인 컴퓨터나 tailnet 안에서만 쓰는 용도입니다.** API는 `localhost`·`127.0.0.1`·`[::1]`과 `LAUNDRY_ALLOWED_HOSTS`에 적은 주소로 온 요청에만 응답합니다.
- 대시보드는 누구나 볼 수 있고, 토큰과 사용 기록은 관리자 로그인 뒤에만 보입니다. 관리자 계정은 `.env.local`에 두며, 다른 사람이 접속할 수 있게 되기 전에 강한 비밀번호로 바꾸세요.
- SmartThings PAT는 관리자 페이지에서 입력합니다. 서버는 이를 AES-GCM으로 암호화해 기록 DB(`data/laundry.db`, Git 제외)에 저장하고, 응답에 다시 내보내지 않습니다.
- 실제 PAT, `LAUNDRY_SESSION_KEY`, 관리자 비밀번호는 Git에서 제외된 `.env.local`에만 두고 커밋하지 마세요.

## 다음 개발 작업

1. 소유자의 실제 PAT로 기존 비공개 사이트 연결 확인
2. 기숙사 공식 기기 소유·관리 계정 및 삼성 기관 API 이용 조건 확인
3. 정식 OAuth 등록, 자동 갱신 및 안전한 장기 자격 증명 저장
4. 기기 목록 설정화, 데이터 갱신 시각·오프라인 상태 검증, 운영 계정과 인수인계 정리

세탁물 회수 여부나 고장 원인을 추정하는 기능은 구현하지 않았습니다. 기존 타사 라이선스 파일은 보존했으며, 프로젝트 전체의 공개 라이선스는 별도로 정하지 않았습니다.
