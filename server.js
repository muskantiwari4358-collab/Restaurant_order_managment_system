// WasteWise • Node 24+ • npm ci && npm start
// Run node staff.js <role> locally to issue each station key.
'use strict';
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { access, filename, issue, digest } = require('./staff');
const {inventory}=require('./inventory');
const {forecast,example,recommendations}=require('./forecast');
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
// WasteWise exports use single-line cells. Reject broken quoting instead of shifting columns.
function csvLine(line,row){
  const fields=[];
  let pos=0;
  while(pos<=line.length){
    const match=/^(?:"((?:[^"]|"")*)"|([^",]*))(,|$)/.exec(line.slice(pos));
    check(match && fields.length<32,'Row '+row+': invalid CSV format.');
    fields.push((match[1]===undefined?match[2]:match[1].replaceAll('""','"')).trim());
    if(!match[3])break;
    pos+=match[0].length;
  }
  return fields;
}
const localDate=ts=>new Date(ts+19800000).toISOString().slice(0,10);
function parseWasteCSV(csv){
  check(typeof csv==='string' && Buffer.byteLength(csv)<=24576,'Choose a CSV up to 24 KB.');
  const lines=csv.replace(/^\uFEFF/,'').split(/\r\n|\n|\r/);
  const header=csvLine(lines.shift(),1);
  check(new Set(header).size===header.length && ['date_ist','dish_id','portions_wasted','waste_reason'].every(k=>header.includes(k)),
    'Use a WasteWise CSV with date_ist, dish_id, portions_wasted and waste_reason.');
  const entries=[];
  let zero=0;
  const today=localDate(Date.now());
  for(const [index,line] of lines.entries()){
    if(!line.trim())continue;
    const row=index+2,fields=csvLine(line,row);
    const valid=(ok,msg)=>check(ok,'Row '+row+': '+msg);
    valid(fields.length===header.length,'column count differs from header.');
    const get=k=>fields[header.indexOf(k)]??'';
    const date=get('date_ist'),dish=get('dish_id'),reason=get('waste_reason');
    const ts=Date.parse(date+'T00:00:00+05:30');
    valid(/^\d{4}-\d{2}-\d{2}$/.test(date)&&date>='1970-01-01'&&date<=today&&Number.isFinite(ts)&&localDate(ts)===date,'invalid or future date.');
    const item=MENU.find(m=>m.id===dish);
    valid(item&&(!get('dish_name')||get('dish_name')===item.name),'check dish ID and name.');
    valid(/^\d{1,3}$/.test(get('portions_wasted')),'portions must be 0–999.');
    const qty=Number(get('portions_wasted'));
    if(!qty){zero++;continue}
    valid(reasons.includes(reason),'unknown waste reason.');
    const paise=value=>{
      valid(/^\d{1,9}(?:\.\d{1,2})?$/.test(value),'invalid rupee amount.');
      return Math.round(Number(value)*100);
    };
    const price=get('unit_cost_inr')?paise(get('unit_cost_inr')):null;
    valid(price===null||price<=10000000,'unit cost exceeds ₹1,00,000.');
    if(get('total_cost_inr'))valid(price!==null&&paise(get('total_cost_inr'))===qty*price,'cost total does not match.');
    entries.push({ts,dish,qty,reason,unitCostPaise:price});
  }
  check(entries.length||zero,'The CSV contains no records.');
  return {entries,zero};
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
  // Earlier waste entries have unknown cost. Preserve them without guessing a price.
  if (!db.prepare('PRAGMA table_info(waste)').all().some(c=>c.name==='unitCostPaise')){
    db.exec('ALTER TABLE waste ADD COLUMN unitCostPaise INTEGER');
  }
  // Existing orders have no guest claim and remain available to staff.
  if (!db.prepare('PRAGMA table_info(orders)').all().some(c=>c.name==='guest')){
    db.exec('ALTER TABLE orders ADD COLUMN guest TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS orders_guest ON orders(guest,ts)');
  const insert = db.prepare("INSERT INTO orders (id,ts,status,details,guest) VALUES (?,?,'PLACED',?,?)");
  const mine = db.prepare('SELECT * FROM orders WHERE guest=? ORDER BY ts,rowid');
  const queue = db.prepare('SELECT * FROM orders WHERE status=? ORDER BY ts,rowid');
  const advance = db.prepare('UPDATE orders SET status=? WHERE id=? AND status=?');
  const stock=inventory(db);
  const lookup = db.prepare('SELECT status,details FROM orders WHERE id=?');
  const discard = db.prepare('INSERT INTO waste(ts,dish,qty,reason,unitCostPaise) VALUES (?,?,?,?,?)');
  const history = db.prepare('SELECT * FROM orders ORDER BY ts,rowid');
  const waste = db.prepare('SELECT * FROM waste ORDER BY ts,id');
  const active = db.prepare("SELECT * FROM orders WHERE status!='DELIVERED' ORDER BY ts,rowid");
  const unpack = ({details,guest,...row}) => ({...JSON.parse(details),...row});
  return {
    healthy: () => db.prepare('SELECT EXISTS(SELECT 1 FROM orders) AS present').get().present !== undefined,
    auth: access(db),
    adjust: stock.adjust,
    place({table,items,payment='Cash'} = {}, guest=null) {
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
      insert.run(id,ts,JSON.stringify(details),guest);
      return {id,ts,status:'PLACED',...details};
    },
    move(id,to) {
      check(['PREPARED','DELIVERED'].includes(to), 'Invalid status.');
      const from = to==='PREPARED' ? 'PLACED' : 'PREPARED';
      return stock.atomic(()=>{
        const row=lookup.get(id);
        check(row,'Order not found.',404);
        if(row.status===to)return false;
        check(advance.run(to,id,from).changes,'Ticket has changed. Refresh the queue.',409);
        if(to==='PREPARED')stock.consume(id,JSON.parse(row.details).items);
        return true;
      });
    },
    log({dish,qty,reason,unitCostPaise=null} = {}) {
      check(MENU.some(m=>m.id===dish) && validQty(qty,999) && reasons.includes(reason),'Check dish, portions and reason.');
      check(unitCostPaise===null||(Number.isInteger(unitCostPaise)&&unitCostPaise>=0&&unitCostPaise<=10000000),
        'Enter a cost between ₹0 and ₹1,00,000 per portion.');
      discard.run(Date.now(),dish,qty,reason,unitCostPaise);
    },
    importWaste(csv,previewId){
      const {entries,zero}=parseWasteCSV(csv);
      return stock.atomic(()=>{
        // Match occurrences individually, including repeated identical events in one export.
        const key=e=>[localDate(e.ts),e.dish,e.qty,e.reason].join('|');
        const counts=new Map();
        for(const e of waste.all())counts.set(key(e),(counts.get(key(e))||0)+1);
        const additions=entries.filter(e=>{
          const k=key(e),left=counts.get(k)||0;
          if(!left)return true;
          counts.set(k,left-1);
          return false;
        });
        const id=digest(JSON.stringify([csv,additions]));
        if(previewId!==undefined){
          check(id===previewId,'The waste log changed. Choose the file again to refresh the preview.',409);
          for(const e of additions)discard.run(e.ts,e.dish,e.qty,e.reason,e.unitCostPaise);
        }
        const dates=additions.map(e=>localDate(e.ts)).sort();
        return {previewId:id,added:additions.length,duplicates:entries.length-additions.length,zero,
          from:dates[0],to:dates.at(-1),portions:additions.reduce((s,e)=>s+e.qty,0),
          unknown:additions.reduce((s,e)=>s+(e.unitCostPaise===null?e.qty:0),0),
          cost:additions.reduce((s,e)=>s+e.qty*(e.unitCostPaise??0),0)};
      });
    },
    snapshot: () => ({ menu:MENU, orders:history.all().map(unpack), waste:waste.all() }),
    forView(role,guest) {
      if(role==='owner'){
        const snapshot={role,...this.snapshot(),inventory:stock.overview()};
        const now=Date.now();
        snapshot.plan=forecast(snapshot,now);
        snapshot.tips=recommendations(snapshot,now);
        snapshot.examplePlan=example(MENU,snapshot.inventory.recipes,now);
        return snapshot;
      }
      if(role==='customer')return {role,menu:MENU,orders:mine.all(guest).map(unpack),waste:[]};
      check(role==='kitchen'||role==='waiter','Invalid station.',403);
      const orders=queue.all(role==='kitchen'?'PLACED':'PREPARED').map(unpack);
      if(role==='kitchen')for(const o of orders)delete o.payment;
      return {role,menu:MENU,orders,waste:[]};
    },
    active: () => active.all().map(unpack),
    close: () => db.close()
  };
}

function installRoutes(app,store,io){
  const auth=store.auth;
  const token=req=>req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32})$/)?.[1];
  function requireRole(role){
    return (req,res,next)=>{
      const current=auth.roleOf(token(req));
      check(current!=='customer','Sign in to continue.',401);
      check(role===current,'This action belongs to another station.',403);
      next();
    };
  }
  function guest(req,res){
    let id=req.get('Cookie')?.match(/(?:^|;\s*)ww_guest=([A-Za-z0-9_-]{32})(?:;|$)/)?.[1];
    if(!id){
      id=issue();
      res.cookie('ww_guest',id,{httpOnly:true,sameSite:'strict',path:'/api',maxAge:86400000});
    }
    return digest(id);
  }
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store');
    const origin=req.get('Origin');
    check(!origin||origin==='http://'+req.get('Host'),'Use the local application.',403);
    if(req.method==='POST')check(req.is('application/json'),'Expected JSON.',415);
    next();
  });
  app.post('/api/login',(req,res)=>{
    const {role,key}=req.body||{};
    const session=auth.login(role,key);
    auth.signOut(token(req));
    res.json(session);
  });
  app.post('/api/logout',(req,res)=>{
    auth.signOut(token(req));
    res.json({ok:true});
  });
  app.get('/api/menu',(req,res)=>res.json(MENU));
  app.get('/api/service',(req,res)=>{
    const role=auth.roleOf(token(req));
    res.json(store.forView(role,role==='customer'?guest(req,res):null));
  });
  app.post('/api/order',(req,res)=>{
    const order=store.place(req.body||{},guest(req,res));
    // Sockets only signal a refresh. Every read goes through the role check.
    io.emit('service:changed');
    res.json({ok:true,id:order.id,total:order.total});
  });
  for(const [status,role] of [['PREPARED','kitchen'],['DELIVERED','waiter']]){
    app.post('/api/order/:id/'+status.toLowerCase(),requireRole(role),(req,res)=>{
      if(store.move(req.params.id,status))io.emit('service:changed');
      res.json({ok:true});
    });
  }
  app.post('/api/inventory',requireRole('owner'),(req,res)=>{
    const item=store.adjust(req.body||{});
    io.emit('service:changed');
    res.json({ok:true,item});
  });
  app.post('/api/waste/import',requireRole('owner'),(req,res)=>{
    const {csv,previewId}=req.body||{};
    const report=store.importWaste(csv,previewId);
    if(previewId!==undefined&&report.added)io.emit('service:changed');
    res.json(report);
  });
  app.post('/api/waste',requireRole('owner'),(req,res)=>{
    store.log(req.body||{});
    io.emit('service:changed');
    res.json({ok:true});
  });
}

function start() {
  const express = require('express');
  const { Server } = require('socket.io');
  const app = express();
  const server = require('node:http').createServer(app);
  const io = new Server(server);
  const store = openStore(filename());
  app.disable('x-powered-by');
  app.get('/healthz',(req,res)=>{
    try {
      if(!store.healthy())return res.sendStatus(503);
      res.json({ok:true});
    }catch{res.sendStatus(503)}
  });
  app.use('/api/waste/import',express.json({limit:'160kb'}));
  app.use(express.json({limit:'32kb'}));
  app.get(['/', '/index.html', '/owner.html', '/kitchen.html', '/waiter.html'], (req,res)=>{
    res.sendFile(path.join(__dirname,'wastewise.html'));
  });
  installRoutes(app,store,io);
  app.use((err,req,res,next)=>{
    if(res.headersSent) return next(err);
    const status = err.status || 500;
    if(status>=500) console.error(err);
    res.status(status).json({ok:false,error: status>=500 ? 'Storage unavailable.' :
      err.type ? 'Check the request format.' : err.message});
  });
  // Keep the development workspace on this machine.
  const port = Number(process.env.PORT || 3000);
  const host=process.env.WASTEWISE_CONTAINER==='1'?'0.0.0.0':'127.0.0.1';
  server.listen(port,host,()=>console.log('WasteWise: http://127.0.0.1:'+server.address().port));
  return {server,io,store};
}
module.exports = {openStore,start,installRoutes};
if(require.main===module){process.umask(0o077);start()}
