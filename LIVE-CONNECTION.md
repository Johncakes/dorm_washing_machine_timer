# 율곡관 세탁실 연결 테스트

The server polls SmartThings itself and runs on the owner's own machine. The dashboard (`/`) is read-only and needs no sign-in; the admin page (`/admin`) holds the SmartThings token and the usage log behind a sign-in. Samsung read-only access has been tested end to end with all ten real machines.

## Which machines are shown

There is no machine configuration. When a token is connected on the admin page, the server lists the token's devices (`GET /v1/devices`) and keeps those whose main component has a washer or dryer operating-state capability, so names never matter. Each machine is numbered by the last whole number in its SmartThings label, so "Dryer 3" is dryer 3 and "세탁기 2번" is washer 2. A machine whose label has no number from 1 to 5, or repeats a number already taken, gets the lowest free number of its kind, in the order Samsung lists devices. At most five of each kind are kept. The numbering is stored with the poller's token, so it stays fixed until the next token. Renaming a device in the SmartThings app takes effect on the next connect.

The token needs "List all devices" and "See all devices" (`r:devices:*`). To rename a machine's SmartThings name from the admin page (the pencil next to each machine, `PUT /v1/devices/{id}`), at least one connected account also needs the device write scope (`w:devices:*`, which allows changing a device's name); a token without it still reads, and renaming shows a permission message. The OAuth sign-in asks for both scopes, so the app registered in the SmartThings developer console must allow `w:devices:*` too, and an account signed in before that has to sign in again before it can rename. Each poll of an old pasted-token account (they can no longer be added, only switched to Samsung sign-in or removed) reads every machine's status and health with one `GET /v1/devices?includeStatus=true&includeHealth=true` (one request per page of devices; a dorm account has one page), however many machines it has. The server's own poller reads every 10 seconds, so one request per account every 10 seconds, and dashboards only read its latest reading, so browsers add no Samsung requests. On a 429 the app waits for the `X-RateLimit-Reset` seconds (10–300). A machine the list leaves out shows as unavailable. An expired token, a plan or usage block, a rate limit, or none of the machines being listed ends the whole poll with one error. A dryer reading was checked against a real Samsung dryer on 2026-11-27.

## Runtime configuration

`LAUNDRY_SESSION_KEY` is a 32-byte encryption key represented as 64 lowercase hex characters. Generate it with `npm run gen-key > .env.local`; the file is git-ignored. Without it, the server uses a temporary key: admin sign-ins end on restart and the poller's token is not kept across restarts. Accounts are connected only by Samsung sign-in (OAuth); pasting a personal token is no longer offered.

`LAUNDRY_ADMIN_USER` and `LAUNDRY_ADMIN_PASSWORD` set the one admin account for `/admin`. Without both, nobody can sign in. Keep them in `.env.local`, and pick a strong password before the page is reachable by anyone else.

`LAUNDRY_DB_PATH` sets where the usage log is kept (default `data/laundry.db`, git-ignored). It needs Node 22.13 or later for the built-in `node:sqlite`.

## Reaching it over Tailscale

To open the dashboard from your own devices, put it behind `tailscale serve`, which gives tailnet-only HTTPS. Don't bind the dev server to a public interface, and don't use Funnel.

1. Add the machine's MagicDNS name to `.env.local`: `LAUNDRY_ALLOWED_HOSTS=<name>.<tailnet>.ts.net`, then restart `npm run dev`.
2. On the machine running Tailscale (Windows, when the app runs in WSL): `tailscale serve --bg http://127.0.0.1:3000`.
3. Open `https://<name>.<tailnet>.ts.net/` from a tailnet device. Turn it off with `tailscale serve --https=443 off`.

The guard accepts only localhost and the listed hosts. Behind the proxy it takes the scheme from `X-Forwarded-Proto`, so the same-origin check and the `__Host-`/Secure cookie both apply over HTTPS. Anyone on the tailnet can open the dashboard; the admin page needs the admin password.

## Usage log

A background poller starts with the server (`instrumentation.ts`) and reads every machine every 10 seconds, whether or not anyone has the dashboard open. It uses the token most recently connected on the admin page, which replaces any earlier one, and stores it encrypted (AES-GCM, `LAUNDRY_SESSION_KEY`) in the database so a restart doesn't lose it. Samsung personal tokens expire 24 hours after they are issued, so someone has to connect a new token daily. The dashboard and the admin page show a banner in the last hour before the token's latest expiry, and when there is no token. A 401 makes the poller forget the token.

The log is a SQLite file (`lib/server/db.ts`):

- `attribute_changes`: one row each time a logged attribute's value changes, with Samsung's timestamp and when the poller saw it. Polls where nothing changed write nothing. Firmware, Wi-Fi, detergent-refill and hub capabilities, and the `supported*`/`available*` lists, are not logged (`lib/server/recorder.ts`). Health (`deviceHealth.state`) and whether the read worked (`deviceRead.result`) are logged as pseudo-capabilities.
- `attribute_state`: the last value of every logged attribute, used to detect changes.
- `outages`: stretches with no data, with a reason (`no_token`, `token_expired`, `plan_required`, `rate_limited`, `upstream_error`, `server_stopped`).
- `machines`: Samsung device ID to washer/dryer number.

The first poll after a machine is added logs its starting values (about 30 rows per machine); after that, a running cycle adds roughly one row a minute.

The log keeps 30 days (`LOG_RETENTION_DAYS` in `lib/server/recorder.ts`). The poller deletes older changes and finished outages when it starts and then once an hour. Each attribute keeps its newest change from before the cutoff, so cycle building still knows what state a machine was in at the start of the kept window.

A dryer was seen on 2026-11-28 finishing a cycle (job state `finished`, progress 100) while its operating state stayed `running` for hours; the SmartThings app said the cycle was complete. A machine in that state, with no cycle field changed for 10 minutes and no power draw, is shown as done (`ready`, 완료).

## Disconnected machines

A machine the usage log has read before but the current token no longer lists (for example, because someone registered it to their own SmartThings account) is shown as **연결 끊김** with a red bubble, unless another machine now has its number. Every dashboard card opens a detail pop-up, unconnected and disconnected ones included, so a machine's earlier uses stay viewable from `GET /api/laundry/history?area=&kind=&id=`. That endpoint only returns history for the area a machine belongs to (`areaOf`).

## Admin page and log view

`/admin` asks for the admin account. A successful sign-in sets an AES-GCM encrypted, HttpOnly, SameSite=Strict cookie (`__Host-` and Secure over HTTPS) for 12 hours. The cookie stops working if the admin user name in `.env.local` changes. Five wrong passwords within ten minutes lock sign-in for five minutes. The page shows:

- the SmartThings accounts: each one's state, 다시 로그인, rename and remove (`PATCH`/`DELETE /api/admin/token`), and 계정 추가, which goes to Samsung sign-in
- the last 7 days of use (`GET /api/admin/log`), newest first, with a filter per machine

The log view turns the raw changes into cycles (`lib/server/cycles.ts`): a cycle starts when a machine goes from ready to running and ends when it goes back to ready. Within a cycle it shows pauses and resumes, job phases, extensions (remaining time jumping up by more than a minute), going offline, and the finish. A cycle that returns to ready without finishing (no finish signal, progress under 100, more than a minute left) is "중간 정지", stopped midway. Each poll is applied as a whole, other fields before the state, because Samsung reports a cycle's end and its final values together. A cycle already running when logging began is marked "기록 전 시작" and starts at Samsung's own timestamp for that state. Stretches without data are listed with their reason.

## Request behavior

- The API answers only requests whose Host is `localhost`, `127.0.0.1`, `[::1]` or listed in `LAUNDRY_ALLOWED_HOSTS`. POST endpoints require the same Origin and JSON content type.
- `GET /api/laundry/live` returns the poller's latest reading to anyone. It never contacts Samsung. A reading older than two poll intervals is not served; the dashboard then shows Offline and unconnected cards.
- Visible pages poll every 10 seconds; hidden pages stop. Missing or unavailable data is never converted into a countdown or a zero-minute estimate.
- Device health is read when available. A reported offline device suppresses remaining time. If a machine reports `samsungce.doorState`, the door reading is shown, and a stopped machine whose door has not changed since it stopped is marked as probably still holding laundry. Without a door sensor nothing is inferred. This prototype does not diagnose faults.
- The timestamps distinguish when this service checked Samsung from when Samsung last recorded the device attribute. Polling cannot increase the washer's own reporting frequency.

## Checks

`npm test` covers the request guard, admin sign-in and lockout, token handling, encryption, the poller and its outages, change recording, cycle building, real-value normalization, missing data, offline and pause states, and upstream rate limits, using a mock Samsung response.

## Production follow-up

This is a single-user local test, not a shared dorm service. Institution-owned Samsung access, persistent OAuth credentials, centralized event delivery/cache, and hosting ownership must be established before student rollout. Do not expose this local server to a network as a substitute for implementing real authentication.
