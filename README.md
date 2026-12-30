# WasteWise — Restaurant orders and food waste

WasteWise connects four restaurant screens to a single SQLite database. A customer places an order, the kitchen marks it prepared and a waiter confirms delivery. The owner can see delivered sales, active tickets, top dishes and discarded portions by dish and reason.

## Run locally

Use Node.js 24 or later with npm. From the project folder on the wastewise-dev branch, run these commands.

```sh
npm ci
node --test
npm start
```

Open [the customer menu](http://127.0.0.1:3000/) in a browser. Use the top navigation or open each station in a separate tab.

| Station | Local path | What to try |
| --- | --- | --- |
| Customer | / | Add a Margherita Pizza and a Cold Coffee for table 12. The total should be ₹368. |
| Kitchen | /kitchen.html | Find the ticket for table 12 and mark it prepared. |
| Waiter | /waiter.html | Mark it delivered. |
| Owner | /owner.html | Confirm delivered sales increased by ₹368. Log a spilled drink and refresh to check the waste entry. |

The app binds to 127.0.0.1 for local development. All users can switch views. Use sample data while authentication and role permissions are pending. Payment selection records a preference only. No funds are transferred. Sales reflect delivered ticket totals across all stored orders, not verified payment receipts.

## How it works

- **server.js** runs Express, Socket.IO and SQLite. Prices come from the server menu. A ticket moves from PLACED to PREPARED to DELIVERED.
- **wastewise.html** serves all four views. Socket.IO events trigger a fresh snapshot. A manual refresh and periodic fallback cover lost connections. The browser remembers the latest 100 customer ticket IDs for convenience. Order and waste records live in SQLite.
- **public/** and the screenshots below document the original interface. The current server uses the shared page in the project root.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /api/menu | Menu IDs, categories and rupee prices |
| GET | /api/service | Menu, recorded orders and waste log |
| POST | /api/order | Table 1–99, items with menu IDs and integer quantities 1–99, payment preference |
| POST | /api/order/:id/prepared | Move a placed ticket to the waiter queue |
| POST | /api/order/:id/delivered | Complete a prepared ticket |
| POST | /api/waste | Dish ID, portion count 1–999 and discard reason |

## Tests and storage

Run `node --test` after installing dependencies. Storage tests use disposable databases. The interface test simulates the DOM and transport with a real SQLite store. The HTTP test starts a temporary loopback server and skips when Express or Socket.IO is missing.

SQLite saves orders and discarded portions in `~/wastewise.sqlite`. Set `WASTEWISE_DB` to a different writable path to isolate a trial run. Set `PORT` to change the default port. Run one server per database. Restart it with the same path to verify that pending tickets return and completed tickets remain in the owner's history.

## Next steps

- Add staff sign-in and enforce permissions on the server.
- Track ingredients, prep quantities and cost per discarded portion.
- Add date filters and paginated order history.

## Original interface screenshots

### Customer Panel

![Customer Panel](docs/screenshots/customer.png)

### Kitchen Panel

![Kitchen Panel](docs/screenshots/kitchen.png)

### Waiter Panel

![Waiter Panel](docs/screenshots/waiter.png)

## Author

Muskan Tiwari
