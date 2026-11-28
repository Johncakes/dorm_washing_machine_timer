# 율곡관 세탁실 연결 테스트

The dashboard has a SmartThings connection dialog and runs on the owner's own machine. Samsung read-only access has been tested end to end with one real dryer.

## Which machines are shown

There is no machine configuration. On connect, the server lists the token's devices (`GET /v1/devices`) and keeps those whose main component has a washer or dryer operating-state capability, so names never matter. Each machine is numbered by the last whole number in its SmartThings label, so "Dryer 3" is dryer 3 and "세탁기 2번" is washer 2. A machine whose label has no number from 1 to 5, or repeats a number already taken, gets the lowest free number of its kind, in the order Samsung lists devices. At most five of each kind are kept. The numbering is stored in the encrypted session cookie, so it stays fixed for that session. Renaming a device in the SmartThings app takes effect on the next connect.

The token needs "List all devices" and "See all devices" (`r:devices:*`). Each poll reads every discovered machine's status in parallel. Health is checked at most once a minute per device and reused in between, because SmartThings limits device requests to 12 per minute per device. The server's own poller reads every 10 seconds, about 7 requests per device per minute, and dashboards reuse its reading, so extra browsers add nothing while it runs. SmartThings documents no daily limit. On a 429 the app waits for the `X-RateLimit-Reset` seconds (10–300). If one machine fails, only that machine shows as unavailable. An expired token, a plan or usage block, a rate limit, or every machine failing ends the whole poll with one error. A dryer reading was checked against a real Samsung dryer on 2026-11-27.

## Runtime configuration

`LAUNDRY_SESSION_KEY` is a 32-byte encryption key represented as 64 lowercase hex characters. Generate it with `npm run gen-key > .env.local`; the file is git-ignored. Without it, the server uses a temporary key, sessions end on restart, and the poller's token is not kept across restarts. Never put a Samsung PAT in source, runtime configuration files, browser storage, logs, or a chat message. The owner enters the PAT in the connection dialog instead.

`LAUNDRY_DB_PATH` sets where the usage log is kept (default `data/laundry.db`, git-ignored). It needs Node 22.13 or later for the built-in `node:sqlite`.

## Reaching it over Tailscale

To open the dashboard from your own devices, put it behind `tailscale serve`, which gives tailnet-only HTTPS. Don't bind the dev server to a public interface, and don't use Funnel.

1. Add the machine's MagicDNS name to `.env.local`: `LAUNDRY_ALLOWED_HOSTS=<name>.<tailnet>.ts.net`, then restart `npm run dev`.
2. On the machine running Tailscale (Windows, when the app runs in WSL): `tailscale serve --bg http://127.0.0.1:3000`.
3. Open `https://<name>.<tailnet>.ts.net/` from a tailnet device. Turn it off with `tailscale serve --https=443 off`.

The guard accepts only localhost and the listed hosts. Behind the proxy it takes the scheme from `X-Forwarded-Proto`, so the same-origin check and the `__Host-`/Secure cookie both apply over HTTPS. Anyone on the tailnet can open the page, but they still need their own token, and each browser has its own session.

## Usage log

A background poller starts with the server (`instrumentation.ts`) and reads every machine every 10 seconds, whether or not anyone has the dashboard open. It uses the token from the most recent successful connect, which replaces any earlier one, and stores it encrypted (AES-GCM, `LAUNDRY_SESSION_KEY`) in the database so a restart doesn't lose it. Samsung personal tokens expire 24 hours after they are issued, so someone has to connect with a new token daily. A 401 makes the poller forget the token.

The log is a SQLite file (`lib/server/db.ts`):

- `attribute_changes`: one row each time a logged attribute's value changes, with Samsung's timestamp and when the poller saw it. Polls where nothing changed write nothing. Firmware, Wi-Fi, detergent-refill and hub capabilities, and the `supported*`/`available*` lists, are not logged (`lib/server/recorder.ts`). Health (`deviceHealth.state`) and whether the read worked (`deviceRead.result`) are logged as pseudo-capabilities.
- `attribute_state`: the last value of every logged attribute, used to detect changes.
- `outages`: stretches with no data, with a reason (`no_token`, `token_expired`, `plan_required`, `rate_limited`, `upstream_error`, `server_stopped`).
- `machines`: Samsung device ID to washer/dryer number.

The first poll after a machine is added logs its starting values (about 30 rows per machine); after that, a running cycle adds roughly one row a minute.

A dryer was seen on 2026-11-28 finishing a cycle (job state `finished`, progress 100) while its operating state stayed `running` for hours; the SmartThings app said the cycle was complete. A machine in that state, with no cycle field changed for 10 minutes and no power draw, is shown as done (`ready`, 완료).

## Session and request behavior

- The API answers only requests whose Host is `localhost`, `127.0.0.1` or `[::1]`, and uses a single fixed local identity. POST endpoints require the same Origin and JSON content type.
- A successful connection verifies the fixed washer with read-only Samsung GET requests. It encrypts the PAT and session using AES-GCM in an HttpOnly, SameSite=Strict cookie (`__Host-` and Secure when served over HTTPS). The original PAT is not returned in the JSON response.
- The session is scoped to this browser for at most 24 hours. The PAT still expires 24 hours after its original issuance, which may happen earlier. API 401 clears the cookie.
- Visible pages poll every 10 seconds. The server coalesces/cache-reuses status reads for 8 seconds per session. Hidden pages stop polling. Missing or unavailable data is never converted into a countdown or a zero-minute estimate.
- Device health is read when available. A reported offline device suppresses remaining time. This prototype does not infer laundry collection or diagnose faults.
- The timestamps distinguish when this service checked Samsung from when Samsung last recorded the device attribute. Polling cannot increase the washer's own reporting frequency.
- The disconnect button removes only this browser's session, never Samsung device registration. The server poller keeps its token and keeps logging until the token expires.

## Checks

`node --test tests/laundry-server.test.mjs` covers identity, CSRF, encryption, isolation, expiration, real-value normalization, missing data, offline and pause states, upstream rate limits, and disconnect behavior using a mock Samsung response. A real end-to-end Samsung check requires the owner to enter their PAT in the locally running app.

## Production follow-up

This is a single-user local test, not a shared dorm service. Institution-owned Samsung access, persistent OAuth credentials, centralized event delivery/cache, and hosting ownership must be established before student rollout. Do not expose this local server to a network as a substitute for implementing real authentication. The static design's artificial examples are clearly marked and hidden while a live session is connected.
