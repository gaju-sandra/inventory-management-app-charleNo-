# How to start each session

Three separate builds, one per folder. Each one follows the same two sources:

1. `docs/api-contract.md`: the shared map (data, endpoints, roles, rules, offline sync, errors). Read the whole file, including "Proposed changes (backend)" at the end.
2. `index.html`: the approved prototype. Serve the repo root with `python -m http.server 5180` and open `http://localhost:5180/`. It shows every screen, wording and rule.

Rules for all three: work only inside your own folder. Do not edit `index.html`, `docs/` or another part's folder. If the contract looks wrong, write the proposed change at the end of `docs/api-contract.md` under "Proposed changes (<your part>)" and tell the user. Commit only when the user asks.

Suggested order: backend first (the other two need its API), then web and mobile side by side. Web and mobile start on a mock API so they can begin straight away.

---

## Backend session (`backend/`), paste this to start

> Build the Ndeba backend API in `backend/`, following `docs/api-contract.md` (including "Proposed changes (backend)") and the business logic in `index.html` (`splitPays`, `syncCredit`, `dosale`, `dorecv`, `dofix`, `revdo`, `cashOn`, `remList`, `autoRemind`, `reportData`, `sheetsFor`, `seed()`).
> Stack: Node.js 20 + TypeScript, Fastify, Prisma + PostgreSQL, Zod, port 4000.
> Include: every endpoint with admin/staff role checks; no deletes (corrections keep `orig`, reversals); bargain floor `BELOW_MIN`; split payments must add up; credit opens receivables/payables; average cost on receiving; cash-count expected amount; reminders window and auto-SMS queue; activity log on every change; idempotent writes by `clientId` and `POST /sync`; SMS/WhatsApp behind a provider interface (console provider by default); Excel and PDF exports; a seed matching the prototype's sample shop; Vitest tests for the rules; `README.md` with Docker Postgres, migrate, seed, run and demo logins.
> Done when install, migrate, seed, `npm run dev` and all tests work from the README.

## Web admin session (`web/`), paste this to start

> Build the owner's web admin in `web/`, matching the admin side of `index.html` and the API in `docs/api-contract.md`.
> Stack: React + Vite + TypeScript, port 5173, API URL from `VITE_API_URL`, login with phone + PIN.
> Screens: dashboard (greeting band, "Needs your attention" tiles, 3 key numbers, 7-day chart, today by payment method, latest 5 sales); sales (filters, daily totals, bargain discounts, correct/reverse with confirm step, resend receipt); products (flexible clothing types with a picture, owner-only lowest bargain price); payments (owed to suppliers, owed by customers, cash counts); suppliers & customers; reports with Excel/PDF export; users; settings (reminder days, auto SMS, opening float, shop name); activity log; reminders bell.
> Same look as the prototype (copy its CSS tokens, indigo pattern band, Plus Jakarta Sans + Inter), light/dark, English/Kinyarwanda/French from the prototype's `L10N`. A mock API behind a flag until the backend is connected.
> Done when `npm run dev` works, `npm run build` passes and the main screens are checked in a browser.

## Mobile session (`mobile/`), paste this to start

> Build the shop attendant's phone app in `mobile/` with Flutter, matching the staff side of `index.html` (open `http://localhost:5180/#staff-sell`) and the API in `docs/api-contract.md`.
> Stack: Flutter (Dart), Riverpod for state, Drift (SQLite) for local data and an outbox queue, connectivity_plus to detect signal, workmanager for background sync through `POST /sync`, API URL from `--dart-define=API_URL=...`, login with phone + PIN. If Flutter is not installed, guide the user through installing it first.
> Screens: Sell (search, type a code like `TS-101` to jump to the item, category chips, item tiles in the garment's colour); New sale sheet (price agreed with bargain chips and the lowest-price limit, quantity, split payments, customer picker with "+ New customer", promised pay date for credit); receipt after each sale (SMS / WhatsApp / Done); Stock (receive stock by code, supplier picker with "+ New supplier", New item without the owner-only price floor); Alerts (payments due soon with Send reminder / Received, low stock with Reorder); end-of-day cash count with notes and coins.
> Offline first: every write goes to the outbox with a `clientId`, replayed in order when signal returns, with an online/offline pill. Same look as the prototype, light/dark, English/Kinyarwanda/French from `L10N`. A mock API behind a flag until the backend is connected.
> Done when `flutter analyze` is clean, the app runs (Android emulator or Chrome) on the mock API including offline queueing, and the README says how to run it on a phone.
