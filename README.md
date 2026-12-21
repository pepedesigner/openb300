# OpenB300 — Global GPU Cloud for Chinese AI Teams

[English](README.md) | [简体中文](README_CN.md)

**An open-source MVP of a GPU rental platform for teams in China.** Rent **B300 / B200 / H200 / 8-GPU NVLink** clusters across the US, Japan, Singapore, Frankfurt and Hong Kong — priced in RMB, paid via Alipay / WeChat / corporate bank transfer, invoiced with Chinese VAT fapiao, billed per second and provisioned in seconds.

> **Live demo:** <https://openb300.vercel.app>
> **Demo accounts:** user `13900000000` / `demo1234` (¥500 initial balance) · admin `13800000000` / `admin123`
> **SMS login:** demo verification code is always `000000` (new phone numbers auto-register)
> **Try it:** redeem coupon `OPEN50` in the Wallet for ¥50 demo credit
>
> All payments, upstream nodes, latency probes and invoice approvals in this demo are simulated. Do not use it with real money.

Local runtime has **zero third-party dependencies**: Node.js >= 24, built-in `node:http` and `node:sqlite`, and a no-build Chinese frontend. When deployed to Vercel, `@vercel/blob` is used only to persist a SQLite snapshot.

## Screenshots

| Marketplace (B300-first hero) | Login (password / SMS) |
| --- | --- |
| ![Marketplace](docs/screenshots/market.png) | ![Login](docs/screenshots/login.png) |

| GPU products, clusters & specs | Overseas playbook & deployment templates |
| --- | --- |
| ![GPU products](docs/screenshots/market-cards.png) | ![Overseas playbook](docs/screenshots/overseas.png) |

| Console: burn rate, instances, SSH | Instance detail: timeline, billing, tooling |
| --- | --- |
| ![Console](docs/screenshots/console.png) | ![Instance detail](docs/screenshots/instance-detail.png) |

| Wallet: RMB balance, fapiao, payments | Admin overview: KPIs & 7-day revenue |
| --- | --- |
| ![Wallet](docs/screenshots/wallet.png) | ![Admin overview](docs/screenshots/admin-overview.png) |

| Admin operations: coupons & payments | Admin enterprise: cluster inquiries & invoices |
| --- | --- |
| ![Admin ops](docs/screenshots/admin-ops.png) | ![Admin enterprise](docs/screenshots/admin-enterprise.png) |

## What it is

Teams in mainland China who want to train or serve models on overseas GPUs usually hit the same wall: foreign credit cards get declined, getting USD out of the country is painful, cross-border network access is unstable, and overseas invoices cannot be expensed locally.

OpenB300 takes the **aggregation / resale model**: it brings together self-operated B300 / B200 nodes and upstream providers (RunPod, Vast.ai, Lambda adapters), then puts a localized layer in front:

- **RMB pricing & settlement** — Alipay, WeChat Pay, and corporate bank transfer (up to ¥500,000 per transfer)
- **China-compliant paperwork** — online requests for Chinese VAT special / normal fapiao
- **Low-latency routes** — per-region China latency, bandwidth, line type and compliance labels
- **One-click operations** — per-second billing, burn-rate visibility, auto-stop schedules, notifications

## Features

### GPU marketplace (B300-first)

- 6 regions (US-West, US-East, Frankfurt, Tokyo, Singapore, Hong Kong), 10 GPU models — including **B300 288GB HBM3e**, **B200 192GB HBM3e** and **8-GPU NVLink bare-metal clusters** — 23 SKUs.
- Scenario chips (B300/B200 flagship, 8-GPU clusters, APAC low latency, EU/US compliance, best value), filters by region / GPU / provider, keyword search, and **up to 3-way side-by-side comparison**.
- Each card shows China latency, network route, compliance tags, stock, RMB price and a USD reference price.
- Runtime images: PyTorch 2.5, PyTorch 2.6 · Blackwell (CUDA 12.8), SGLang FP4 · Blackwell, vLLM, ComfyUI, Ubuntu 22.04.

### Overseas playbook (`#/overseas`)

- Four one-click B300 deployment templates (DeepSeek-R1 671B FP4, single-B300 high-throughput API, Blackwell 8-GPU training, overseas ComfyUI) with copyable launch commands.
- Flagship GPU comparison table, **live latency probing across 6 regions**, interactive cost estimator, and **enterprise cluster reservation** (persisted with admin follow-up and notifications).
- Direct comparison against buying from overseas cloud providers, customer case studies, and FAQ.

### Accounts & developer tooling

- Phone + password auth (scrypt), SMS code login (demo code `000000`, auto-registration), HMAC-SHA256 session tokens, and IP rate limiting on auth endpoints.
- **SSH public key management** — keys are injected into rented instances automatically.
- **Developer API keys** (`ob3_...`) for automation.
- **Referral program** — invite code registration grants ¥20 credit to the invitee and a 5% rebate on each friend's recharge to the inviter.
- **Team members** — up to 20 members per account with engineer / finance-read-only roles and monthly budgets.
- **Notification center** — recharge, coupon, low-balance alert, auto-stop, inquiry and invoice updates, with unread badge and mark-as-read.

### Wallet & China finance compliance

- RMB balance with Alipay / WeChat Pay / **corporate bank transfer** (¥100 – ¥500,000, includes beneficiary account details and a memo code).
- **VAT invoice requests** (special / normal) with online quota validation against recharge totals and an admin review/issue workflow.
- **Custom low-balance alert threshold** with one-time alert notifications.
- Redeem codes, payment order list (continue payment / cancel), wallet totals (recharge / coupon / consumption), transaction ledger and CSV export.

### Console & instance controls

- Per-second billing, stop / start / terminate, **real-time burn rate** (¥/hour, daily burn, remaining runtime estimate) and **stop-all**.
- Auto-stop schedule (preset at rental or set later), automatic stop on insufficient balance, reimage (when stopped), rename, status filters, low-balance banner.
- Instance detail: full specs, connection info, timeline, per-instance billing ledger, copyable SSH / port-forward commands, `~/.ssh/config` snippet for VS Code / Cursor, 10 Gbps model-pull command, and per-instance billing CSV.
- "Rent again" with the same SKU and one-click "deploy from template" from the overseas page.

### Admin console

- Overview: users, running instances, revenue, today's revenue/recharge, pending payments, cluster inquiries, pending invoices, 7-day consumption revenue chart.
- **Upstream provider health panel** (mock vs. live adapter status).
- Offerings: create, reprice, adjust stock, list / delist.
- Users: search, balance adjustment, user detail (instances + ledger).
- Operations: payment order search, coupon creation / enable / disable.
- **Enterprise & Overseas**: cluster inquiry pipeline with status updates, VAT invoice review and issue.

### Provider adapters

- Ships with a mock node adapter, so the whole product runs out of the box.
- Real **RunPod** and **Lambda** adapters activate automatically when `RUNPOD_API_KEY` / `LAMBDA_API_KEY` are set; `VASTAI_API_KEY` and `OWNED_CLUSTER_ENDPOINT` are reserved for additional providers.

### Automated tests

- `npm test` runs 21 test groups covering auth, catalog, billing, payments, coupons, auto-stop, notifications, SSH keys, corporate transfer, API keys, invoices, inquiries, referrals, team members, provider activation and admin flows.

## Open-source landscape

| Project | Focus | Stack | Activity / license | Fit for this use case |
| --- | --- | --- | --- | --- |
| [DiWuJi-Club/GPUBay](https://github.com/DiWuJi-Club/GPUBay) | Self-hosted GPU rental cloud **control plane**: SSH instances, OpenAI-compatible token API (vLLM), one-click AI apps, wallet (Alipay/WeChat), admin console, node agent (mTLS gRPC), SNMP PDUs | Go + PostgreSQL + Vue 3 | Apache-2.0, pre-1.0, ~660 commits, few stars | **Closest match.** Great to reuse when you operate your own overseas racks; currently focused on DGX Spark / GB10 (arm64) hardware, not a China-facing aggregation frontend |
| [TD-ding/gpu-rental-platform](https://github.com/TD-ding/gpu-rental-platform) | Demo GPU rental platform: listings, orders, order state machine, admin panel | React + Express + SQLite | Learning / demo level | Useful order model; no real provisioning, SSH or billing engine |
| [beam-cloud/beta9](https://github.com/beam-cloud/beta9) | Open-source self-hosted serverless GPU inference engine | Go + Python | Active, open source | Fits a serverless inference product, not a rental storefront |
| [gpustack/gpustack](https://github.com/gpustack/gpustack) | GPU cluster manager + model serving + on-demand SSH GPU instances | Python | Active, open source | Good for managing owned / colocated nodes and model serving |
| [nestrilabs/nestri](https://github.com/nestrilabs/nestri) | Multi-session GPU streaming (cloud desktop / interactive sessions) | Rust / Go etc. | Active, open source | Could power an in-browser remote desktop experience |

There is no ready-made open-source project covering "aggregate global compute and resell it to users in China". GPUBay is the strongest control plane once you build your own data center; this repository takes the **aggregation / resale approach** (upstream provider APIs + self-operated nodes) and focuses on the local experience: RMB payment, per-second rental of global GPUs.

Suggested path: MVP (this repo) → connect real RunPod / Vast.ai / Lambda APIs → at scale, operate your own / colocated overseas nodes and use GPUBay or GPUStack underneath while keeping this frontend and billing layer.

## Architecture

```
Users in China (browser)                    Operators (admin console)
 Marketplace / Overseas / Console / Wallet   Overview / Offerings / Users / Instances / Ops / Enterprise
        │                                             │
        └─────────────── HTTPS / HTTP ────────────────┘
                            │
              ┌─────────────▼──────────────┐
              │  Platform service (Node.js) │
              │  Auth · Wallet · Billing    │
              │  Instances · Notifications  │
              │  Invoices · Inquiries       │
              │  Provider routing           │
              └──────┬───────────────┬─────┘
                     │ SQLite        │ Provider adapters (mock + RunPod / Lambda)
                     ▼               ▼
               data/openb300.db   RunPod / Vast.ai / Lambda / owned B300 nodes
```

- `server.js`: single entrypoint. Calls `listen` locally; default-exports a Node request handler on Vercel.
- `src/services/billing.service.js`: per-second billing. Settles every 5 seconds locally; on serverless it runs a request-triggered lazy tick (30 s throttle) while always charging for actual elapsed time.
- `src/providers/`: unified `provision / start / stop / terminate` adapter interface registered per `provider.code`; mock adapter by default, real adapters via env keys.
- `public/`: Chinese single-page frontend (hash routing, monochrome black-and-white visual style), no build step.

## Quick start

Requires Node.js >= 24. No dependencies are needed for local use.

```bash
# Optional: copy env template
cp .env.example .env

# Start (http://localhost:3000; creates the DB and seeds demo data on first run)
npm start

# Development mode (restart on file changes)
npm run dev

# Run tests
npm test
```

Demo accounts:

| Role | Phone | Password | Initial balance |
| --- | --- | --- | --- |
| Demo user | 13900000000 | demo1234 | ¥500 |
| Admin | 13800000000 | admin123 | ¥0 |

> SMS login: the demo verification code is fixed at `000000`; any valid new phone number auto-registers.

Environment variables (`.env.example`):

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | Local listen port |
| `HOST` | `0.0.0.0` | Local listen host |
| `DB_PATH` | `./data/openb300.db` | Local SQLite database (`/tmp/openb300.db` on Vercel) |
| `SESSION_SECRET` | dev default | Session signing secret — **must change in production** |
| `PAYMENT_MOCK` | `1` | `1` enables mock payments; set to `0` in production |
| `TICK_INTERVAL_MS` | `5000` | Local billing settlement interval |
| `PROVISION_DELAY_MS` | `1800` | Simulated provisioning delay (`0` on Vercel) |
| `BLOB_STORE_ID` / `BLOB_READ_WRITE_TOKEN` | none | Injected by Vercel Blob for SQLite snapshot persistence |
| `RUNPOD_API_KEY` | none | Enables the live RunPod adapter |
| `LAMBDA_API_KEY` | none | Enables the live Lambda adapter |
| `LAMBDA_SSH_KEY_NAME` | `openb300-default` | SSH key name used by the Lambda adapter |
| `VASTAI_API_KEY` / `OWNED_CLUSTER_ENDPOINT` | none | Reserved for additional providers |

Project structure:

```
openb300/
├── server.js                   # Single entry: local HTTP server + Vercel handler + Blob persistence
├── src/
│   ├── app.js / config.js / db.js
│   ├── lib/                    # HTTP errors, money units, password hash, tokens, router, images
│   ├── routes/index.js         # API routes & permissions
│   ├── services/               # auth, wallet, catalog, billing, instances, notifications,
│   │                           # coupons, enterprise (invoices, SSH keys, API keys, team, inquiries), admin
│   └── providers/              # provider adapters: mock, RunPod, Lambda
├── public/                     # Chinese monochrome frontend (index.html / app.js / styles.css)
├── docs/screenshots/           # README screenshots
├── test/platform.test.js
├── vercel.json / .vercelignore
└── package.json
```

## Billing rules

- All amounts are stored as integer **micro-yuan** (1 CNY = 1,000,000 micro-yuan) to avoid floating-point errors.
- Cost per second = hourly price ÷ 3600. Running instances settle periodically; ledger entries are coalesced per instance per minute.
- Stopped instances are not billed (disk and data are kept). Starting requires enough balance for at least 1 minute.
- When balance cannot cover the next period, the instance is settled as far as the balance allows and then **auto-stopped**; the reason is recorded and disk data is preserved.
- Scheduled shutdown (`autoStopHours` / auto-stop setting) stops the instance and billing when the target time is reached; starting again resets the schedule.
- Terminating an instance settles usage, releases inventory and allows rescheduling.

## API overview

All endpoints return `{ "ok": true, "data": ... }` or `{ "ok": false, "error": { "code", "message" } }`. Authenticated endpoints take `Authorization: Bearer <token>`.

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| POST | `/api/auth/register` | public | Register with phone + password (`inviteCode` optional) |
| POST | `/api/auth/login` | public | Password login |
| POST | `/api/auth/sms-code` | public | Request SMS code (demo code `000000`) |
| POST | `/api/auth/login-sms` | public | SMS login; auto-registers new phones |
| GET | `/api/auth/me` | user | Current user + unread notifications |
| GET | `/api/catalog` | public | Regions, GPU models, providers, images, live offerings |
| GET | `/api/network/probe` | public | Region latency / bandwidth probe |
| GET | `/api/instances` | user | My instances, balance, unread count |
| POST | `/api/instances` | user | Rent an instance `{ offeringId, name?, image?, autoStopHours? }` |
| POST | `/api/instances/stop-all` | user | Stop all running instances |
| GET | `/api/instances/:id` | user | Instance detail (events + billing ledger + tooling) |
| PATCH | `/api/instances/:id` | user | Rename instance `{ name }` |
| POST | `/api/instances/:id/stop` | user | Stop (stops billing) |
| POST | `/api/instances/:id/start` | user | Start (resets auto-stop) |
| POST | `/api/instances/:id/auto-stop` | user | Set / clear scheduled shutdown `{ hours }` |
| POST | `/api/instances/:id/reimage` | user | Reimage a stopped instance `{ image }` |
| POST | `/api/instances/:id/terminate` | user | Terminate and release inventory |
| GET | `/api/notifications` | user | Notifications + unread count |
| POST | `/api/notifications/:id/read` | user | Mark one as read |
| POST | `/api/notifications/read-all` | user | Mark all as read |
| GET | `/api/wallet` | user | Balance, totals, referral info, ledger |
| PATCH | `/api/wallet/settings` | user | Update low-balance alert threshold |
| POST | `/api/wallet/payments` | user | Create payment `{ amountYuan, channel: alipay\|wechat\|bank }` |
| POST | `/api/wallet/payments/:id/pay` | user | Mock payment success (`PAYMENT_MOCK=1`) |
| POST | `/api/wallet/payments/:id/cancel` | user | Cancel pending payment |
| GET | `/api/wallet/payments` | user | Payment order list |
| POST | `/api/wallet/redeem` | user | Redeem coupon `{ code }` |
| GET / POST | `/api/wallet/invoices` | user | List / request VAT invoice |
| GET / POST | `/api/ssh-keys` · DELETE `/api/ssh-keys/:id` | user | Manage SSH public keys |
| GET / POST | `/api/api-keys` · DELETE `/api/api-keys/:id` | user | Manage developer API keys |
| GET / POST | `/api/team/members` · DELETE `/api/team/members/:id` | user | Manage team members & budgets |
| POST | `/api/inquiries` | public / user | Submit B300 cluster inquiry |
| GET | `/api/inquiries/mine` | user | My inquiries |
| GET | `/api/admin/overview` | admin | KPIs, 7-day revenue, recent transactions |
| GET | `/api/admin/providers` | admin | Upstream provider health |
| GET / PATCH | `/api/admin/inquiries` · `/api/admin/inquiries/:id` | admin | Inquiry pipeline |
| GET / PATCH | `/api/admin/invoices` · `/api/admin/invoices/:id` | admin | Invoice review / issue |
| GET | `/api/admin/payments` | admin | All payment orders |
| GET / POST | `/api/admin/coupons` · PATCH `/api/admin/coupons/:id` | admin | Manage coupons |
| GET / POST | `/api/admin/offerings` · PATCH `/api/admin/offerings/:id` | admin | Manage offerings |
| GET / POST | `/api/admin/users` · `/api/admin/users/:id` · `/api/admin/users/:id/balance` | admin | Users, user detail, balance adjust |
| GET | `/api/admin/instances` | admin | All instances |

## Deploy to Vercel

Live deployment: <https://openb300.vercel.app> (project `openb300`, Vercel Blob store `openb300-state`).

Vercel's current Node backend model runs the whole app as one Function and serves `public/` from the CDN:

- `server.js` is the detected root entrypoint (default-exports a Node request handler) and contains the `@vercel/blob` snapshot logic.
- `public/` is emitted as static output automatically; no rewrites are needed.
- On serverless, SQLite lives at `/tmp/openb300.db` and the process is ephemeral: on cold start the full database is restored from the private blob `openb300/db.sqlite`; after any request that changed data (detected with `total_changes()`) the snapshot is written back.
- Billing ticks are triggered by requests (30 s throttle), while charges always reflect the actual time since `last_billed_at`.
- Snapshot persistence suits demos and low-concurrency usage; for higher write concurrency, move storage to a hosted database such as Turso or Postgres.

Redeploy:

```bash
# First time: link project, create a Blob store, configure env
npx vercel link --yes --project openb300
npx vercel storage create openb300-state --type blob --access private
npx vercel storage connect openb300-state --yes
printf '%s' "$(openssl rand -hex 32)" | npx vercel env add SESSION_SECRET production

# Deploy to production
npx vercel deploy --prod --yes
```

> Do not set `outputDirectory: "public"` in `vercel.json`, otherwise Vercel mistakes `public/app.js` for the server entrypoint. Keep Output Directory on auto-detect in project settings.

## Integrating real capabilities

1. **Upstream compute (RunPod / Vast.ai / Lambda)**: RunPod and Lambda adapters are included — set `RUNPOD_API_KEY` / `LAMBDA_API_KEY` to activate. Implement additional adapters in `src/providers/` (`provision` returns SSH/Jupyter connection info; `start/stop/terminate`) and register them in `createProviders()`.
2. **Own or colocated nodes**: manage nodes with GPUBay's node agent (mTLS gRPC) or GPUStack, then wire an adapter to their control plane.
3. **Real payments**: integrate Alipay / WeChat merchant APIs; after verifying the callback, call `wallet.applyTransaction(userId, amountMicro, { type: 'recharge', ... })`. Set `PAYMENT_MOCK=0` to disable mock payments.
4. **SMS / KYC**: replace the demo code flow with a real SMS provider (GPUBay has China SMS integrations for reference).
5. **Pricing & FX**: prices are stored in RMB; add upstream cost fields and FX rate configuration to compute margin in real time.

## Compliance notes before going live

Payments and nodes in this repository are demo implementations. Before real operation, evaluate at minimum: cross-border payment and FX settlement qualifications (use licensed payment institutions / cross-border settlement channels), ICP/EDI telecom licenses, real-name verification and data-security compliance, upstream resale terms, and local regulations in each hosting region. Migrate to a managed database with backups and auditing for production.

## Roadmap

- Real upstream APIs with price / stock sync and multi-provider scheduling (lowest cost / lowest latency)
- Browser Jupyter / VS Code entrypoints, snapshot / image library
- Reserved, monthly and spot instances; multi-node training orchestration
- Multi-tenant orgs, SSO, approval workflows, budget alerts
- Provider health checks, automatic failover and alerting
- Dedicated network acceleration as a value-added service
- Replace SQLite snapshot persistence with Turso / Postgres for higher concurrency

## References

- GPUBay: <https://github.com/DiWuJi-Club/GPUBay>
- gpu-rental-platform: <https://github.com/TD-ding/gpu-rental-platform>
- Beta9: <https://github.com/beam-cloud/beta9>
- GPUStack: <https://github.com/gpustack/gpustack>
- Nestri: <https://github.com/nestrilabs/nestri>
- Vercel Node Backends: <https://github.com/vercel/vercel/blob/main/skills/vercel-cli/references/node-backends.md>
