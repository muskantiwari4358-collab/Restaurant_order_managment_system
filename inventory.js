// Example recipes, in the ingredient's base units. Adjust before a real pilot.
'use strict';
const ingredients = [
  ['base','Pizza base','pcs',5], ['cheese','Mozzarella','g',500],
  ['sauce','Tomato sauce','g',300], ['veg','Mixed vegetables','g',300],
  ['bun','Burger bun','pcs',6], ['patty','Classic patty','pcs',4],
  ['tikki','Aloo tikki','pcs',4], ['jamun','Gulab jamun','pcs',8],
  ['brownie','Brownie','pcs',4], ['milk','Milk','ml',1000],
  ['coffee','Coffee','g',50]
];
const recipes = {
  p1:{base:1,cheese:80,sauce:40}, p2:{base:1,cheese:90,sauce:40,veg:60},
  b1:{bun:1,patty:1,veg:25}, b2:{bun:1,tikki:1,veg:25},
  d1:{jamun:2}, d2:{brownie:1}, d3:{milk:200,coffee:6}
};
function invalid(message,status=400){
  throw Object.assign(new Error(message),{status});
}
const dayIST=ms=>new Date(ms+19800000).toISOString().slice(0,10);
function inventory(db){
  db.exec(`
    CREATE TABLE IF NOT EXISTS ingredients (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, unit TEXT NOT NULL,
      balance INTEGER, minimum INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS dated_stock (
      ingredient TEXT NOT NULL, expiry TEXT NOT NULL, qty INTEGER NOT NULL CHECK(qty>0),
      PRIMARY KEY(ingredient,expiry)
    );
    CREATE TABLE IF NOT EXISTS stock_events (
      seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, ingredient TEXT NOT NULL,
      kind TEXT NOT NULL, delta INTEGER NOT NULL, balance INTEGER, ticket TEXT,
      UNIQUE(ingredient,ticket)
    );
  `);
  const add=db.prepare('INSERT OR IGNORE INTO ingredients (id,name,unit,minimum) VALUES (?,?,?,?)');
  for(const item of ingredients)add.run(...item);
  const read=db.prepare('SELECT * FROM ingredients WHERE id=?');
  const list=db.prepare('SELECT * FROM ingredients ORDER BY name');
  const update=db.prepare('UPDATE ingredients SET balance=?,minimum=?,version=version+1 WHERE id=?');
  const event=db.prepare('INSERT INTO stock_events(ts,ingredient,kind,delta,balance,ticket) VALUES(?,?,?,?,?,?)');
  const recent=db.prepare('SELECT * FROM stock_events ORDER BY seq DESC LIMIT 30');

  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{
      const result=fn();
      db.exec('COMMIT');
      return result;
    }catch(error){
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function record(item,kind,delta,balance,minimum,ticket=null){
    update.run(balance,minimum,item.id);
    event.run(Date.now(),item.id,kind,delta,balance,ticket);
  }
  // Undated stock is the remainder of the physical balance, including legacy counts.
  const batches=db.prepare('SELECT expiry,qty FROM dated_stock WHERE ingredient=? ORDER BY expiry');
  const clear=db.prepare('DELETE FROM dated_stock WHERE ingredient=?');
  const remove=db.prepare('DELETE FROM dated_stock WHERE ingredient=? AND expiry=?');
  const addBatch=db.prepare(`
    INSERT INTO dated_stock(ingredient,expiry,qty) VALUES(?,?,?)
    ON CONFLICT(ingredient,expiry) DO UPDATE SET qty=qty+excluded.qty
  `);
  function deduct(id,qty,earliest=''){
    for(const batch of batches.all(id)){
      if(!qty)break;
      if(batch.expiry<earliest)continue;
      const used=Math.min(batch.qty,qty);
      remove.run(id,batch.expiry);
      if(used<batch.qty)addBatch.run(id,batch.expiry,batch.qty-used);
      qty-=used;
    }
  }
  function overview(now=Date.now()){
    const today=dayIST(now),soon=dayIST(now+2*86400000);
    const items=list.all().map(item=>{
      const lots=batches.all(item.id);
      const expired=lots.reduce((n,b)=>n+(b.expiry<today?b.qty:0),0);
      return {...item,lots,expired};
    });
    return {items,events:recent.all(),recipes,today,soon};
  }
  function adjust({id,kind,qty,minimum,version,expiry=''}={}){
    return atomic(()=>{
      const item=typeof id==='string'&&read.get(id);
      if(!item||!['count','receive','discard'].includes(kind))invalid('Choose an ingredient and action.');
      if(!Number.isInteger(qty)||qty<0||qty>10000000||(!qty&&kind!=='count'))invalid('Check the quantity.');
      if(!Number.isInteger(minimum)||minimum<0||minimum>10000000)invalid('Check the reorder level.');
      if(item.version!==version)invalid('Stock changed. Close and reopen this entry.',409);
      if(kind!=='count'&&item.balance===null)invalid('Enter an opening count first.');
      if(kind==='discard'&&item.balance<qty)invalid('Discard exceeds recorded stock.');
      const delta=kind==='count'?qty-(item.balance??0):kind==='receive'?qty:-qty;
      const balance=(item.balance??0)+delta;
      if(!Number.isSafeInteger(balance))invalid('Check the new balance.');
      if(expiry!==''){
        if(typeof expiry!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(expiry)||
           expiry<'0001-01-01'||!Number.isFinite(Date.parse(expiry))||
           new Date(expiry).toISOString().slice(0,10)!==expiry)invalid('Enter a valid expiry date.');
        if(!qty||kind==='discard')invalid('Only positive counts and receipts can have dates.');
        if(item.balance<0&&kind==='receive')invalid('Recount negative stock before adding a dated batch.');
      }
      if(kind==='count')clear.run(id);
      if(expiry)addBatch.run(id,expiry,qty);
      if(kind==='discard')deduct(id,qty);
      record(item,kind,delta,balance,minimum);
      return read.get(id);
    });
  }
  // Called inside the same transaction as PLACED -> PREPARED.
  function consume(ticket,lines){
    const usage=new Map();
    for(const line of lines){
      if(!Object.hasOwn(recipes,line.id)||!Number.isSafeInteger(line.qty)||line.qty<1)
        invalid('Review the ingredients for this ticket.',409);
      for(const [id,perServing] of Object.entries(recipes[line.id])){
        usage.set(id,(usage.get(id)||0)+perServing*line.qty);
      }
    }
    const today=dayIST(Date.now());
    for(const [id,qty] of usage){
      const item=read.get(id);
      // Leave uncounted stock unknown. A negative estimate needs a physical recount.
      const next=item.balance===null?null:item.balance-qty;
      const expired=batches.all(id).reduce((n,b)=>n+(b.expiry<today?b.qty:0),0);
      if(expired && next<expired)invalid(item.name+' needs an owner stock check before prep.',409);
      deduct(id,qty,today);
      record(item,'prepared',-qty,next,item.minimum,ticket);
    }
  }
  return {atomic,consume,adjust,overview};
}
module.exports={inventory};
