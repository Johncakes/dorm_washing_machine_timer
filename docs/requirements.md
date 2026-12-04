# Smart Laundry Room: Requirements

> Status: **draft v0.1** (2026-12-04). Items marked **TBD** are still open; see [Open questions](#10-open-questions).

## 1. Purpose

Residents of the dorm (300+ people) often walk to the laundry room only to find every machine busy, or leave laundry sitting in a finished machine. This service shows, from any phone, which Samsung washers and dryers are free, how much time is left on the busy ones, and sends an alert when a machine finishes.

## 2. Scope

**In scope**

- A read-only web dashboard for the 다산 (men's) and 율곡 (women's) laundry rooms: 5 washers and 5 dryers each (**TBD**: confirm counts per room).
- State and remaining time come from Samsung SmartThings, as reported by the machines themselves.
- Optional "tell me when it's done" push alert per machine.
- An admin page for dorm staff to manage machines and the Samsung connection.

**Out of scope**

- Starting, stopping or otherwise controlling machines remotely.
- Reservations or queues.
- Payment.
- Diagnosing faults, or guessing whether laundry has been collected beyond what a door sensor reports.

## 3. Users and roles

| Role       | Who                            | Needs                                                              |
| ---------- | ------------------------------ | ------------------------------------------------------------------ |
| Resident   | Any student living in the dorm | See free machines and time left; get an alert; no sign-up          |
| Admin      | **TBD** (dorm staff / council) | Keep the Samsung connection alive; mark machines under maintenance |
| Maintainer | **TBD** (currently the author) | Hosting, updates, fixes                                            |

## 4. Functional requirements

### Residents

| ID  | Requirement                                                                                         | Status |
| --- | --------------------------------------------------------------------------------------------------- | ------ |
| R-1 | Dashboard shows each machine as free, running, paused, finished, under maintenance or unavailable.  | Done   |
| R-2 | Running machines show the remaining time the machine reports. Unknown data is never shown as 0 min. | Done   |
| R-3 | Data refreshes automatically (about every 10 s) and shows when it was last checked.                 | Done   |
| R-4 | A resident can ask for an alert when a machine finishes, and when its time is extended.             | Done   |
| R-5 | Works on Android and iPhone browsers; on iPhone, alerts need "Add to Home Screen" (iOS 16.4+).      | Done   |
| R-6 | Each machine has a detail view with its recent use.                                                 | Done   |
| R-7 | Residents can send feedback from the site.                                                          | Done   |
| R-8 | No account, no personal data required.                                                              | Done   |

### Admins

| ID  | Requirement                                                                | Status                    |
| --- | -------------------------------------------------------------------------- | ------------------------- |
| A-1 | Password-protected admin page.                                             | Done                      |
| A-2 | Add, remove, rename and number machines per room; link each to its device. | Done                      |
| A-3 | Mark a machine as under maintenance.                                       | Done                      |
| A-4 | Connect the Samsung token, and see a warning before it expires.            | Done (manual, daily)      |
| A-5 | Reminder that reaches the admin outside the site before the token expires. | **Planned** (channel TBD) |
| A-6 | Usage log across all machines (cycles per day/machine).                    | **Planned**               |

## 5. What the dorm needs to provide

| ID  | Requirement                                                                                                             | Why                                                                                 |
| --- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| D-1 | All machines registered to **one dorm-owned Samsung (SmartThings) account**, not a student's personal account.          | If a student registers a machine to their own account, it disappears from the site. |
| D-2 | Machines connected to a stable Wi-Fi network in the laundry rooms.                                                      | A machine offline from Wi-Fi shows as unavailable.                                  |
| D-3 | A named staff contact who owns the Samsung account and the admin login.                                                 | Handover when students graduate.                                                    |
| D-4 | Funding for the SmartThings developer plan (about US$5 / month) **TBD: confirm price**.                                 | Removes the daily manual token; see §7 and §8.                                      |
| D-5 | Approval to post the site link / QR code in the laundry rooms and announce it.                                          | Adoption.                                                                           |
| D-6 | **TBD**: hosting. Currently a personal cloud server at no cost; decide whether that stays or moves to a dorm-owned one. | Continuity.                                                                         |

## 6. Non-functional requirements

- **Privacy**: no names, room numbers or accounts are collected. Alert subscriptions are anonymous and deleted after the alert is sent or after 24 h. Usage logs keep machine events only, for 30 days. Visit counts use cookie-less analytics (Umami).
- **Security**: HTTPS only; Samsung token stored encrypted; admin sign-in locks after 5 wrong attempts.
- **Accuracy**: times are what the machine reports; the site cannot make Samsung report more often.
- **Availability**: best effort, no SLA. When data is stale the site shows "Offline" instead of old numbers.
- **Cost**: target ₩0 except D-4; see §7.

## 7. Monthly costs

Estimates as of 2026-12. Prices in won use about ₩1,400 per US$1 and change with the exchange rate.

| Item                              | Today               | Recommended for launch      | Notes                                                                                         |
| --------------------------------- | ------------------- | --------------------------- | --------------------------------------------------------------------------------------------- |
| SmartThings developer plan        | ₩0 (not subscribed) | ~US$4.99 (~₩7,000)          | Allows automatic token renewal. **TBD**: confirm price and which tier the dorm needs.         |
| Server (Oracle Cloud)             | ₩0 (Free Tier)      | ₩0                          | Shared with other services on a personal account. A dorm-owned server would cost extra (D-6). |
| Site address (DuckDNS)            | ₩0                  | ₩0, or ~₩2,000 for a domain | A `.com` / `.kr` domain is about ₩20,000–30,000 per year if the dorm wants its own address.   |
| HTTPS certificate (Let's Encrypt) | ₩0                  | ₩0                          |                                                                                               |
| Push alerts (Web Push)            | ₩0                  | ₩0                          | Sent through the phone makers' free push services.                                            |
| Visit statistics (Umami Cloud)    | ₩0 (free tier)      | ₩0                          | Free tier is enough at dorm scale. **TBD**: confirm current limit.                            |
| Code hosting and deploys (GitHub) | ₩0                  | ₩0                          |                                                                                               |
| Maintenance / admin duty          | unpaid              | see §8                      | Includes renewing the token by hand every day until the developer plan is in place.           |
| **Total (services only)**         | **₩0**              | **~₩7,000–9,000 / month**   | About ₩85,000–110,000 per year.                                                               |

## 8. Development and maintenance compensation

**TBD**: to be agreed with the dorm.

## 9. Current status and known limits

- Live at https://gbfh-laundry.duckdns.org since 2026-12-03, tested with all ten real machines.
- **Samsung token expires every 24 h** and must be re-entered by hand. The SmartThings developer plan (D-4) would allow automatic renewal.
- The hostname is a free DuckDNS name. Changing it later cancels every existing alert subscription, so it should be settled before the public launch (**TBD**).

## 10. Open questions

1. Who is the official admin and the long-term maintainer?
2. Exact machine count and numbering per room?
3. Will the dorm fund the monthly costs in §7, and who pays (dorm office, student council)?
4. How will development and ongoing maintenance be compensated (§8)?
5. Keep the current server, or move to dorm-owned hosting?
6. Final site address (keep DuckDNS or get a dorm domain)?
7. Launch date and how it will be announced?
8. Should this document also be in Korean for the dorm office?
