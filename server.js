// WasteWise • Node 24+ • npm ci && npm start
// The four views share a trusted local workspace. They are not access controls.
'use strict';
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { homedir } = require('node:os');
const MENU = [
  { id: 'p1', name: 'Margherita Pizza', price: 249, category: 'Pizza' },
  { id: 'p2', name: 'Veggie Supreme', price: 299, category: 'Pizza' },
  { id: 'b1', name: 'Classic Burger', price: 149, category: 'Burgers' },
  { id: 'b2', name: 'Aloo Tikki Burger', price: 129, category: 'Burgers' },
  { id: 'd1', name: 'Gulab Jamun', price: 79, category: 'Desserts' },
  { id: 'd2', name: 'Brownie', price: 99, category: 'Desserts' },
  { id: 'd3', name: 'Cold Coffee', price: 119, category: 'Beverages' }
];
const reasons = ['Overproduction','Spillage','Returned','Expired'];
const payments = ['Cash','COD','UPI','Card'];
function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function validQty(n, max) {
  return Number.isInteger(n) && n > 0 && n <= max;
}
function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, ts INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('PLACED','PREPARED','DELIVERED')),
      details TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS waste (
      id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, dish TEXT NOT NULL,
      qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 999), reason TEXT NOT NULL
    );
  `);
  const insert = db.prepare("INSERT INTO orders (id,ts,status,details) VALUES (?,?,'PLACED',?)");
  const advance = db.prepare('UPDATE orders SET status=? WHERE id=? AND status=?');
  const lookup = db.prepare('SELECT status FROM orders WHERE id=?');
  const discard = db.prepare('INSERT INTO waste(ts,dish,qty,reason) VALUES (?,?,?,?)');
  const history = db.prepare('SELECT * FROM orders ORDER BY ts,rowid');
  const waste = db.prepare('SELECT * FROM waste ORDER BY ts,id');
  const active = db.prepare("SELECT * FROM orders WHERE status!='DELIVERED' ORDER BY ts,rowid");
  const unpack = ({details,...row}) => ({...JSON.parse(details),...row});
  return {
    place({table,items,payment='Cash'} = {}) {
      check(['number','string'].includes(typeof table) && /^[1-9][0-9]?$/.test(String(table)), 'Use table 1–99.');
      check(payments.includes(payment), 'Choose a payment method.');
      check(Array.isArray(items) && items.length && items.length <= MENU.length, 'Check your cart.');
      const used = new Set();
      const lines = items.map(item => {
        const dish = MENU.find(m => m.id === item?.id);
        check(dish && !used.has(dish.id) && validQty(item.qty,99), 'Check dish and quantity.');
        used.add(dish.id);
        return {id:dish.id, name:dish.name, price:dish.price, qty:item.qty};
      });
      const total = lines.reduce((v,i) => v+i.price*i.qty,0);
      const details = {table:String(table),items:lines,total,payment};
      const id = 'ORD'+randomUUID(), ts = Date.now();
      insert.run(id,ts,JSON.stringify(details));
      return {id,ts,status:'PLACED',...details};
    },
    move(id,to) {
      check(['PREPARED','DELIVERED'].includes(to), 'Invalid status.');
      const from = to==='PREPARED' ? 'PLACED' : 'PREPARED';
      if (advance.run(to,id,from).changes) return true;
      const row = lookup.get(id);
      check(row, 'Order not found.',404);
      check(row.status===to,'Ticket has changed. Refresh the queue.',409);
      return false;
    },
    log({dish,qty,reason} = {}) {
      check(MENU.some(m=>m.id===dish) && validQty(qty,999) && reasons.includes(reason),'Check dish, portions and reason.');
      discard.run(Date.now(),dish,qty,reason);
    },
    snapshot: () => ({ menu:MENU, orders:history.all().map(unpack), waste:waste.all() }),
    active: () => active.all().map(unpack),
    close: () => db.close()
  };
}

function start() {
  const express = require('express');
  const { Server } = require('socket.io');
  const app = express();
  const server = require('node:http').createServer(app);
  const io = new Server(server);
  const store = openStore(process.env.WASTEWISE_DB || path.join(homedir(),'wastewise.sqlite'));
  app.use(express.json({limit:'32kb'}));
  app.get(['/', '/index.html', '/owner.html', '/kitchen.html', '/waiter.html'], (req,res)=>{
    res.sendFile(path.join(__dirname,'wastewise.html'));
  });
  app.get('/api/menu', (req,res)=>res.json(MENU));
  app.get('/api/service', (req,res)=>res.set('Cache-Control','no-store').json(store.snapshot()));
  app.post('/api/order', (req,res)=>{
    const order = store.place(req.body || {});
    io.emit('order:new',order);
    res.json({ok:true,id:order.id,total:order.total});
  });
  for (const status of ['PREPARED','DELIVERED']) {
    app.post('/api/order/:id/'+status.toLowerCase(), (req,res)=>{
      const {id} = req.params;
      if (store.move(id,status)) io.emit('order:status',{id,status});
      res.json({ok:true});
    });
  }
  app.post('/api/waste', (req,res)=>{
    store.log(req.body || {});
    io.emit('waste:new');
    res.json({ok:true});
  });
  io.on('connection', socket=>socket.emit('order:seed',store.active()));
  app.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    const status = err.status || 500;
    if(status>=500) console.error(err);
    res.status(status).json({ok:false,error: status>=500 ? 'Storage unavailable.' :
      err.type ? 'Check the request format.' : err.message});
  });
  // Keep the unauthenticated development workspace on this machine.
  const port = Number(process.env.PORT || 3000);
  server.listen(port,'127.0.0.1',()=>console.log('WasteWise: http://127.0.0.1:'+server.address().port));
  return {server,io,store};
}
module.exports = {openStore,start};
if(require.main===module) start();
