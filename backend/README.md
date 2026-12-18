# Ndeba backend

## Where things are

| Folder | What is inside |
|---|---|
| `src/server.ts` | Starts the server and connects every folder below |
| `src/products/` | Items and categories: codes, prices, lowest bargain price |
| `src/contacts/` | Customers and suppliers |
| `src/sales/` | Sell, correct, reverse. `sale.view.ts` = how a sale is sent to the apps |
| `src/receipts/` | `receipt.pdf.ts` = **how the receipt looks**, `receipt.text.ts` = the SMS version |
| `src/stock/` | Receiving stock and the average purchase price |
| `src/credit/` | Customers who owe, supplier bills, reminders |
| `src/cash/` | Cash count. `till.ts` = how much should be in the till |
| `src/reports/` | See below |
| `src/settings/` | Shop name, address, colour, logo, float, reminders |
| `src/activity/` | Reading the activity log |
| `src/messages/` | Where SMS/WhatsApp is sent (only printed for now) |
| `src/sync/` | The offline phone sends its queue here |
| `src/design/` | Look shared by receipts and reports: colours, font, shop header |
| `src/shared/` | Small helpers everyone uses: database, errors, dates, phone numbers, labels, paging |
| `prisma/` | The database tables, their migrations and the first data |

A file ending in `.routes.ts` holds the web addresses (`GET /sales`, `POST /sales`...). Start reading there.

### `src/reports/`
1. `report.data.ts`: gets the numbers from the database
2. `report.tables.ts`: puts them in tables (which columns, which totals)
3. `report.pdf.ts`: **how the PDF looks** (`report.charts.ts` draws its charts)
4. `report.excel.ts`: **how the Excel file looks**
5. `reports.routes.ts`: the addresses that send them

## Commands
- `npm run dev`: start the server on http://localhost:4000
- `npm run db:migrate`: update the database after a change in `prisma/` (stop the server first)
- `npm run db:seed`: add the first data
