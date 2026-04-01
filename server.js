// server.js
const path = require('path');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);         // <-- attach io to this server
const io = new Server(server);

app.use(express.json());

// Serve /public (HTML, CSS, client JS)
app.use(express.static(path.join(__dirname, 'public'))); // per express docs :contentReference[oaicite:2]{index=2}

// --- In-memory menu (few categories & items) ---
const MENU = [
  { id: 'p1', name: 'Margherita Pizza', price: 249, category: 'Pizza' },
  { id: 'p2', name: 'Veggie Supreme',   price: 299, category: 'Pizza' },
  { id: 'b1', name: 'Classic Burger',   price: 149, category: 'Burgers' },
  { id: 'b2', name: 'Aloo Tikki Burger',price: 129, category: 'Burgers' },
  { id: 'd1', name: 'Gulab Jamun',      price: 79,  category: 'Desserts' },
  { id: 'd2', name: 'Brownie',          price: 99,  category: 'Desserts' },
  { id: 'd3', name: 'Cold Coffee',      price: 119, category: 'Beverages' }
];

// Simple order store (in-memory)
let ORDERS = []; // {id, table, items:[{id,name,price,qty}], total, status}

app.get('/api/menu', (req, res) => res.json(MENU));

app.post('/api/order', (req, res) => {
  const { table, items, total, payment } = req.body;
  const id = 'ORD' + (Date.now()); // simple id
  const order = { id, table, items, total, payment, status: 'PLACED', ts: Date.now() };
  ORDERS.push(order);

  // Broadcast new order to Kitchen & Waiter
  io.emit('order:new', order);

  res.json({ ok: true, id });
});

// Kitchen marks prepared
app.post('/api/order/:id/prepared', (req, res) => {
  const order = ORDERS.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ ok: false });
  order.status = 'PREPARED';
  io.emit('order:status', { id: order.id, status: order.status });
  res.json({ ok: true });
});

// Waiter marks delivered
app.post('/api/order/:id/delivered', (req, res) => {
  const order = ORDERS.find(o => o.id === req.params.id);
  if (!order) return res.status(404).json({ ok: false });
  order.status = 'DELIVERED';
  io.emit('order:status', { id: order.id, status: order.status });
  res.json({ ok: true });
});

// Socket.IO connection logging (helpful for debugging)
io.on('connection', (socket) => {
  console.log('client connected:', socket.id);
  socket.emit('order:seed', ORDERS); // send existing orders on connect
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
