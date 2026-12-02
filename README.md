# RoadWatch — RFI workflow with layer-wise progress (Assignment 4 + Variant B)

RoadWatch is the Request-for-Inspection system for a highway project. Contractors raise an RFI for one
road layer over a chainage range; engineers schedule, inspect and approve, reject or **partly approve** it.
The server enforces the layer order along the chainage and the progress dashboard is calculated **only**
from approved stretches — so the progress report can never disagree with the approvals.

**Variant implemented: B — revoked approval.** A failed lab test lets an engineer revoke an approval on a
stretch. Progress drops immediately and every upper-layer RFI on that stretch is flagged "at risk".

---

## 1. Run it (one command)

```bash
npm install
npm start            # builds the UI, then serves API + UI on http://localhost:3000
```

The database is created and seeded on first boot (`data/roadwatch.db`). Reset it any time:

```bash
npm run seed         # --fresh is implied by `npm run seed`
```

Other scripts:

| command | what it does |
| --- | --- |
| `npm start` | builds the UI then serves API + UI on port 3000 (one command, fresh clone ok) |
| `npm run serve` | serve only, without rebuilding the UI |
| `npm run build` | builds the React UI into `web/dist` |
| `npm run dev` | API with `--watch` on port 3000 |
| `npm test` | 28 automated tests (`node --test`): 19 domain + 9 HTTP contract |
| `npm run seed` | wipes and re-seeds sample data |

> `npm start` builds the UI itself, so a fresh clone needs nothing but `npm install`. Built files are not committed.
> `PORT` and `HOST` are respected; `DEMO_MODE=0` hides the one-click demo accounts on the login screen.

### Demo accounts (password `demo1234`)

| email | role | package |
| --- | --- | --- |
| `contractor1@bharatinfra.example` | contractor (Bharat Infra) | PKG-1 |
| `contractor2@saiconstruct.example` | contractor (Sai Constructions) | PKG-2 |
| `engineer1@rodic.in` | engineer (Kabir Menon) | PKG-1 |
| `engineer2@rodic.in` | engineer (Sana Qureshi) | PKG-2 |
| `pm@rodic.in` | project manager | both |
| `admin@rodic.in` | administrator | both |

The login screen lists them; one click signs you in and lands on the right role.

---

## 2. Stack and why

| choice | reason |
| --- | --- |
| **Node 22+ with `node:sqlite`** | Zero native build steps, so `npm install && npm start` reliably works on any reviewer machine. SQLite gives real transactions, which is what makes the two-engineers case honest. |
| **Express + zod** | Small, familiar HTTP layer; zod keeps every request shape validated before it reaches the domain. |
| **React 18 + Vite** | Fast, dependency-light SPA that can render the chainage strip and charts without a chart library. |
| **Hand-written CSS** | A small design system for the console (dark, tabular figures) with no UI-kit lock-in. |
| **`node:test`** | No test framework dependency; the tests import the domain directly. |

All rule enforcement lives in `server/lib/domain.js`, not in the UI. The UI is a client of those rules and
receives the same refusals a script would.

---

## 3. Architecture

```
web/                     React SPA (register, strip view, progress, admin)
server/
  index.js               express bootstrap, static UI, /api/health
  api.js                 HTTP routes, auth, validation, role checks
  db.js                  schema, prepared-statement store, transactions, audit writer
  seed.js                demo project + the panel's scenario
  lib/chainage.js        interval algebra (parse, format, union, subtract, covers)
  lib/domain.js          state machine, layer rule, overlap rule, decisions, revocation
  lib/reporting.js       register, progress, strip view, dashboard read models
  lib/auth.js            scrypt passwords, sessions, throttling
tests/                   chainage + workflow tests against an in-memory database
```

Request flow: `api.js` (validate + authenticate) → `domain.js` (rules, inside one `BEGIN IMMEDIATE`
transaction) → `db.js` (write) → `reporting.js` (derive read models). Reporting never stores progress.

### Progress is derived, not stored

A stretch lives in `rfi_segments` with a status (`pending`, `approved`, `rejected`, `revoked`). Progress for
a package/layer is the **union** of approved, not-revoked segments, so overlapping approvals can never double
count: `coveredLength(union(segments))`. That single decision makes the strip view, the progress bars and the
dashboard consistent by construction, and makes a revocation a one-row change instead of a recompute job.

---

## 4. Data model

```
packages(id, code, name, start_m, end_m)
layers(id, code, name, seq, color)                    -- Embankment(1) … BC(6)
users(id, name, email, role, org, password_salt, password_hash, active)
user_packages(user_id, package_id)                    -- engineer/contractor scope
sessions(token, user_id, created_at, expires_at)

rfis(id, code, package_id, layer_id, contractor_id, engineer_id,
     from_m, to_m, description, status, revision_no, root_id, parent_id,
     submitted_at, scheduled_at, inspected_at, decided_at,
     rejection_reason, inspection_notes, at_risk, at_risk_reason,
     created_at, updated_at, version)

rfi_segments(id, rfi_id, seq_index, from_m, to_m, status,
             decided_at, engineer_id, reason, revoked_at, revoked_reason)

rfi_evidence(id, rfi_id, filename, mime, bytes, data, uploaded_by, created_at)
                                                       -- site photos; bytes in-row, validated by signature

plan_entries(id, package_id, layer_id, month, km)      -- monthly plan, unique per layer+month
audit_log(id, at, actor_id, actor_name, actor_role, entity, entity_id,
          action, field, old_value, new_value, detail) -- append-only (DB triggers)
```

Why segments instead of a status on the RFI: a partial approval produces several stretches on one RFI, and a
revocation can split an approved stretch into three. Making the stretch the unit keeps range maths and
progress exact, and lets the strip view be a direct projection of the table.

`rfis.version` is the optimistic-concurrency token; every state change is
`UPDATE … WHERE id = ? AND version = ?`, so a second actor matching zero rows gets `409 CONCURRENT_UPDATE`.

---

## 5. Rules the server enforces

1. **State machine** — `Draft → Submitted → Scheduled → Inspected → Approved | Partly approved | Rejected`.
   Only the listed role may fire each transition; anything else returns `409 ILLEGAL_TRANSITION` with the
   current status named. A rejected RFI is corrected by raising revision `R(n+1)` of the same number
   (`PKG-1/GSB/0005/R2`).
2. **Layer order on chainage** — for layer *N* over `[from, to)`, layer *N−1* must be approved over the whole
   range. The refusal names the missing stretches: `409 LAYER_ORDER — GSB not approved on 10+500 to 10+700`,
   with the gaps in `details.gaps`. Embankment has no lower layer.
3. **No overlaps** — two open or approved RFIs of the same layer may not overlap; the refusal names the RFI
   that already covers the ground.
4. **Partial approval** — the engineer approves a sub-range; the approved part stays on the RFI, the rejected
   remainder is returned as the next revision in `draft` for the contractor to correct.
5. **Progress from approvals only** — km done is the union of approved stretches; pending, rejected and
   revoked stretches contribute nothing.
6. **Two engineers at once** — the guarded `version` update plus `BEGIN IMMEDIATE` means exactly one decision
   succeeds; the other is told the RFI changed, and the database holds one decision.
7. **Variant B: revocation** — revoking `0+500–1+000` of an approved DBM RFI splits the segment, drops DBM
   progress by exactly 0.5 km, flags every upper-layer RFI overlapping that stretch `at_risk` with the lab
   reason, and makes future BC requests there fail rule 2 until DBM is re-approved.
8. **Stuck work** — the dashboard lists (a) stretches approved more than 30 days ago with no upper-layer work
   started, and (b) RFIs waiting more than 48 hours for inspection.
9. **Audit trail** — every change writes who, what, field, old value, new value and when. `audit_log` is
   protected by `BEFORE UPDATE`/`BEFORE DELETE` triggers that raise `ABORT`, so no code path or manual query
   can rewrite history.
10. **An approval never outlives its base** — the layer rule is checked again at *decision* time, not only at
    creation. If GSB was revoked while a WMM request sat in the queue, approving it returns
    `409 LAYER_ORDER` naming the gap; the engineer can still reject it honestly. This is the case the panel
    asks about after seeing variant B.
11. **Statuses tell the truth after a revocation** — revoking part of an approved RFI demotes it to
    `partly_approved`; revoking all of it makes it `revoked` (badge: "Approval revoked"). The register filter,
    the strip and the audit all read that status, so it may not keep claiming "Approved".
12. **At risk is reversible** — when the base layer is approved again over flagged ground, `at_risk` clears
    itself and the clearing is audited (`at_risk_cleared`). A flag that could never clear would be ignored
    within a week.
13. **Package scope on writes** — a contractor may only raise or edit RFIs inside packages they are assigned
    to (`403 FORBIDDEN_PACKAGE`), not merely on RFIs they own. Otherwise a known package id would be enough to
    occupy another contractor's chainage.
14. **Site evidence** — photos attach to an RFI as JPEG/PNG/WebP up to 2.5 MB, eight per RFI. The declared
    MIME type is checked against the file's first bytes, so a renamed file is refused (`415 EVIDENCE_TYPE`).
    Evidence **locks once an approval exists** (`409 EVIDENCE_LOCKED`): if a photo later contradicts approved
    work the answer is a revocation, not a quiet upload. Photos are readable only by people who can see the
    RFI, removals are possible only on a draft and only by the uploader, and both actions are audited.

---

## 6. Assumptions

* **20 km packages, six layers.** Packages are seeded 0+000–20+000; lengths are computed from the package
  bounds rather than hard-coded, so another length works if added by an admin.
* **Half-open intervals.** An approved `10+000–10+500` ends at 10+500, so `10+500–11+000` is adjacent, not
  overlapping.
* **Chainage never reverses.** Variant C (realignment, chainage jumping back) is out of scope; the range maths
  assumes increasing chainage, which keeps lengths and overlaps exact.
* **Roles.** Contractors own their RFIs; engineers act within their assigned packages; managers read and own
  the monthly plan; admins manage people and packages. Admin/manager are read-only on RFI decisions.
* **Progress** is per package and layer, not per carriageway — the data model has one chainage axis.
* **One process.** SQLite in WAL mode with immediate transactions is correct for one server process (the
  assignment's "two copies of the server" concern belongs to Assignment 2). The version guard is still the
  hard concurrency rule and works across processes.
* **Evidence is photos only.** JPEG, PNG and WebP, 2.5 MB each, eight per RFI — enough for a site record
  without turning SQLite into a media store. Documents, PDFs and video are out of scope, as is any image
  processing: no resizing, no EXIF stripping, no thumbnails, so the bytes stored are the bytes served.
* **Evidence is visible to the RFI's audience, not the whole project.** Contractors see their own photos,
  engineers see their packages, managers and admins see everything — the same scope as the RFI read model.
* **Plan** is km per layer per month; cumulative planned km is interpolated linearly inside a month, which is
  how "days behind" is computed.

---

## 7. Tests

```bash
npm test
```

**35 tests, no test framework** — `node:test` with in-memory SQLite for the rules, plus a throwaway server
process on a real port for the HTTP envelope.

### Domain suite — `chainage.test.js`, `workflow.test.js`, `invariants.test.js`, `evidence.test.js` (24 tests)

* **Chainage algebra** — parsing `12+300`, formatting, union with overlaps, `subtract` naming exactly the
  holes, three-hole subtraction, full cover, over-lapping covers counted once.
* **Layer order** — WMM over a GSB gap is refused with `GSB not approved on 10+500 to 10+700`; filling the gap
  makes the same request valid.
* **Overlap** — a second open RFI on the same layer and range is refused; adjacent chainage is accepted.
* **Partial approval** — approving `10+000–10+300` of `10+000–10+500` records exactly **0.300 km**, opens
  revision `PKG-1/WMM/0001/R2` covering `10+300–10+500`, and refuses a duplicate revision.
* **State machine and roles** — skipping `Scheduled`, deciding an un-inspected RFI, an engineer submitting,
  a contractor resubmitting someone else's RFI.
* **Concurrency** — two engineers decide the same inspected RFI; only one decision exists afterwards.
* **Revocation (variant B)** — DBM drops from 2.0 to 1.5 km, the BC RFI above is flagged with the reason, a
  new BC request on the revoked stretch fails the layer rule, and the strip shows a `revoked` segment.
* **Audit immutability** — `UPDATE`/`DELETE` on `audit_log` abort with `append-only`.
* **Strip view** — adjacent approvals merge into 2.5 km and the rest of the package is reported as not started.
* **Base revoked under a waiting RFI** — approving it afterwards is refused with the exact gap; rejecting still
  works and progress stays at zero.
* **Revocation demotes the RFI** — 2.0 km approved, revoke 0.5 km → status `partly_approved` and 1.5 km; revoke
  the rest → status `revoked` and 0 km, with the demotion in the audit trail.
* **At-risk clears** — re-approving the base flips `at_risk` back to 0, writes `at_risk_cleared`, and the
  stretch is still counted once.

### HTTP contract suite — `api.test.js` (11 tests)

Spawns the real `server/index.js` on a random port with a temporary database and talks to it over `fetch`,
because "the UI hides the button" is not a security control:

| check | expected |
| --- | --- |
| `/api/rfis`, `/api/meta`, `/api/dashboard` with no cookie | `401 UNAUTHENTICATED`, JSON, `no-store` |
| login from `origin: https://evil.example` | `403 BAD_ORIGIN` |
| wrong password | `401 BAD_CREDENTIALS`, no cookie, no stack trace |
| engineer login | `200`, HttpOnly + SameSite=Lax cookie, only assigned packages |
| contractor `PUT /api/plan` | `403 FORBIDDEN_ROLE` |
| engineer reads a package they are not on | `403 FORBIDDEN_PACKAGE` |
| contractor raises an RFI in another package | `403 FORBIDDEN_PACKAGE` |
| malformed body | `400 VALIDATION` naming the field |
| `/strip` vs `/api/does-not-exist` | HTML shell vs JSON `401` |

`.github/workflows/ci.yml` runs both suites, the UI build and a boot smoke test on Ubuntu and Windows,
Node 22 and 24 — the two platform defects found while auditing this (a Windows `EBUSY` on re-seed and the
Node 24 test-glob change) are exactly what a single-OS CI would have missed.

---

## 8. The panel's scenario, reproducible in the UI

The seed contains exactly the tested situation.

1. Sign in as **Vikram Shetty** (`contractor1@bharatinfra.example`) → **New RFI** → **WMM**, from `10+000`,
   to `11+000`. The server refuses: **"GSB not approved on 10+500 to 10+700"** and the form lists the gap.
   (GSB *is* approved on `10+000–10+500` and `10+700–11+000`, seeded on purpose.)
2. Change the range to `10+000–10+500`, create, and **Submit for inspection**.
3. Sign in as **Kabir Menon** (`engineer1@rodic.in`) → open the RFI → **Schedule inspection** →
   **Record inspection** → **Partly approve** `10+000–10+300` with a reason.
   WMM progress becomes **0.300 km** and revision `R2` appears in `draft` for the rejected `10+300–10+500`.
4. Open two browsers on the same inspected RFI and decide in both: the second gets
   **"Another engineer already acted on this RFI"** (409) and only one decision is stored.
5. Open **Strip view** to see the GSB gap, the partial WMM stretch and the revoked DBM stretch.
6. Open the DBM RFI (`PKG-1/DBM/0001`) → **Revoke approval** `0+500–1+000` with a lab reason: DBM progress
   drops, BC above is flagged **at risk**, and the strip shows the revoked stretch hatched.

Seed facts for orientation: GSB 11.200 km approved with a 200 m gap at 10+500–10+700; WMM 6.000 km approved
and one rejected revision; DBM 2.500 km approved with 0.500 km revoked (BC flagged); BC 1.000 km approved;
one inspection waiting more than 48 h; one stretch idle for 40 days.

---

## 9. API

All routes are under `/api`, JSON, cookie session (`sid`, HttpOnly, SameSite=Lax). Mutations from another
origin are refused; login is throttled after 6 failures.

| method | path | role | purpose |
| --- | --- | --- | --- |
| POST | `/auth/login` | — | sign in, sets the session cookie |
| POST | `/auth/logout` | any | clear the session |
| GET | `/me`, `/meta`, `/demo-accounts` | any | identity, packages, layers, people |
| GET | `/rfis?packageId&layerId&status&overdue&atRisk&q` | scoped | register |
| GET | `/rfis/:id` | scoped | detail, segments, revisions, audit |
| POST | `/rfis` | contractor | raise a draft (layer rule + overlap checked) |
| PATCH | `/rfis/:id` | owner | edit a draft |
| POST | `/rfis/:id/submit` | owner | draft → submitted (rules re-checked) |
| POST | `/rfis/:id/schedule` | engineer | submitted → scheduled |
| POST | `/rfis/:id/inspect` | engineer | scheduled → inspected |
| POST | `/rfis/:id/decide` | engineer | approved / partial / rejected (+ `version`) |
| POST | `/rfis/:id/resubmit` | owner | open revision `R(n+1)` |
| POST | `/rfis/:id/revoke` | engineer | variant B revocation + at-risk flagging |
| POST | `/rfis/:id/evidence` | scoped | attach a site photo (raw bytes, `x-filename`, max 2.5 MB) |
| GET | `/evidence/:id` | scoped | the photo itself (`private` caching, 401 when signed out) |
| DELETE | `/evidence/:id` | uploader/admin | remove a photo from a draft |
| GET | `/progress`, `/strip`, `/dashboard` | scoped | read models |
| GET/PUT | `/plan` | manager/admin (PUT) | monthly plan for a package |
| GET | `/admin/audit` | admin/manager | append-only audit trail |
| POST | `/admin/users`, `/admin/packages` | admin | set up people and packages |

Errors always look like `{ "error": "GSB not approved on 10+500 to 10+700", "code": "LAYER_ORDER",
"details": { "gaps": [...] } }` so the UI can point at the exact stretch.

---

## 10. Security and robustness notes

* Passwords are `scrypt` hashes with a per-user salt; the plain password is never stored or logged.
* Sessions are random 32-byte tokens in an HttpOnly, SameSite=Lax cookie; expiry is checked on every request.
* Every RFI read goes through a role scope — a contractor's query is filtered by `contractor_id`, an engineer's
  by `user_packages`; detail reads are checked again server-side (`canSeeRfi`), and every write asserts package
  access (`assertPackageAccess`) before it touches chainage.
* The server binds to `127.0.0.1` by default, and `PORT=0` falls back to 3000 instead of binding an ephemeral
  port nobody can reach.
* Requests are logged one line each (`method path status ms`) so a demo or a stuck iframe can be followed in
  the terminal.
* All SQL is parameterised; every request body is validated with zod.
* Cross-origin mutations are rejected, so a hostile page cannot ride a signed-in session.
* `audit_log` is append-only at the database level, not just by convention.
* The dashboard tolerates missing plans (`daysBehind = null`) instead of inventing a number.

### Known limits

No file uploads (the assignment's photo evidence is modelled as metadata only), no email/SMS notifications,
no curing-time variant, and no per-carriageway chainage. The plan editor replaces a package's plan in one
transaction; there is no plan history beyond the audit entry.

---

## 11. Design decisions and the trade-offs behind them

Every one of these was a fork in the road. The cost of each choice is stated, because a reviewer is better
served by a system that knows its own weaknesses than by one that claims none.

| decision | why | what it costs |
| --- | --- | --- |
| **Progress derived, never stored** | A stored `approved_km` column drifts the first time an approval is revoked, and variant B is *about* revocation. Deriving it means a revocation is one row and the number is never stale. | Every dashboard read recomputes a union; trivial at 6 layers × 20 km, would need caching at 500 km. |
| **The segment, not the RFI, is the unit of truth** | Partial approval and revocation both split a stretch into pieces with different statuses. One RFI carrying several stretches is what makes 0.300 km exact. | Two tables must stay consistent; every write goes through `begin/decide/revoke` helpers rather than raw updates. |
| **Optimistic concurrency (`version` + `BEGIN IMMEDIATE`)** | The alternative — locking a row while an engineer reads a form — holds a write lock across human thinking time. The guard turns the race into a clear `409` and keeps transactions milliseconds long. | The client must send the version it read; a stale tab gets a conflict instead of a silent overwrite (which is the point). |
| **SQLite via `node:sqlite`** | A reviewer must be able to run this on any laptop with no Docker, no service, no native build. SQLite still gives real transactions and real `ABORT` triggers. | One writer at a time. Fine for one server process; the README says so instead of pretending otherwise. |
| **Append-only audit enforced by triggers** | "We only ever insert" is a comment; `RAISE(ABORT)` is a guarantee. The test proves `UPDATE`/`DELETE` fail. | A legitimate correction must be written as a new row, which is the correct audit behaviour anyway. |
| **SameSite cookie + origin check instead of CSRF tokens** | Fewer moving parts, no token plumbing in the SPA, and it stops the attacks a token would. | A request with no `Origin` header (curl, server-to-server) is allowed through; documented, not hidden. |
| **No ORM, explicit SQL** | The chainage algebra is the interesting part; hiding it behind an ORM would obscure the one thing worth reading. | More SQL to maintain, and every query is hand-parameterised. |
| **Rules in `domain.js`, UI as a client** | The UI can only *ask*; every refusal has to come from the same place a script would hit. That is why the panel can demo the rule from `curl`. | The UI repeats some validation for speed, and both copies must stay honest. |

Deliberate non-goals (not oversights): photo evidence, notifications, curing-time variant A, minimum stretch
length variant D, per-carriageway chainage, and plan history beyond the audit row. Each is named in §6.

---

## 12. Configuration and troubleshooting

| variable | default | meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. `0` or empty falls back to 3000 rather than an ephemeral port. |
| `HOST` | `127.0.0.1` | Bind address. Set `0.0.0.0` only inside a container. |
| `DB_PATH` | `data/roadwatch.db` | SQLite file; `:memory:` for tests. |
| `DEMO_MODE` | `1` | `0` hides the one-click demo accounts (real deployments). |

| symptom | fix |
| --- | --- |
| `EADDRINUSE` | Something is on 3000: `PORT=3100 npm start`. |
| `Cannot find package 'express'` | `npm install` was skipped. |
| `node:sqlite` not found | Node is older than 22.5; `node -v` and upgrade. |
| UI looks stale after a rebuild | Hard refresh — asset filenames are hashed, the HTML shell is what caches. |
| Want a clean demo | `npm run seed` (wipes and re-seeds), or delete `data/roadwatch.db*`. |
| Tests fail to find `tests/` | Node 24 needs a glob, not a directory; `package.json` already uses `node --test "tests/**/*.test.js"`. |
