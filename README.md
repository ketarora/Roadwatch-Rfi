<div align="center">

# RoadWatch — Highway RFI & Approval-Driven Layer Control

** · Variant B (Live Approval Revocation) · All 3 Stretch Goals Implemented**

**Live Link - https://roadwatch-rfi.onrender.com/**

*Request-for-Inspection workflow for highway packages where the server enforces road-layer order along every metre of chainage, partial approvals split revisions automatically, and progress is computed strictly from approved stretches.*

[![Node.js 22+ & 24](https://img.shields.io/badge/Node.js-22%2B%20%7C%2024-3cd99f?style=for-the-badge&logo=node.js&logoColor=white)](#2-one-command-quickstart)
[![Tests 57/57 Passing](https://img.shields.io/badge/Tests-57%2F57%20Passing-3cd99f?style=for-the-badge&logo=checkmarx&logoColor=white)](#9-automated-test-suite-57-tests--ci)
[![Variant B Revocation](https://img.shields.io/badge/Variant%20B-Live%20Revocation-f45b69?style=for-the-badge)](#4-core-engineering-rules--visual-proofs)
[![Stretch Goals 3/3](https://img.shields.io/badge/Stretch%20Goals-3%2F3%20Shipped-f5b82e?style=for-the-badge)](#7-stretch-capabilities--senior-ui-craft)
[![Docker Ready](https://img.shields.io/badge/Docker-Compose%20Ready-52a8ff?style=for-the-badge&logo=docker&logoColor=white)](#option-b--docker-compose)

[Quickstart](#2-one-command-quickstart) •
[Engineering Rules](#4-core-engineering-rules--visual-proofs) •
[Field Walkthrough](#5-photo-paired-panel--field-walkthrough) •
[Architecture & Schema](#6-system-architecture--data-model) •
[Stretch & 3D Twin](#7-stretch-capabilities--senior-ui-craft) •
[API & Security](#8-api-reference--security-posture) •
[57 Tests](#9-automated-test-suite-57-tests--ci)

</div>

<p align="center">
  <img src="web/public/img/daylight-corridor.jpg" alt="NH-48 Khalapur–Khopoli highway construction corridor with stepped asphalt layers, GSB shoulder and chainage survey stakes" width="100%" />
</p>

---

## 1. Why RoadWatch Exists

On multi-package highway projects, contractors submit Requests for Inspection (**RFIs**) along road chainage (`km+m`, bottom-to-top across 6 structural layers), while progress reports are traditionally compiled manually in disconnected spreadsheets. That disconnect produces three expensive failure modes: upper layers get built over unapproved bases, overlapping approvals double-count kilometres, and failed lab tests rarely roll back reported progress.

**RoadWatch eliminates all three by construction:**

| Failure Mode on Site | RoadWatch Server Guarantee |
| --- | --- |
| Paving WMM over an unapproved GSB gap | **Exact interval algebra (`[fromM, toM)`)** checks every metre of the layer below at creation, submission, *and* decision time — refusing gaps with `409 LAYER_ORDER` and naming the exact hole (`10+500 to 10+700`). |
| Double-counting overlapping progress reports | **Progress is never stored.** Every read computes `coveredLength(union(approved_segments))`, so overlapping or split stretches are counted once and always match the Strip View and PDF report. |
| Two engineers deciding the same RFI simultaneously | **`BEGIN IMMEDIATE` + optimistic `version` guard** (`UPDATE ... WHERE id = ? AND version = ?`) ensures exactly one winner (`200 OK`) and gives the second tab an explicit `409 CONCURRENT_UPDATE`. |
| Failed lab core test discovered weeks after approval *(Variant B)* | **Partial or full revocation** splits `rfi_segments`, drops progress immediately, demotes the RFI badge (`Partly approved` / `Approval revoked`), flags overlapping upper-layer RFIs `at risk`, and auto-clears the flag when the base is re-approved. |
| Tampered or undocumented inspection history | **Append-only `audit_log`** protected at the database engine layer by SQLite `BEFORE UPDATE` / `BEFORE DELETE` `RAISE(ABORT)` triggers. |

<p align="center">
  <img src="docs/media/corridor-3d-twin.jpg" alt="RoadWatch 3D Highway Corridor Digital Twin showing stacked pavement strata, green approved stretches, cobalt under inspection, red revoked block, amber at-risk halo and vertical laser chainage slice" width="100%" />
</p>
<p align="center"><em>Interactive 3D Corridor Twin: all 6 structural strata stacked bottom-to-top along 0+000 → 20+000 with live chainage probing, revoked segments, and at-risk halos.</em></p>

---

## 2. One-Command Quickstart

### Option A — Node 22+ (zero external services, zero native builds)

```bash
npm ci               # once per clone: installs from package-lock.json (exact, reproducible)
npm start            # builds the React UI into web/dist, seeds SQLite on first boot, serves on http://localhost:3000
```

> [!NOTE]
> `node_modules/` is not committed, so a fresh clone must install once. Running `npm start` before that fails with `'vite' is not recognized as an internal or external command` — the fix is `npm ci`, not a global install.

### Option B — Docker Compose

```bash
docker compose up --build   # builds multi-stage Node 22 Alpine container + persistent /app/data volume on :3000
```

> [!TIP]
> **Windows PowerShell users:** if port `3000` is already busy, override it with `$env:PORT = 3100; npm start` (in bash/Linux/macOS use `PORT=3100 npm start`). Set `DEMO_MODE=0` to hide the one-click role picker on the sign-in page.

### Useful Scripts

| Command | Purpose |
| --- | --- |
| `npm start` | Build UI (`vite build`) then start Express API + static SPA on port `3000` |
| `npm run serve` | Start server directly using existing `web/dist` |
| `npm run dev` | Run `node --watch server/index.js` while iterating on backend rules |
| `npm run build` | Bundle React SPA into `web/dist` |
| `npm test` | Run all **59 automated tests** (`node --test`: 29 domain/unit + 30 live HTTP contract) |
| `npm run check` | The full gate CI runs: `npm run build` followed by `npm test` |
| `npm run backup` | Write a consistent snapshot (`VACUUM INTO`) to `data/backups/`, pruning to the newest 14 |
| `npm run seed` | Wipe tables safely (`resetSchema`) and re-seed sample data + site photography (`--fresh` implied) |

### Seeded Demo Accounts (Password: `demo1234`)

| Name | Email | Role | Assigned Scope |
| --- | --- | --- | --- |
| **Vikram Shetty** | `contractor1@bharatinfra.example` | Contractor *(Bharat Infra Pvt Ltd)* | `PKG-1` |
| **Nisha Patel** | `contractor2@saiconstruct.example` | Contractor *(Sai Constructions)* | `PKG-2` |
| **Kabir Menon** | `engineer1@rodic.in` | Engineer *(Rodic Consultants)* | `PKG-1` |
| **Sana Qureshi** | `engineer2@rodic.in` | Engineer *(Rodic Consultants)* | `PKG-2` |
| **Arjun Rao** | `pm@rodic.in` | Project Manager *(Rodic Consultants)* | `PKG-1` & `PKG-2` |
| **Meera Iyer** | `admin@rodic.in` | Administrator *(Rodic Consultants)* | `PKG-1` & `PKG-2` |

---

## 3. Seeded NH-48 Project Telemetry (`PKG-1`)

The fresh seed (`24` RFIs project-wide, `27` chainage segments, `109` immutable audit rows, `5` site inspection photos) boots directly into the exact evaluation scenario on **NH-48 Khalapur–Khopoli (`PKG-1`, `0+000` to `20+000`)**:

<p align="center">
  <img src="docs/media/pkg1-progress-infographic.png" alt="NH-48 PKG-1 layer-wise approval-driven progress bars and telemetry summary" width="100%" />
</p>

```mermaid
xychart-beta
    title "NH-48 PKG-1: Approved km vs. Planned-to-Date km by Pavement Layer"
    x-axis ["Embankment", "Subgrade", "GSB", "WMM", "DBM", "BC"]
    y-axis "Kilometres (km)" 0 --> 15
    bar [12.0, 11.2, 11.2, 6.0, 2.5, 1.0]
    line [13.8, 11.8, 11.4, 6.8, 4.4, 2.4]
```

> **Reading the telemetry above:** `Embankment` (`12.0 km`) and `Subgrade` (`11.2 km`) support `GSB` (`11.2 km`, which intentionally leaves a **200 m gap at `10+500–10+700`**). `DBM` drops from `3.00 km` to **`2.50 km`** because `0+500–1+000` was revoked after core test `DBM-114` failed (`96.1%` vs `98%`), automatically flagging `BC` (`1.00 km`) above it **`at risk`**.

---

## 4. Core Engineering Rules & Visual Proofs

### Rule 1 & 2 — Half-Open Chainage Algebra & Layer-Order Enforcement

Every stretch is stored in integer metres as a half-open interval `[fromM, toM)` in [`server/lib/chainage.js`](server/lib/chainage.js). Adjacent ranges such as `[10000, 10500)` and `[10500, 10700)` touch cleanly without overlap, and `subtract(requested, approved_lower)` returns the exact missing intervals:

<p align="center">
  <img src="docs/media/layer-order-rule.png" alt="Chainage layer-order enforcement diagram showing GSB approved 10+000-10+500 and 10+700-11+000 with missing 10+500-10+700 gap blocking WMM with 409 LAYER_ORDER" width="100%" />
</p>

* **Checked at 3 gates:** creation (`POST /api/rfis`), submission (`POST /api/rfis/:id/submit`), **and** approval (`POST /api/rfis/:id/decide`).
* **Why check at decision time too?** Under Variant B, if `GSB` is revoked while a `WMM` request is already `inspected` in the queue, approving `WMM` is still refused (`409 LAYER_ORDER`) so an upper approval can never outlive its base.

### Rule 3, 4 & 7 — State Machine, Partial Split (`R2`) & Variant B Revocation

<p align="center">
  <img src="docs/media/partial-split-and-revocation.jpg" alt="Partial approval splitting 10+000-10+500 into 0.300 km approved and R2 draft, alongside Variant B DBM revocation flagging upper BC at risk" width="100%" />
</p>

```mermaid
stateDiagram-v2
    [*] --> Draft : Contractor creates (layer order + overlap checked)
    Draft --> Submitted : Contractor submits (rules re-checked)
    Submitted --> Scheduled : Engineer schedules
    Scheduled --> Inspected : Engineer records site inspection
    Inspected --> Approved : Engineer approves full stretch
    Inspected --> PartlyApproved : Engineer approves sub-range (creates R2 Draft for remainder)
    Inspected --> Rejected : Engineer rejects with reason
    Rejected --> Draft : Contractor raises revision R(n+1)
    Approved --> PartlyApproved : Variant B partial revocation
    Approved --> Revoked : Variant B full revocation (flags upper layers at risk)
    PartlyApproved --> Revoked : Variant B revokes remaining approved stretch
```

### Rule 6 — Two Engineers Acting Simultaneously (`BEGIN IMMEDIATE` + Optimistic `version`)

```mermaid
sequenceDiagram
    autonumber
    participant E1 as Engineer 1 (Browser A)
    participant E2 as Engineer 2 (Browser B)
    participant API as Express /api/rfis/:id/decide
    participant DB as SQLite (BEGIN IMMEDIATE)

    Note over E1,E2: Both engineers load PKG-1/EMBANKMENT/0004 (version = 4)
    par Concurrent HTTP POST at the exact same millisecond
        E1->>API: POST decide=approved, version=4
        E2->>API: POST decide=rejected, version=4
    end
    API->>DB: Acquire immediate write lock (Engineer 1 arrives first)
    DB-->>API: UPDATE rfis SET status='approved', version=5 WHERE id=? AND version=4 -> 1 row changed
    API-->>E1: 200 OK (Approved, version=5)
    API->>DB: Engineer 2 checks version=4 !== 5 (or 0 rows changed)
    API-->>E2: 409 CONCURRENT_UPDATE ("Another engineer already acted on this RFI")
```

---

## 5. Photo-Paired Panel & Field Walkthrough

Follow this exact sequence in the UI (or let our automated HTTP panel test run it) to verify every requirement end-to-end with the seeded field data:

| Stage & Site Evidence | Live Field & Panel Walkthrough |
| :---: | :--- |
| <img src="web/public/img/subgrade-survey.jpg" alt="Highway subgrade compaction and surveyor total station" width="320" /><br/><sub>`PKG-1/SUBGRADE/0003` · Total station check</sub> | **1. Contractor & Engineer Inspection Queue**<br/>Sign in as **Kabir Menon** (`engineer1@rodic.in`). Open `PKG-1/SUBGRADE/0003` (`11+200–12+000`, `Inspected`) to review the surveyor total-station evidence, inspect the 5-step lifecycle stepper, and approve or reject directly. Notice `PKG-1/EMBANKMENT/0003` is flagged **`77+ h overdue`** (`> 48 h` SLA). |
| <img src="web/public/img/gsb-compaction.jpg" alt="Compacted GSB layer with straightedge and nuclear density gauge" width="320" /><br/><sub>`PKG-1/GSB/0005/R2` · Straightedge & NDG check</sub> | **2. Exact Layer-Order Gap Refusal (`409 LAYER_ORDER`)**<br/>Sign in as **Vikram Shetty** (`contractor1@bharatinfra.example`) → **New RFI** → select **4. WMM** → enter `10+000` to `11+000`. The modal's live Base-Layer Clearance preview spots the `10+500–10+700` gap immediately; clicking **Create draft** proves the server refuses it with **`GSB not approved on 10+500 to 10+700`**. Change `To` to `10+500`, create, and **Submit for inspection**. |
| <img src="web/public/img/roller.jpg" alt="Vibratory roller compacting highway base course" width="320" /><br/><sub>`PKG-1/WMM/0003` · Compaction verification</sub> | **3. Partial Approval Split (`0.300 km` + `R2`)**<br/>Switch back to **Kabir Menon** → open the submitted `WMM 10+000–10+500` RFI → **Schedule inspection** → **Record inspection** → **Partly approve** → set `10+000` to `10+300` (watch the **Live Split Preview** split into `+0.300 km` green and `0.200 km` rejected) → **Split and record**. WMM progress increases by **exactly `0.300 km`**, and `PKG-1/WMM/0004/R2` (`10+300–10+500`) opens automatically in `Draft`. |
| <img src="web/public/img/core-testing.jpg" alt="Drilled DBM bituminous core sample beside vernier caliper and core rig" width="320" /><br/><sub>`PKG-1/DBM/0001` · Core test DBM-114 evidence</sub> | **4. Variant B — Lab Failure Revocation & Upper-Layer Flagging**<br/>Open **Strip & 3D Twin** (`2`) and toggle **3D Corridor Twin** or zoom `0–6 km`. `PKG-1/DBM/0001` (`0+500–1+000`) renders hatched crimson (`revoked` after core test `DBM-114` failed at `96.1%`), dropping DBM from `3.00` to `2.50 km` and flagging `PKG-1/BC/0001` above it **`at risk`**. Scrub the **As on** date bar back `-30d` to watch DBM restore to `3.00 km` before the revocation! |
| <img src="web/public/img/paving-night.jpg" alt="Night bituminous wearing course paving operation" width="320" /><br/><sub>`PKG-1/BC/0002` · Night BC paving evidence</sub> | **5. Magic-Byte Photo Evidence & Two-Browser Race**<br/>Site photos (`JPEG`, `PNG`, `WebP`, max `2.5 MB`, 8 per RFI) are validated by file-header magic bytes (`415 EVIDENCE_TYPE` if renamed), scoped strictly to the RFI audience, and locked forever once an approval is recorded (`409 EVIDENCE_LOCKED`). Opening an inspected RFI in two tabs and approving in both yields one `200 OK` and one `409 CONCURRENT_UPDATE`. |

---

## 6. System Architecture & Data Model

<p align="center">
  <img src="docs/media/architecture-blueprint.jpg" alt="RoadWatch 4-tier architecture diagram: React SPA, Express + Zod Gateway, Domain Engine, SQLite WAL Storage" width="100%" />
</p>

### Request Flow & Separation of Concerns

```mermaid
flowchart LR
    UI["React 18 SPA<br/>(Register · 2D Strip · 3D Twin · Charts)"] -->|JSON / Binary Photo| GW["Express Router + Zod<br/>(Origin Guard · HttpOnly Cookie · Role Scope)"]
    GW -->|Command| DOM["domain.js<br/>(Chainage Algebra · State Machine · Version Lock)"]
    DOM -->|BEGIN IMMEDIATE| DB[("SQLite WAL<br/>rfi_segments · audit_log ABORT Triggers")]
    DB -->|Read Models| REP["reporting.js & pdf.js<br/>(Progress Union · asOf Time-Travel · PDF 1.4 · CSV)"]
    REP --> UI
```

### Repository Layout

```text
├── Dockerfile & docker-compose.yml   # Multi-stage build, non-root `node` user, readiness probe, 15 s drain
├── .env.example                      # Every supported variable with its default and accepted values
├── .github/workflows/ci.yml          # Linux + Windows × Node 22 & 24 build, 59 tests, boot smoke & SIGTERM drain
├── docs/media/                       # Technical infographics & architecture diagrams
├── scripts/backup.js                 # `npm run backup`: VACUUM INTO snapshot + retention, safe while serving
├── server/
│   ├── index.js                      # Bootstrap: config, logger, listen, EADDRINUSE hints, SIGTERM drain
│   ├── app.js                        # `createApp()` factory: request ids, probes, static SPA, error mapper
│   ├── config.js                     # One validated read of every env var, named errors on bad input
│   ├── api.js                        # Scoped REST endpoints, Zod schemas, Origin CSRF guard, PDF/CSV/photo routes
│   ├── db.js                         # SQLite WAL + schema version, prepared-stmt cache, BEGIN IMMEDIATE, audit triggers
│   ├── seed.js                       # Deterministic NH-48 demo project + panel scenario + seeded site photography
│   └── lib/
│       ├── chainage.js               # Pure integer-metre interval algebra (parse, fmt, union, subtract, covers)
│       ├── domain.js                 # State machine, layer order, overlap rules, partial split, Variant B revocation
│       ├── reporting.js              # Approval-derived progress, strip view, dashboard S-curve, asOf time-travel, CSV
│       ├── pdf.js                    # Zero-dependency PDF 1.4 generator for Weekly Package Progress Reports
│       ├── evidence.js               # Magic-byte image verification, size/count caps, approval locking
│       ├── http.js                   # One error contract: HttpError/zod/too-large/bad-JSON -> status + code
│       ├── log.js                    # text|json logger + one line per request with requestId and duration
│       └── auth.js                   # scrypt salted hashing, HttpOnly cookie sessions, login lockout throttling
├── tests/                            # 59 automated tests (in-memory SQLite rules + live HTTP contract process)
└── web/
    ├── public/img/                   # Dual-theme daylight & night engineering photography
    └── src/
        ├── components/
        │   ├── highway-3d.jsx        # Interactive 3D isometric 6-layer corridor twin (orbit, explode, laser slice)
        │   ├── command-palette.jsx   # Ctrl/Cmd+K instant search across RFIs, chainage & actions
        │   └── rfi-detail.jsx        # 5-step stepper, live dual-range partial splitter, evidence gallery & audit log
        └── pages/                    # login, register (live base-clearance preview), strip (+ PNG export), dashboard, admin
```

### Relational Schema (`rfi_segments` as Unit of Truth)

```mermaid
erDiagram
    USERS ||--o{ USER_PACKAGES : assigned
    PACKAGES ||--o{ USER_PACKAGES : scopes
    PACKAGES ||--o{ RFIS : contains
    LAYERS ||--o{ RFIS : classifies
    USERS ||--o{ RFIS : raises_or_inspects
    RFIS ||--o{ RFI_SEGMENTS : owns_stretches
    RFIS ||--o{ RFI_EVIDENCE : attaches_photos
    PACKAGES ||--o{ PLAN_ENTRIES : schedules
    LAYERS ||--o{ PLAN_ENTRIES : targets

    RFIS {
        text id PK
        text code UK
        int from_m
        int to_m
        text status
        int revision_no
        text root_id
        text parent_id
        int at_risk
        int version "Optimistic concurrency token"
    }
    RFI_SEGMENTS {
        text id PK
        text rfi_id FK
        int from_m
        int to_m
        text status "pending | approved | rejected | revoked"
        text decided_at "Preserved original approval timestamp"
        text revoked_at "Variant B revocation timestamp"
    }
    AUDIT_LOG {
        int id PK
        text at
        text actor_name
        text action
        text old_value
        text new_value "Protected by BEFORE UPDATE/DELETE ABORT triggers"
    }
```

---

## 7. Stretch Capabilities & Senior UI Craft

All three Assignment 4 stretch goals are implemented end-to-end with zero brittle external dependencies:

1. **Historical Time-Travel (`km done as on any past date`)**:
   * Backend `?asOf=YYYY-MM-DD` on `/api/progress`, `/api/strip`, `/api/dashboard`, and `/api/reports/weekly.pdf`.
   * Because `rfi_segments` preserves the original approval timestamp (`decided_at`) separately from `revoked_at`, scrubbing back `-30d` on `PKG-1` accurately restores DBM progress to **`3.00 km`** before the core-test revocation happened.
2. **Weekly Progress PDF per Package (`GET /api/reports/weekly.pdf`)**:
   * Built by [`server/lib/pdf.js`](server/lib/pdf.js) in pure Node (`%PDF-1.4`) with vector KPI cards, layer progress bars, schedule variance, overdue & idle stretch alerts, and recent audit rows — ready in one click on the Progress Dashboard.
3. **Strip View PNG Export & CSV Register Export**:
   * **2x Retina PNG download** directly from Strip View's toolbar, alongside RFC-4180 CSV export (`/api/rfis/export.csv`) with UTF-8 BOM for clean Excel opening.
4. **Dual-Theme Harmony (`Obsidian Telemetry` + `Studio Contrast`) & Keyboard Speed**:
   * Press **`T`** to toggle between deep graphite-and-amber Dark mode and high-contrast Obsidian-Rail + Pure-White Light mode (even switching hero/banner photography from night paving to golden daylight!).
   * Press **`1`–`4`** to jump between views and **`Ctrl+K` / `⌘K`** for the quick-jump Command Palette.
5. **A Register That Reads Like a Spreadsheet — and Prints Like a Report**:
   * Every column header sorts (code, layer, chainage, status, age, contractor, engineer, raised) with `aria-sort` announced to screen readers, so the queue can be re-ordered without re-querying the server.
   * Rows are keyboard targets (`Tab` to a row, `Enter`/`Space` to open), the loading state is a shimmer skeleton rather than a spinner, `prefers-reduced-motion` disables every transition, and `Ctrl+P` on the dashboard or register drops the chrome and prints a clean black-on-white brief.

---

## 8. API Reference & Security Posture

All routes sit under `/api`, validate every body/query with `zod`, scope reads and writes server-side (`actorScope`, `canSeeRfi`, `assertPackageAccess`), enforce same-origin checks on cookie-authenticated mutations, and return structured errors such as `{ "error": "GSB not approved on 10+500 to 10+700", "code": "LAYER_ORDER", "details": { "gaps": [...] } }`.

<details>
<summary><strong>Full REST API Endpoint Table (21 routes)</strong></summary>

| Method | Path | Scope / Role | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server liveness, version, uptime, DB counts (`no-store`) |
| `GET` | `/api/ready` | Public | Readiness: a real query against SQLite, `schemaVersion`; `503` when it fails |
| `POST` | `/api/auth/login` | Public (throttled) | Verify `scrypt` password, issue `HttpOnly`, `SameSite=Lax` `sid` cookie |
| `POST` | `/api/auth/logout` | Any signed-in user | Revoke session row and clear cookie |
| `GET` | `/api/me`, `/api/meta`, `/api/demo-accounts` | Scoped / Public (`DEMO_MODE`) | Current user, packages, layers, personnel |
| `GET` | `/api/rfis?packageId&layerId&status&overdue&atRisk&q` | Scoped by role/package | Filtered RFI register |
| `GET` | `/api/rfis/export.csv` | Scoped by role/package | RFC-4180 CSV register export with UTF-8 BOM |
| `GET` | `/api/rfis/:id` | `canSeeRfi` | Full RFI detail, segments, revisions, evidence metadata, audit log |
| `POST` | `/api/rfis` | Assigned contractor | Raise draft RFI (enforces package bounds, layer order, no overlap) |
| `PATCH` | `/api/rfis/:id` | Owner (`draft` only) | Update draft range/description |
| `POST` | `/api/rfis/:id/submit` | Owner (`draft` → `submitted`) | Re-checks layer order & overlaps at submit time |
| `POST` | `/api/rfis/:id/schedule` | Assigned engineer | `submitted` → `scheduled` |
| `POST` | `/api/rfis/:id/inspect` | Assigned engineer | `scheduled` → `inspected` (with site inspection notes) |
| `POST` | `/api/rfis/:id/decide` | Assigned engineer (`+ version`) | `approved`, `partial` (splits into `R(n+1)`), or `rejected` |
| `POST` | `/api/rfis/:id/resubmit` | Owner | Create revision `R(n+1)` draft after rejection/revocation |
| `POST` | `/api/rfis/:id/revoke` | Assigned engineer | Variant B revocation, drops progress, flags upper layers `at_risk` |
| `POST` | `/api/rfis/:id/evidence` | `canSeeRfi` (until approved) | Raw binary photo upload (`JPEG`/`PNG`/`WebP`, magic-byte verified, max 2.5 MB) |
| `GET` / `DELETE` | `/api/evidence/:id` | Scoped / Uploader (`draft`) | Serve photo (`private` cache) or remove from unsubmitted draft |
| `GET` | `/api/progress`, `/api/strip`, `/api/dashboard` | Assigned package scope | Read models with optional `?asOf=YYYY-MM-DD` time-travel |
| `GET` | `/api/reports/weekly.pdf` | Assigned package scope | Pure-Node PDF 1.4 executive weekly progress report |
| `GET` / `PUT` | `/api/plan` | Manager / Admin (`PUT`) | Read or replace monthly planned km per layer |
| `GET` / `POST` | `/api/admin/audit`, `/admin/users`, `/admin/packages` | Admin / Manager (read) | Immutable audit log viewer, user provisioning, package creation |

</details>

### Security & Integrity Controls

* **`scrypt` passwords** with per-user 16-byte random salts + constant-time `timingSafeEqual` comparison, plus brute-force login throttling (`429 RATE_LIMITED` after 6 failures).
* **Authorization at the API boundary**: contractors cannot read another firm's RFIs or occupy another contractor's package (`403 FORBIDDEN_PACKAGE`); engineers cannot access unassigned packages; managers/admins are read-only on inspection decisions.
* **Cross-origin guard**: browser mutations with mismatched `Origin` headers are refused (`403 BAD_ORIGIN`), paired with `SameSite=Lax` + `HttpOnly` cookies.
* **Append-only audit triggers**: `UPDATE` and `DELETE` on `audit_log` are aborted inside SQLite itself (`RAISE(ABORT)`).

---

## 9. Automated Test Suite (57 Tests) & CI

```bash
npm test
```

All **59 tests** run natively with zero external test frameworks (`node --test`) across an in-memory SQLite domain suite (`29` tests) and a real spawned HTTP contract server (`30` tests, `api.test.js` + `http.test.js`), verified across **Ubuntu & Windows** on **Node 22.x & 24.x** in [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

* **Domain & Chainage Suite (27 tests — `chainage.test.js`, `workflow.test.js`, `invariants.test.js`, `evidence.test.js`)**:
  * Parsing (`12+300`, `0+050`, plain metres), formatting, overlap-once `union`, multi-hole `subtract`.
  * Layer-order refusal (`409 LAYER_ORDER` naming `10+500 to 10+700`), gap fill acceptance, same-layer overlap refusal vs. adjacent stretch acceptance.
  * Partial approval splitting `10+000–10+500` → `0.300 km` approved + `PKG-1/WMM/0001/R2` draft for `10+300–10+500`.
  * State machine role/order guards, contractor isolation, Variant B revocation demoting RFI status, dropping progress, flagging upper layers `at risk`, re-checking base approval at decision time, and clearing `at_risk` on re-approval.
  * Site photo magic-byte validation (`JPEG`/`PNG`/`WebP` vs renamed HTML), 2.5 MB cap, draft-only removal, approval locking, and SQLite `RAISE(ABORT)` audit immutability.
  * Stretch verification: draft strip parity (`draft` never inflates `underInspectionKm`), `asOf` pre-revocation historical restoration, and valid `%PDF-1.4` binary generation.
* **Operations & Contract Suite (16 tests — `http.test.js`)**:
  * `/api/health` vs `/api/ready` (liveness is not readiness), `X-Request-Id` generation and echo-through into error envelopes, `404 NOT_FOUND`, `400 BAD_JSON` for malformed bodies, `413 PAYLOAD_TOO_LARGE`, the `403 BAD_ORIGIN` cross-origin guard, `HttpOnly`/`SameSite=Lax` session cookies, login lockout (`429 RATE_LIMITED`), CSV `Content-Type`/`Content-Disposition`, a real `%PDF-` byte check, `PRAGMA user_version`, and configuration errors that name the offending variable.
* **Live HTTP Contract Suite (14 tests — `api.test.js`)**:
  * Health endpoint, `401 UNAUTHENTICATED` JSON contracts, `403 BAD_ORIGIN` CSRF guard, `401` credential hiding, scoped cookies, `403 FORBIDDEN_ROLE` & `403 FORBIDDEN_PACKAGE`, `400 VALIDATION`, live photo upload/retrieval isolation, SPA HTML vs JSON 404 routing, live `?asOf=` / `/api/reports/weekly.pdf` / `/api/rfis/export.csv`, **simultaneous `Promise.all` two-engineer race (`200` vs `409`)**, and full end-to-end HTTP panel scenario.

---

## 10. Design Decisions & Assumptions

| Decision | Why We Chose It | Known Trade-Off |
| --- | --- | --- |
| **Segment-level truth (`rfi_segments`)** | Partial approvals and revocations both split stretches across distinct statuses. Modelling the segment makes `0.300 km` exact and the Strip View a direct projection. | All state changes flow through `domain.js` transactional helpers rather than raw `rfis` updates. |
| **Progress derived, never stored** | Any cached `approved_km` column goes stale on Variant B revocation. Deriving via `coveredLength(union(approved))` guarantees single-source truth across Dashboard, Strip, and PDF. | O(segments) scan per read; instant at 20–100 km packages, would add materialized snapshots at >500 km. |
| **SQLite WAL via `node:sqlite` + `BEGIN IMMEDIATE`** | Zero-install single-command run (`npm install && npm start`) on any reviewer machine while still enforcing real write locks and DB-level `ABORT` triggers. | Single-node writer concurrency; multi-node horizontal scaling would move to PostgreSQL (`SELECT ... FOR UPDATE`). |
| **Pure-Node PDF 1.4 & High-DPI Canvas 3D Twin** | Keeps dependencies razor-lean (Express, React, Vite, Zod) and immune to headless WebGL/Chromium issues across Linux/Windows/Docker CI. | Custom 3D projection targets highway prism geometry rather than general arbitrary meshes. |

### Assumptions & Scope Boundaries

* Packages default to `0+000–20+000` across the 6 ordered road layers (`Embankment → Subgrade → GSB → WMM → DBM → BC`); admin-added packages of arbitrary lengths are supported automatically.
* Intervals are strictly increasing and half-open `[fromM, toM)` along a single package chainage axis (Variant C realignment / reverse chainage and per-carriageway split tracking are out of scope).
* Evidence accepts `JPEG`, `PNG`, and `WebP` site photos up to `2.5 MB` (8 per RFI) stored unmodified in-row; email/SMS alerts, curing-time Variant A, and minimum-length Variant D are out of scope.

---

## 11. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `EADDRINUSE` on port `3000` | Stop the existing process holding `:3000`, or run `$env:PORT=3100; npm start` (PowerShell) / `PORT=3100 npm start` (bash). |
| `node:sqlite` not found | Upgrade to **Node.js 22.5+** (`22.x` or `24.x`). |
| UI looks stale after editing | Run `npm start` (or `npm run build`) so `web/dist` rebuilds before serving. |
| Want a clean database reset | Run `npm run seed` (`--fresh` wipes tables safely in-process without Windows `EBUSY` unlink errors). |
| `'vite' is not recognized as an internal or external command` | `node_modules/` is missing (fresh clone or new worktree). Run `npm ci`, then `npm start` again. |
| `PORT must be an integer` / `LOG_LEVEL must be one of …` | Config is validated at boot and names the variable it rejected — check `.env.example` for the accepted values. |
| Container shows `unhealthy` | The probe calls `/api/ready`, which runs a real SQLite query; a `503` means the mounted `DB_PATH` is not writable by the `node` user. |
| Need a copy of the data while the server runs | `npm run backup` — `VACUUM INTO` takes a consistent snapshot without stopping the server. |

---

## 12. Configuration & Operations

Every setting is optional; the defaults are what `npm start` uses. Values are parsed and validated once at boot (`server/config.js`); an invalid one stops the process with the variable named. `.env.example` documents the full set.

| Variable | Default | What it does |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Bind interface. `0.0.0.0` only inside a container. |
| `PORT` | `3000` | HTTP port. `0` is treated as the default, so a sandbox that exports `PORT=0` cannot move the demo off 3000; the bound port is logged on boot. |
| `DB_PATH` | `data/roadwatch.db` | SQLite file (WAL, `synchronous=NORMAL`, `busy_timeout=5000`). |
| `DEMO_MODE` | `1` | `0` stops serving `/api/demo-accounts` and the one-click role tiles. |
| `LOG_LEVEL` | `info` | `debug` \| `info` \| `warn` \| `error`. |
| `LOG_FORMAT` | `text` | `text` for a terminal, `json` for a log pipeline. |
| `SLOW_REQUEST_MS` | `500` | Requests above this are logged at `warn`. |
| `SHUTDOWN_GRACE_MS` | `10000` | How long `SIGTERM` waits for in-flight requests before exiting. |
| `TRUST_PROXY` | `0` | Trust `X-Forwarded-For`/`Proto` — only behind a proxy you control. |

### Probes, logs and shutdown

* **`/api/health` is liveness** (process up, cheap counters). **`/api/ready` is readiness** (a real `SELECT` against SQLite, plus `schemaVersion` from `PRAGMA user_version`); it returns `503` when the database cannot answer. The Dockerfile probes `/api/ready`.
* Every request logs one line with `requestId`, method, path, status, duration and the caller's role; `5xx` logs at `error`, anything over `SLOW_REQUEST_MS` at `warn`. Set `LOG_FORMAT=json` for machine-readable lines.
* `X-Request-Id` is generated (or adopted from the caller) and returned on every response — including error envelopes — so a UI toast can be matched to a log line.
* **`SIGTERM`/`SIGINT`** stop accepting connections, drain in-flight requests, close the SQLite handle, and force exit after `SHUTDOWN_GRACE_MS`. `docker compose` allows a 15 s grace period before `SIGKILL`.
* **Backups**: `npm run backup` writes `data/backups/roadwatch-<timestamp>.db` using `VACUUM INTO` (safe while the server is running) and prunes to `BACKUP_KEEP` snapshots (default 14). Restore by stopping the server and copying a snapshot over `DB_PATH`.

### Error contract

Every failure leaves the API in one shape, so the UI never has to guess:

```json
{ "error": "GSB not approved on 10+500 to 10+700", "code": "LAYER_ORDER", "details": { "gaps": [] }, "requestId": "9f1c…" }
```

`VALIDATION`, `BAD_JSON`, `PAYLOAD_TOO_LARGE`, `UNAUTHENTICATED`, `FORBIDDEN_ROLE`, `FORBIDDEN_PACKAGE`, `BAD_ORIGIN`, `RATE_LIMITED`, `LAYER_ORDER`, `NOT_FOUND`, `INTERNAL` — mapped once in [`server/lib/http.js`](server/lib/http.js).
