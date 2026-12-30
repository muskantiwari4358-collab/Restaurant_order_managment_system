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
app.use(express.static(path.join(__dirname, 'public')));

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

// WasteWise: Node.js 24+, one local SQLite database per installation.
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { homedir } = require('node:os');
const db = new DatabaseSync(process.env.WASTEWISE_DB || path.join(homedir(), 'wastewise.sqlite'));
db.exec(`CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('PLACED','PREPARED','DELIVERED')),
  details TEXT NOT NULL
)`);
const insert = db.prepare('INSERT INTO orders (id, ts, status, details) VALUES (?, ?, ?, ?)');
const advance = db.prepare('UPDATE orders SET status = ? WHERE id = ? AND status = ?');
const lookup = db.prepare('SELECT status FROM orders WHERE id = ?');
const active = db.prepare("SELECT * FROM orders WHERE status != 'DELIVERED' ORDER BY ts, rowid");

app.get('/api/menu', (req, res) => res.json(MENU));
app.post('/api/order', (req, res) => {
  const { table, items, total, payment } = req.body || {};
  if (!Array.isArray(items) || !items.length || !String(table ?? '').trim()) {
    return res.status(400).json({ ok: false, error: 'Table and items required' });
  }
  const details = { table, items, total, payment };
  const id = 'ORD' + randomUUID();
  const ts = Date.now();
  insert.run(id, ts, 'PLACED', JSON.stringify(details));
  io.emit('order:new', { id, ts, status: 'PLACED', ...details });
  res.json({ ok: true, id });
});

function transition(from, to) {
  return (req, res) => {
    const { id } = req.params;
    if (advance.run(to, id, from).changes) {
      io.emit('order:status', { id, status: to });
    } else {
      const row = lookup.get(id);
      if (!row) return res.status(404).json({ ok: false });
      if (row.status !== to) return res.status(409).json({ ok: false, status: row.status });
    }
    res.json({ ok: true });
  };
}
app.post('/api/order/:id/prepared', transition('PLACED', 'PREPARED'));
app.post('/api/order/:id/delivered', transition('PREPARED', 'DELIVERED'));

io.on('connection', socket => {
  const orders = active.all().map(({ details, ...row }) => ({ ...JSON.parse(details), ...row }));
  socket.emit('order:seed', orders);
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
