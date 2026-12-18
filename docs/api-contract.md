# Ndeba API contract (v1)

Shared agreement between `backend/`, `web/` (owner admin) and `mobile/` (shop attendant app).
The clickable prototype in `index.html` is the behaviour spec: open it with any static server
(for example `python -m http.server 5180`) and copy its flows, wording and rules.

## Stack (default, change only together)
- Backend: Node.js 20 + TypeScript, Fastify, PostgreSQL via Prisma, Zod validation. Runs on `http://localhost:4000`.
- Web: React + Vite + TypeScript. Runs on `http://localhost:5173`. Reads `VITE_API_URL`.
- Mobile: Flutter (Dart), offline-first: Drift (SQLite) for local data and an outbox queue, connectivity_plus to detect signal, workmanager for background sync through `POST /sync`. API base URL from `--dart-define=API_URL=...`.
- Money: integers in the shop currency (RWF), never floats. Dates: ISO 8601 strings; `due` dates are `YYYY-MM-DD`.

## Auth
- `POST /auth/login` `{phone, pin}` -> `{token, user}`. Bearer token on every other call.
- Roles: `admin` (owner, bookkeeper) and `staff` (attendant). Staff may: sell, receive stock, add items, add customers/suppliers, send receipts and reminders, record a customer payment, count cash. Admin-only: correct/reverse entries, pay supplier bills, edit prices and the lowest bargain price, users, settings, reports, exports.

## Core rules (from the prototype)
- Nothing is deleted. A correction keeps `orig` and sets `status: "adjusted"`; a reversal sets `status: "reversed"` and is left out of totals. Every change writes an activity-log row `{ts, who, record, what, from, to, type, note}`.
- Profit = (price - cost) x qty, always computed, never typed.
- A sale's `price` may be lower than the product's `sell` (bargain) but never below `min`; the API rejects it with `422 BELOW_MIN`.
- Split payments: `pays: [{method, amount}]` must add up exactly to the total. Methods: `cash`, `airtel`, `mtn`, `bank`, `credit` (fixed order, used everywhere).
- Any `credit` part on a sale opens a receivable (`due` = promised date, default +7 days); on a stock entry it opens a payable (`due` = supplier's `termsDays`).
- Receiving stock updates the average purchase cost: `(qty*cost + newQty*newCost) / (qty+newQty)`.
- Reminders: open receivables/payables whose `due` is within `settings.remindDays` (default 2) or overdue. If `settings.autoSms` is true, the server queues one SMS per receivable on entering that window.
- Cash count: expected = `settings.float` + cash sales + cash received on receivables - cash paid for stock and bills, for that day.

## Resources and endpoints
All list endpoints accept `?from&to&q&limit&cursor`.

| Resource | Fields | Endpoints |
|---|---|---|
| categories | id, name, shape (`tee`,`shirt`,`trousers`,`dress`,`skirt`,`jacket`,`shoes`,`bag`,`hat`,`other`), codePrefix | `GET/POST /categories` |
| products | id, code (unique, e.g. `TS-101`), name, categoryId, size, color, cost, sell, min, qty, reorderLevel, orderedAt | `GET /products`, `GET /products/by-code/:code`, `POST /products`, `PATCH /products/:id` (admin; logs each field) |
| suppliers | id, name, phone, termsDays | `GET/POST /suppliers`, `PATCH /suppliers/:id` |
| customers | id, name, phone | `GET/POST /customers`, `PATCH /customers/:id` |
| sales | id (`S-1001`), ts, productId, qty, price, listPrice, cost, pays[], customerId, due, byUserId, status, orig, receipt `{via, to, ts}`, clientId | `GET /sales`, `POST /sales`, `POST /sales/:id/correct` (admin), `POST /sales/:id/reverse` (admin), `POST /sales/:id/receipt` `{via: "sms"|"whatsapp", to}` |
| stock entries | id (`R-201`), ts, productId, qty, cost, pays[], supplierId, due, byUserId, status, orig, clientId | `GET /stock-entries`, `POST /stock-entries`, `POST /stock-entries/:id/correct`, `POST /stock-entries/:id/reverse` |
| receivables | id (`C-1`), saleId, customerId, amount, due, status (`open`,`paid`,`cancelled`), paidAt, paidVia[], remindedAt, autoRemindedAt | `GET /receivables`, `POST /receivables/:id/pay`, `POST /receivables/:id/remind` |
| payables | id (`B-101`), stockEntryId, supplierId, amount, due, status, paidAt, paidVia[] | `GET /payables`, `POST /payables/:id/pay` (admin) |
| reorders | productId, qty | `POST /products/:id/reorder` |
| cash counts | id (`K-101`), day, ts, byUserId, float, expected, counted, diff, note, notes `{5000: n, ...}` | `GET /cash-counts`, `GET /cash-counts/expected?day=`, `POST /cash-counts` (note required when diff != 0) |
| reminders | derived list `{kind: "receivable"|"payable", item, daysLeft}` | `GET /reminders` |
| activity log | ts, who, record, what, from, to, type, note | `GET /activity?type=` |
| reports | sales, profit, items, by category, by method, daily totals, stock value | `GET /reports/summary?days=7|30`, `GET /reports/export.xlsx`, `GET /reports/export.pdf` |
| users | id, name, role, title, phone, lastActiveAt | `GET/POST /users` (admin) |
| settings | shopName, currency, float, remindDays, autoSms | `GET/PATCH /settings` |

## Offline sync (mobile)
- Every write from the phone carries a `clientId` (UUID). The server treats a repeated `clientId` as the same request (idempotent) and returns the original record.
- `POST /sync` `{ops: [{clientId, type, payload, ts}]}` -> per-op `{clientId, ok, record | error}`. The phone replays its queue in order when back online.

## Errors
`{error: {code, message}}` with codes such as `BELOW_MIN`, `SPLIT_MISMATCH`, `INSUFFICIENT_STOCK`, `NOTE_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION`.

## Languages and theme
UI strings in English, Kinyarwanda and French (copy the keys from `L10N` in `index.html`; the Kinyarwanda needs a native speaker's review). Light and dark themes. SMS and WhatsApp sending is behind a provider interface with a console/mock provider by default.

## Proposed changes (backend)
Written by the backend session. These fill gaps in v1; they are what `backend/` implements. Nothing above is changed.

1. **List response shape.** Every list endpoint returns `{items: [...], nextCursor: string|null}`. Pass `nextCursor` back as `?cursor=` for the next page. `limit` defaults to 200 (max 1000). `from`/`to` take `YYYY-MM-DD` (shop days, inclusive, Africa/Kigali) or full ISO timestamps. `GET /reminders` and `GET /cash-counts/expected` are not paged (`/reminders` returns `{items}`).
2. **Write bodies.**
   - `POST /sales` `{productId, qty, price?, pays, customerId?, due?, ts?, clientId?}`. `price` defaults to the product's `sell`. A `credit` part needs `customerId`. `due` defaults to sale day + 7.
   - `POST /stock-entries` `{productId, qty, cost, pays, supplierId, due?, ts?, clientId?}`. `due` defaults to day + supplier `termsDays`.
   - `POST /sales/:id/correct` `{qty?, price?, pays, customerId?, due?, note?}`; `POST /stock-entries/:id/correct` `{qty?, cost?, pays, supplierId?, due?, note?}`. `pays` must add up to the new total. `orig` is set once, on the first correction.
   - `POST /sales/:id/reverse`, `POST /stock-entries/:id/reverse` `{note?}`.
   - `POST /receivables/:id/pay`, `POST /payables/:id/pay` `{pays}` (no `credit`, must add up to `amount`). `POST /receivables/:id/remind` `{via?: "sms"|"whatsapp"}`.
   - `POST /products/:id/reorder` `{qty?}` (default `max(reorderLevel*2 - qty, 1)`), sets `orderedAt`.
   - `POST /cash-counts` `{notes: {"5000": n, ...}, counted?, note?, day?, clientId?}`. `counted` is computed from `notes` when given. `day` defaults to today.
   - `POST /products` `{code?, name, categoryId, size?, color?, cost, sell, min?, qty?, reorderLevel?}`. `code` defaults to the next code for the category prefix (`TS-106`); `min` defaults to about 15% below `sell` (prototype `sugMin`). Rules: `sell > cost`, `cost <= min <= sell`.
   - `POST /categories` `{name, shape, codePrefix?}`; `POST /users` `{name, role, title?, phone, pin}` (pin 4-6 digits).
   - Every write also accepts `clientId` (or header `X-Client-Id`).
3. **Offline references.** Any `:id` in a path, and `productId`/`customerId`/`supplierId`/`categoryId` in a body, may be either the server id or the `clientId` of the op that created the record. So the phone can create a customer offline and sell to it on credit before it has the server id.
4. **`POST /sync` op types.** `type` is one of: `sale`, `stock-entry`, `customer`, `supplier`, `customer-update`, `supplier-update`, `product`, `category`, `reorder`, `sale-receipt`, `receivable-pay`, `receivable-remind`, `cash-count`. For ops on an existing record the payload carries `id` (e.g. `{type: "receivable-pay", payload: {id: "C-3", pays: [...]}}`). Op `ts` is used as the record's time (so an offline sale counts on the day it was made; future times are clamped to now). Each op runs in its own transaction; a failed op does not stop later ones. Error per op: `{clientId, ok: false, error: {code, message}}`.
5. **HTTP statuses for errors.** 400 `VALIDATION`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`, 404 `NOT_FOUND`, 409 `DUPLICATE` (product code, contact name, user phone) and `INVALID_STATE` (correcting/reversing a reversed entry, paying a closed bill), 422 `BELOW_MIN`, `SPLIT_MISMATCH`, `INSUFFICIENT_STOCK`, `NOTE_REQUIRED`, `NO_CHANGE`.
6. **Computed fields in responses.** Sales add `amount` (= qty x price) and `profit`; stock entries add `total`. Products add `low` (qty <= reorderLevel). `byUserId` is joined as `byUserName` for display. Roles are lower case: `admin`, `staff`.
7. **Extra endpoints.** `GET /auth/me`; `GET /products/:id`, `GET /sales/:id`, `GET /stock-entries/:id`; `GET /products/next-code?categoryId=` (suggested code for a new item); `PATCH /users/:id` (admin: `{name?, role?, title?, phone?, pin?, active?}`); `GET /messages` (admin): the SMS/WhatsApp outbox with `status` `queued|sending|sent|failed` (receipts, reminders and auto reminders); `GET /health`. `POST /receivables/:id/pay` and `/remind` also accept the sale's id or clientId as `:id`; `POST /sales/:id/receipt` returns the sale plus the `message` text sent.
8. **Who may do what (gaps).** `PATCH /suppliers/:id` and `PATCH /customers/:id`: staff and admin. `POST /categories`: staff and admin (staff may add a new type with an item, as in the prototype). `GET /activity`: admin only. `GET /settings`: everyone; `PATCH /settings`: admin.
9. **Reversing a stock entry** also recomputes the average cost the same way as a correction to qty 0 (the prototype left the cost unchanged); it is refused with `INSUFFICIENT_STOCK` if stock would go below 0.

10. **Shop branding in settings.** `settings` also has `address`, `phone`, `color` (`#RRGGBB`), `receiptNote` (null = leave it off) and `hasLogo`. `PUT /settings/logo` takes the picture itself as the body (`Content-Type: image/png` or `image/jpeg`, at most 1 MB and 2000 x 2000 pixels), `GET /settings/logo` returns it, `DELETE /settings/logo` removes it. Changing settings or the logo is for admins.
11. **Designed receipt.** `GET /sales/:id/receipt.pdf` returns the branded receipt, to open, print or share (for example through the phone's own WhatsApp). `POST /sales/:id/receipt` still sends the text version. Report files use the same branding.
12. **Paging cursor.** `nextCursor` is the id of the last row on the page. Treat it as opaque and send it back as it is.
