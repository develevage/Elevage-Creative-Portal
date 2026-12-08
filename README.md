# Elevage Creative Portal

A MERN portal for running creative work at **Elevage Advertising** — from the moment a department raises a requirement to the moment the finished file is signed off, **with the clock running the whole way** so you always know when a task started and how long it actually took.

Built on the Kerala Paints creative portal, rebranded to the Elevage identity and extended with full task **timeframe tracking**.

---

## What's new in this version

### 1. Timeframe tracking (the new feature)

Every task now keeps a log of **work sessions**. A session opens when someone marks the task in progress or resumes it, and closes when they pause it or submit the deliverable. From that log the portal can answer, for any task:

| | |
|---|---|
| **Work started** | the exact date and time the clock first started |
| **Waited before starting** | picked up → started (how long it sat in the queue) |
| **Hands-on time** | the sum of the work sessions, with pauses taken out |
| **Idle inside the run** | time between sessions |
| **Start → delivery** | first start to submitted |
| **Raise → delivery** | the whole turnaround |
| **Against the deadline** | delivered early or late, by how much |

Where you see it:

- **Time Tracking** (new page, in the sidebar) — one row per task: who has it, when it was picked up, **when work started**, how long it waited, hands-on time, total turnaround. A bar under each title splits the journey into waiting / working / idle, so a slow task shows at a glance whether it sat in a queue or took real effort. Filter by state, department, person and date range; export the lot to CSV.
- **Task page** — a Timeframe panel with a live ticking clock, the full breakdown, and the session-by-session log.
- **Task rows everywhere** — a live chip (`2:14:09`) while work is running, and the total once it is done.
- **Dashboard** — "On the clock": running now, assigned-but-not-started, paused, and the team's average wait-before-start, hands-on time and turnaround. Staff see their own.
- **Reports** — a Timeframe section with averages per work department, plus `Avg wait to start` and `Avg hands-on` columns on the staff table. The CSV export carries every timing column.

**Pausing now works for internal tasks too**, not just outsourced ones. Pausing stops the clock; resuming starts a new session. That keeps hands-on time honest when work is blocked waiting on someone else.

The live clock ticks in the browser from `timing.runningSince`, so a running timer costs no extra requests.

### 2. Elevage brand

Applied from the Elevage brand book:

| | |
|---|---|
| Coral Red | `#EF5656` — primary actions, highlights, the running clock |
| Royal Aubergine | `#341F5A` — navigation, headings, deep surfaces |
| Pure White | `#FFFFFF` — cards and canvas |

- **Headings** Space Grotesk, kerning `-0.01em`. **Body** SF Pro where the device has it, Inter as the web fallback.
- Department, priority and status colours were re-derived around coral and aubergine so the whole portal reads as one palette.
- Logo artwork lives in `client/public`: `elevage-logo.png` (primary, for light backgrounds), `elevage-logo-light.png` (alternate, white wordmark for the aubergine panels), `elevage-mark.png` (square, used as the favicon). Replace those three files and the whole portal rebrands.
- Notification emails, the sign-in screen and the app footer all carry the Elevage identity and the "Strategy. Design. Execution." line.

---

## How the portal works

Departments raise requirements → a coordinator sets priority and assigns or outsources them → Creative and Production deliver through Google Drive → the coordinator reviews and closes → marketing records how the creative was used and rates its performance.

**Requirement life cycle:** `New → Approved → Assigned → In Progress → Fulfilled → (Update Needed → Fulfilled)* → Completed`

**Task life cycle:** `Not assigned → Assigned → In progress ⇄ Paused → Fulfilled (awaiting review) → Closed`

### Roles

| Role | Can do |
|---|---|
| Director | Everything an admin can, plus ⭐ director requests that creative staff can take straight away |
| Admin | Everything, including users, requirement types and deleting records |
| Coordinator | Approve requirements, create and assign tasks, set the priority funnel, review and close, outsource to vendors |
| Staff (Marketing / Tech / Outlet) | Raise requirements, request updates, record usage and performance |
| Staff (Creative / Production) | Take, start, pause, resume and deliver tasks; raise conflicts |
| External Vendor | See and deliver only their own outsourced projects |

### Screens

- **Dashboard** — role-aware: queues and alerts for coordinators, my work and my streak for staff, my requirements for raisers. "On the clock" on every view.
- **Requirement Zone** — every requirement with its status flag, filters and the full status flow.
- **Task Management** — all tasks, by view: active, mine, available, awaiting review, conflicts, due today, closed.
- **Priority Funnel** — drag and drop tasks between people and priority bands.
- **Time Tracking** — the timeframe of every task. *(new)*
- **Outsourced Projects** — vendor work, costs and status.
- **Campaigns & usage** — campaigns, where each creative was used, and how it performed.
- **Reports & analytics** — totals, timeframe, per-staff and per-department tables, trends, CSV export.
- **Users & roles**, **Requirement types**, **Audit log**, **Notifications**.

Fully responsive: sidebar on desktop, bottom tab bar on phones.

---

## Run it locally

Requirements: **Node 18+** and **MongoDB** (local or Atlas).

```bash
# 1. API
cd server
cp .env.example .env         # set MONGO_URI and JWT_SECRET
npm install
npm run seed                 # optional demo data — WIPES the database
npm run dev                  # http://localhost:5000

# 2. Client (second terminal)
cd client
npm install
npm run dev                  # http://localhost:5173 — proxies /api to :5000
```

No seed? Open the app and the first screen creates the admin account. Then add people from **Users & roles**.

**Seed logins** — password `password123`:

| Email | Role |
|---|---|
| `admin@elevageadvertising.com` | Admin |
| `coordinator@elevageadvertising.com` | Coordinator |
| `anu@elevageadvertising.com` | Staff · Marketing |
| `tom@elevageadvertising.com` | Staff · Tech/Dev |
| `riya@elevageadvertising.com` | Staff · Outlet |
| `rahul@elevageadvertising.com` | Staff · Production |
| `sneha@elevageadvertising.com` · `arjun@elevageadvertising.com` | Staff · Creative |
| `vendor@elevageadvertising.com` | External vendor |

The seed includes live work sessions, so Time Tracking has running clocks and finished timings the moment you sign in.

### Environment variables

| Variable | Needed | What it does |
|---|---|---|
| `MONGO_URI` | yes | MongoDB connection string |
| `JWT_SECRET` | yes | Signing secret for login tokens |
| `CLIENT_URL` | in production | Your site URL, for CORS and email links |
| `PORT` | no | Defaults to 5000 |
| `SMTP_HOST` `SMTP_PORT` `SMTP_USER` `SMTP_PASS` `SMTP_FROM` | no | Turns on email notifications |
| `GOOGLE_API_KEY` | no | Checks that submitted Drive links are actually shared |
| `DRIVE_REQUIRE_ACCESS` | no | `true` rejects a deliverable whose Drive link isn't accessible |

---

## Deploy (single service, e.g. Render)

The API serves the built client when `client/dist` exists.

- **Build:** `cd client && npm install && npm run build && cd ../server && npm install`
- **Start:** `cd server && npm start`
- **Env:** `MONGO_URI`, `JWT_SECRET`, `CLIENT_URL`

To host the client separately (Vercel / Netlify), set `VITE_API_URL=https://your-api.example.com/api` before building, and add the client's URL to `CLIENT_URL` on the API.

---

## API

```
GET   /api/meta                        roles, departments, statuses, requirement categories
GET   /api/auth/status  POST /api/auth/setup  POST /api/auth/login
GET   /api/auth/me      PATCH /api/auth/password  PATCH /api/auth/preferences
GET   /api/dashboard                   role-aware dashboard payload (includes `timing`)
GET   /api/stats/overview              totals + trend

GET   /api/requirements?status=&department=&priority=&type=&usageType=&campaign=&mine=&q=
POST  /api/requirements                GET/PATCH/DELETE /api/requirements/:id
POST  /api/requirements/:id/approve | assign | fulfill | update-request | usage | performance | cancel | comments

GET   /api/tasks?view=&department=&status=&assignee=&priority=&q=
GET   /api/tasks/queues                per-person priority queues
GET   /api/tasks/timeline?state=&department=&staff=&days=     ⏱ timeframe rows + summary
POST  /api/tasks                       GET/PATCH/DELETE /api/tasks/:id
POST  /api/tasks/:id/assign | self-assign | release | position | move
POST  /api/tasks/:id/start | pause | resume | complete | review     ⏱ these open and close work sessions
POST  /api/tasks/:id/conflict | conflict/resolve | comments

GET   /api/reports?from=&to=&…         includes `timeByDepartment` and timing totals
GET   /api/campaigns  /api/categories  /api/users  /api/notifications  /api/audit
```

Every task payload carries a `timing` object:

```jsonc
{
  "running": true,
  "runningSince": "2026-12-07T09:46:00.000Z", // the browser ticks from here
  "startedAt":    "2026-12-07T09:46:00.000Z", // when work first began
  "bankedMs": 10800000,   // closed sessions only — add the live stretch to this
  "activeMs": 22140000,   // total hands-on at the time of the response
  "waitToStartMs": 7200000,
  "pausedMs": 1800000,
  "runMs": 23400000,
  "turnaroundMs": 93600000,
  "sessionCount": 2,
  "overBy": -50400000     // negative = delivered early
}
```

---

## Project structure

```
server/src
  index.js                  express app; serves client/dist in production
  models/                   User, Requirement, Task (sessions, activeMs), Campaign,
                            Category, Notification, AuditLog, Counter
  routes/                   auth, users, requirements, tasks, dashboard, reports,
                            campaigns, categories, notifications, audit, stats, drive
  services/
    timing.js               ⏱ work sessions, elapsed/active/turnaround maths
    ordering.js             the priority funnel
    requirements.js         keeps a requirement's status in step with its tasks
    notify.js               in-app + email notifications
    streaks.js  reminders.js  drive.js
  middleware/auth.js        JWT + permission helpers
  utils/config.js           roles, departments, statuses — single source of truth
  seed.js

client/public               elevage-logo.png · elevage-logo-light.png · elevage-mark.png
client/src
  pages/                    Login, Dashboard, Requirements, NewRequirement,
                            RequirementDetail, Tasks, TaskDetail, TimeTracking,
                            PriorityFunnel, Outsourced, Campaigns, Reports,
                            Notifications, Users, Settings, AuditLog
  components/               Brand, Timer, TimeFrame, Layout, TaskRow, RequirementCard,
                            StatusFlow, Funnel, Charts, Analytics, Celebration, ui
  context/                  Auth, Toast
  utils.js                  permissions, dates, duration formatting
  styles.css                Elevage design tokens + responsive layout
```

---

Elevage Advertising LLC · Strategy. Design. Execution. · [elevageadvertising.com](https://elevageadvertising.com)
