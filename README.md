# WasteWise — Restaurant orders and food waste

WasteWise connects customer ordering, kitchen prep, delivery and waste tracking. The owner can see delivered sales, open orders, top dishes and discarded portions. The same SQLite file holds orders, waste entries and staff key digests.

[Open the interactive demo](https://muskantiwari4358-collab.github.io/Restaurant_order_managment_system/) · [Forecasting method](#tomorrows-demand-forecast) · [Run locally](#first-run)

The hosted demo uses simulated orders and resets on reload. Run the Node.js app for shared live tickets, authenticated staff stations and persistent SQLite storage.

**Quick tour** — In Owner, open Forecast and expand Past forecasts for a dish. Green bars show reconstructed plans, orange bars show sales. Return to the overview, choose 7 or 28 days under Waste trend and select Daily report to download a CSV.

## Try the demo offline

Download the project ZIP from the `wastewise-dev` branch, unzip it and double-click [docs/index.html](docs/index.html). The sample café opens in a browser without Node.js or staff keys. Use sample data only. Refresh to reset the café.

In one tab, switch to Customer and order a Margherita Pizza and a Cold Coffee. Find your ticket number in Kitchen and mark it prepared. In Waiter, deliver the same ticket. Return to Owner to see ₹368 in additional sales. Preparing the order uses 200 ml of milk, and delivery leaves the stock unchanged.

## First run

Use Node.js 24 or later with npm. From the project directory on the wastewise-dev branch, run the following commands.

```sh
npm ci
node --test
node staff.js owner
node staff.js kitchen
node staff.js waiter
npm start
```

**Run the three staff commands only for setup or intentional key replacement.** Each prints a new random station key once. Keep it private and out of screenshots, chat, source files and Git. There are no default keys. To start the app again, run only `npm start`. If the database path is customized, use the same WASTEWISE_DB value for setup and startup.

## Try an order

Open each station in a separate tab. The app binds to 127.0.0.1 for local development.

| Station | Access | Try this |
| --- | --- | --- |
| [Customer](http://127.0.0.1:3000/) | No key | Add a Margherita Pizza and a Cold Coffee for table 12. The total should be ₹368. |
| [Kitchen](http://127.0.0.1:3000/kitchen.html) | Kitchen key | Mark the placed ticket prepared. |
| [Waiter](http://127.0.0.1:3000/waiter.html) | Waiter key | Mark the prepared ticket delivered. |
| [Owner](http://127.0.0.1:3000/owner.html) | Owner key | Confirm the sales increase, log a spilled drink and check the waste count. |

The kitchen and waiter see only their own queue. The owner sees recorded orders and can log discarded portions. Only the kitchen and waiter can advance tickets. Selecting a payment method records a preference. No funds are transferred.

## Inventory walkthrough

Sign in to **Owner → Inventory**. The ingredients start as **Not counted**. Choose **Count** to enter the physical quantity and reorder level in the displayed units. Use **Update** to receive supplies, discard raw ingredients or replace an estimate with a physical count.

1. Count 1,000 ml of milk and set a reorder level of 600 ml.
2. Place a customer order for two cold coffees. Stock stays at 1,000 ml until the kitchen marks the order prepared.
3. Check Inventory again. At 200 ml per serving, 600 ml remains and a low-stock warning appears.
4. Record a 500 ml delivery of milk using **Receive stock**. The balance rises to 1,100 ml.

The recipe guide uses **example quantities** for all seven dishes. Edit the recipe definitions in inventory.js for a real menu. These changes affect future preparation only. No historical orders are deducted during the upgrade. Each preparation and its ingredient movements commit together. The owner sees the latest 30 movements, including usage before an opening count. A negative estimate flags a recount and does not block service.

The waste log counts discarded finished portions and never deducts ingredients a second time. For extra batches made outside the ticket system, record any untracked ingredient usage through a physical recount. Use **Discard raw ingredients** for spoilage before preparation.

## Waste cost

Use **Owner → Log waste** to enter the ingredient cost for one prepared portion in rupees. Two discarded coffees at ₹32.45 each add ₹64.90. The owner panel ranks dishes by total recorded cost. Each bar shows the dish’s share of the total. Costs are estimates based on staff entries and exclude labour, sales margins and raw inventory discards.

The optional API field `unitCostPaise` accepts integers from 0 to 10,000,000. Blank costs and existing records stay unknown and are counted separately. A recorded zero is included.

## Expiry watch

In **Owner → Inventory**, enter a use-by date with a count or receipt. Each receipt adds a batch. A physical count replaces all batches for that ingredient. For multiple dates, count the first batch and receive each remaining batch separately. Existing balances stay undated until updated.

- Try counting 500 ml of milk dated today and receiving 300 ml dated tomorrow. Both appear in Expiry watch. A cold coffee uses 200 ml from today's batch first. Tomorrow's plan considers only the 300 ml dated tomorrow.
- Dates use the India calendar. Alerts cover overdue batches, today and the following two days. Undated stock is assumed available but has no expiry alert. Check labels and actual stock before preparation.
- Preparation skips expired batches and consumes the earliest remaining dates before undated stock. If the order would need expired stock, preparation pauses for an owner check. The ticket stays open.
- Discard removes the earliest dates first, including overdue batches. Log physical disposal explicitly. For a different disposal order, recount the remaining batches.

## Tomorrow’s demand forecast

Open **Owner → Forecast**. Choose **View sample forecast** to explore 42 simulated service days without inserting any data or using real stock balances. Use **Return to café data** to switch back. The planner is read-only.

### How estimates work

- The server groups delivered quantities by order date in India time, excluding today. It looks back 56 calendar days. A day with at least one valid sale counts as a service day. Missing dishes on those days count as zero. Days without recorded sales are treated as unknown.
- Estimates need 21 service days, at least two matching tomorrow’s weekday and sales within the last week. Each dish must have sales on three or more days. The estimates assume the café opens tomorrow.
- **forecast.js** compares a seven-service-day moving average, weekday ridge regression and a same-weekday average. The last method requires three matching dates and falls back to ridge on sparse validation days. The regression shrinks weekday deviations toward the overall average using a penalty of two. It is implemented in JavaScript with no external model service.
- For each of the latest seven service days, the historical check predicts that day using only earlier records through two days before it. This mirrors the gap between yesterday’s complete sales and tomorrow’s forecast. The method with lower mean absolute error in portions wins for each dish. Ties prefer the moving average, then ridge. These are model selection scores, not an independent accuracy estimate.
- Expand **Past forecasts** to compare rounded plans with actual sales in paired green and orange bars. The table below shows exact quantities and dates. For each of the last seven service days, the replay selects and fits the model again using only history through two days earlier inside the current 56-day window. It skips days without enough history and compares mean absolute error against the rounded seven-service-day average on the same dates. These are reconstructed estimates, not archived predictions.
- Recent overproduction suggests holding back part of a batch for later preparation. The suggested holdback is one seventh of the past week's excess, rounded up and capped at a quarter of forecast portions, rounded down. This rule does not change predicted sales.
- Recipe quantities are summed across forecasted dishes and compared with current inventory. Example recipes, unknown counts, pending orders, stockouts, promotions and staffing can affect the plan. Review quantities before buying ingredients. No order, waste entry or stock movement is created automatically.

## Access and privacy

- Staff keys are shared by station. This local project does not identify individual employees. Running `node staff.js kitchen` again replaces the kitchen key and invalidates that station's prior sessions on their next request.
- Staff sign-in lasts up to eight hours in the current tab. Sign out when finished. Reloading the page clears the tab's token. Restarting the server clears all staff sessions. Switching to the customer menu signs staff out. Ten failed attempts trigger a shared cooldown for the rest of the one-minute window.
- Customer tickets belong to a browser cookie for 24 hours. Tabs in the same browser profile share that cookie. Use separate profiles for different guests. Older tickets created before guest tracking remain visible to authorized staff only.
- Use sample data locally. Before public deployment add HTTPS, individual staff accounts, a shared-device policy and operational monitoring.

## Implementation

- **server.js** serves the shared interface through Express, validates the menu and totals, applies permissions and stores tickets in SQLite. Socket.IO sends a refresh signal without ticket data. The server filters each subsequent read.
- **wastewise.html** implements the four views, sign-in form, cart and dashboard. **staff.js** issues random station keys and manages sessions. The public directory and screenshots below preserve the original interface.
- **Storage** defaults to `~/wastewise.sqlite`. To use another file set `WASTEWISE_DB` to a writable local path outside the repository. Keep one server per database. Set `PORT` to change the port. Back up existing databases before an upgrade. The first run adds an optional guest identifier to existing orders.

## API

Use JSON for POST bodies. Staff requests include the session token as an Authorization bearer header.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | /api/login | Exchange a role and station key for a session |
| POST | /api/logout | Revoke the supplied session |
| GET | /api/menu | Read dish IDs, prices and categories |
| GET | /api/service | Read the current guest or staff view. Only the owner receives inventory, plan and examplePlan |
| POST | /api/order | Place a ticket for table 1–99 using menu IDs and quantities 1–99 |
| POST | /api/order/:id/prepared | Kitchen marks a ticket prepared |
| POST | /api/order/:id/delivered | Waiter records delivery |
| POST | /api/inventory | Owner updates an ingredient using id, kind (count, receive or discard), qty, minimum and current version. Optional expiry uses YYYY-MM-DD on counts and receipts. Stale entries return 409. |
| POST | /api/waste | Owner logs a dish ID, quantity 1–999 and reason |

## Testing

Run `node --test` after installing dependencies. Tests use disposable databases. The interface suite runs the inline client and route handlers with simulated DOM and transport. The HTTP suite uses an ephemeral loopback port and skips when Express or Socket.IO is unavailable. The storage tests cover restarts, order migration and price calculations.

## Private Docker rehearsal

Use a single container and a persistent named volume. Bind the port only to your computer. The image runs as a non-root user. No keys, SQLite database or test data are copied into it.

```sh
docker build -t wastewise:local .
docker volume create wastewise-data
# First setup only. Each of these commands replaces the key for its role.
docker run --rm -v wastewise-data:/data wastewise:local node staff.js owner
docker run --rm -v wastewise-data:/data wastewise:local node staff.js kitchen
docker run --rm -v wastewise-data:/data wastewise:local node staff.js waiter
docker run -d --name wastewise -p 127.0.0.1:3000:3000 -v wastewise-data:/data wastewise:local
```

Check [health](http://127.0.0.1:3000/healthz) and open the customer menu. Use `docker stop wastewise` and `docker start wastewise` to stop and resume. The volume stores /data/wastewise.sqlite. Back up the volume before upgrading. The image listens on all interfaces **inside** Docker. Keep the loopback port mapping. Do not use host networking.

## Browser verification

Run these commands after npm ci in a development checkout. The browser check creates disposable staff keys and an isolated database. It prints the location of screenshots for visual review.

```sh
npm install --no-save --package-lock=false --ignore-scripts playwright@1.56.1
npx playwright install chromium
node browser-check.cjs
```

The check covers the live customer, kitchen, waiter and owner flows at phone, tablet and desktop widths. It checks for horizontal page overflow and JavaScript errors. Before exposing the app to the public, review the screenshots, set up HTTPS, individual staff accounts, a shared-device policy, managed backups and monitoring.

## Original interface screenshots

### Customer Panel

![Customer Panel](docs/screenshots/customer.png)

### Kitchen Panel

![Kitchen Panel](docs/screenshots/kitchen.png)

### Waiter Panel

![Waiter Panel](docs/screenshots/waiter.png)

## Author

Muskan Tiwari

## Waste trend and CSV export

From the owner overview, select **7 days** for daily bars or **28 days** for four weekly bars. The report includes today so far in India and compares portions with the previous period of the same length. Days without entries show zero logged portions. The report covers discarded prepared dishes only.

**Daily report** downloads one row per India calendar date through today so far. It counts delivered tickets by order creation date, portions sold, revenue, discarded portions, known waste cost and portions with missing costs. A blank cost means all waste that day was unpriced. This summary excludes customer details and cannot be imported as a waste log.

**Export CSV** saves the selected period, one row per waste entry. Open the UTF-8 CSV in Excel. Dates use India time and costs are in rupees. Missing costs are blank, while reported zero costs appear as 0.00. The all-time waste ranking below the chart is independent of the date selector.

### Import waste history

Select **Import CSV** on the owner dashboard. Choose a UTF-8 CSV up to 24 KB and check the date range, new portions, costs and skipped rows before selecting **Import new entries**. The file can cover dates outside the chart. Only prepared food waste is imported. Sales, menu prices and inventory are untouched.

Required headers are `date_ist` (YYYY-MM-DD), `dish_id`, `portions_wasted` (0–999) and `waste_reason` (Overproduction, Returned, Spillage or Expired). Optional columns include `dish_name`, `unit_cost_inr` and `total_cost_inr`. Use one line per record. Blank costs stay unknown. Zero-portion rows are ignored. The server rejects invalid files as a whole.

Matching uses India date, dish ID, quantity and reason. Each existing record offsets one matching row in the file, even when the costs differ. To record a separate identical event use **Log waste**. Importing does not correct an existing cost. A preview writes nothing. The server validates the file again on confirmation and rejects stale previews if the proposed additions change.

## Waste prevention

The owner overview shows up to four rule-based suggestions. It separates overdue stock from the next batch due within two days. Recipe examples use the menu definitions and do not certify food safety. When the forecast suggests holding back some portions after overproduction, the panel shows the first batch size for tomorrow.

The waste review highlights the dish and reason with the most discarded portions during the last seven complete India days, excluding any overproduction already shown in the prep suggestion. Its window stays fixed even when the chart shows today or a 28-day period. No suggestion changes stock, orders or forecasts.

## Owner order history

Order activity starts with the eight newest tickets. Filter by Cooking, Ready or Delivered to find an order, then use the button below the list to show more. Times use India Standard Time. Status filters apply only to the ticket list, so sales and waste totals stay consistent.
