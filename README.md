# WasteWise — Restaurant Order Management System

A simple real-time restaurant order management system built with Node.js, Express, and Socket.IO. The project helps customers place orders and allows kitchen and waiter staff to track order status live from separate screens.

## Overview

This system includes three interfaces:

- Customer panel to browse the menu and place orders
- Kitchen panel to view incoming orders and mark them as prepared
- Waiter panel to track prepared orders and mark them as delivered

Orders are broadcast in real time using Socket.IO, so every role sees updates immediately.

## Screenshots

### Customer Panel

![Customer Panel](docs/screenshots/customer.png)

### Kitchen Panel

![Kitchen Panel](docs/screenshots/kitchen.png)

### Waiter Panel

![Waiter Panel](docs/screenshots/waiter.png)

## Features

- Real-time order updates
- Category-based food menu
- Add-to-cart functionality
- Table number input
- Payment method selection
- Kitchen order tracking
- Waiter delivery tracking
- Clean and simple dashboard UI

## Tech Stack

- Node.js
- Express.js
- Socket.IO
- HTML
- CSS
- JavaScript

## Project Structure

```text
restaurant-order-system/
├── docs/
│   └── screenshots/
│       ├── customer.png
│       ├── kitchen.png
│       └── waiter.png
├── public/
│   ├── index.html
│   ├── kitchen.html
│   ├── waiter.html
│   └── style.css
├── server.js
├── package.json
├── package-lock.json
└── README.md
```

## Installation

Use Node.js 24 or later with built-in `node:sqlite`. Check with `node -v` before installing.

```bash
npm install
```

## Run Locally

```bash
npm start
```

The server runs on:

`http://localhost:3000`

## Application Routes

- Customer page: `http://localhost:3000/`
- Kitchen page: `http://localhost:3000/kitchen.html`
- Waiter page: `http://localhost:3000/waiter.html`

## API Endpoints

- `GET /api/menu` - fetch menu items
- `POST /api/order` - place a new order
- `POST /api/order/:id/prepared` - mark an order as prepared
- `POST /api/order/:id/delivered` - mark an order as delivered

## How It Works

1. The customer selects food items and places an order.
2. The server creates the order and sends it to all connected clients.
3. The kitchen panel receives the order and updates it to `PREPARED`.
4. The waiter panel sees the update and marks it as `DELIVERED`.

## Order storage and restart check

SQLite saves orders in ~/wastewise.sqlite, outside the public directory. Set WASTEWISE_DB to a writable file path to use a different database. Use persistent disk storage if hosting the app. Run one server per database.

1. Start the server and place a sample order from the customer page.
2. Stop and restart the server using the same database. Refresh the kitchen page and check that the ticket is still there.
3. Mark it prepared, restart again and check the waiter page.
4. Mark it delivered and refresh. Delivered tickets remain in SQLite but leave the active queue.

The server returns 400 for missing table or empty items, 404 for unknown orders and 409 for invalid status transitions. Repeating the current status is safe.

This is a local demo. Use sample data only. Staff authentication and server-side price verification are still needed before real restaurant use.

## Future Improvements

- Track ingredient use and discarded portions by dish
- Add login for admin, kitchen, and waiter roles
- Add order history and billing
- Add validation and better error handling
- Add mobile-friendly UI improvements

## Author

Muskan Tiwari
