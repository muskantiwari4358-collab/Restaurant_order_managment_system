# Restaurant Order Management System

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

## Current Limitation

The project currently stores orders in memory, so all order data is lost when the server restarts.

## Future Improvements

- Add MongoDB or MySQL for persistent storage
- Add login for admin, kitchen, and waiter roles
- Add order history and billing
- Add validation and better error handling
- Add mobile-friendly UI improvements

## Author

Pragya Tiwari
