// node --test service.test.js • uses only a temporary database
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {openStore} = require('./server');
const ticket = {table:'12',items:[{id:'p1',qty:1,price:1},{id:'d3',qty:1}],total:2,payment:'UPI'};

test('prices come from the menu; open tickets, sales and waste survive restarts',t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'wastewise-'));
  const filename = path.join(dir,'test.db');
  let db = openStore(filename);
  t.after(()=>{db.close(); fs.rmSync(dir,{recursive:true,force:true});});
  assert.deepEqual(db.snapshot().orders,[]);
  const order = db.place(ticket);
  assert.equal(order.total,368);
  db.log({dish:'d3',qty:2,reason:'Spillage',unitCostPaise:3245});
  db.close(); db = openStore(filename);
  assert.deepEqual(db.active(),[order]);
  assert.throws(()=>db.move(order.id,'DELIVERED'),{status:409});
  assert.equal(db.move(order.id,'PREPARED'),true);
  assert.equal(db.move(order.id,'PREPARED'),false);
  db.close(); db = openStore(filename);
  assert.equal(db.active()[0].status,'PREPARED');
  assert.equal(db.move(order.id,'DELIVERED'),true);
  db.close(); db = openStore(filename);
  assert.deepEqual(db.active(),[]);
  const {orders,waste} = db.snapshot();
  assert.equal(orders[0].status,'DELIVERED');
  assert.equal(orders[0].total,368);
  assert.equal(waste[0].unitCostPaise,3245);
  assert.equal(waste[0].qty,2);
  assert.equal(waste[0].dish,'d3');
  assert.equal(waste[0].reason,'Spillage');
});

test('invalid orders and waste never reach storage',t=>{
  const db = openStore(':memory:');
  t.after(()=>db.close());
  for (const bad of [{table:0},{payment:'Unknown'},{items:[]},{items:[null]},
    {items:[{id:'p1',qty:0}]},{items:[{id:'p1',qty:1.5}]},{items:[{id:'x',qty:1}]},
    {items:[ticket.items[0],ticket.items[0]]}]) {
    assert.throws(()=>db.place({...ticket,...bad}),{status:400});
  }
  assert.throws(()=>db.move('missing','PREPARED'),{status:404});
  assert.throws(()=>db.log({dish:'d1',qty:-1,reason:'Spillage'}),{status:400});
  assert.throws(()=>db.log({dish:'d1',qty:1,reason:'Bogus'}),{status:400});
  assert.equal(db.snapshot().orders.length + db.snapshot().waste.length,0);
});

test('legacy tickets migrate without being claimed by a new guest', t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ww-migration-'));
  const filename=path.join(dir,'old.sqlite');
  const {DatabaseSync}=require('node:sqlite');
  const old=new DatabaseSync(filename);
  old.exec('CREATE TABLE orders (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, status TEXT NOT NULL, details TEXT NOT NULL)');
  old.prepare('INSERT INTO orders VALUES (?,?,?,?)').run('legacy',1,'PLACED',JSON.stringify(ticket));
  old.close();
  const db=openStore(filename);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true})});
  assert.equal(db.forView('customer','unknown').orders.length,0);
  assert.equal(db.forView('kitchen').orders[0].id,'legacy');
  assert.equal(db.forView('owner').orders.length,1);
});

test('waste costs distinguish zero from unknown and reject invalid paise',t=>{
  const db=openStore(':memory:');
  t.after(()=>db.close());
  const entry={dish:'d3',qty:2,reason:'Spillage'};
  for(const unitCostPaise of [-1,1.5,'45',10000001]){
    assert.throws(()=>db.log({...entry,unitCostPaise}),{status:400});
  }
  db.log(entry);
  db.log({...entry,unitCostPaise:0});
  assert.deepEqual(db.snapshot().waste.map(w=>w.unitCostPaise),[null,0]);
});
