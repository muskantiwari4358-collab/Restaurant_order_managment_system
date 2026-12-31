const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {DatabaseSync}=require('node:sqlite');
const {openStore}=require('./server');

const inventory=db=>db.forView('owner').inventory;
const item=(db,id)=>inventory(db).items.find(i=>i.id===id);
const milk=(db,kind,qty)=>db.adjust({id:'milk',kind,qty,minimum:300,version:item(db,'milk').version});
function fixture(t){
  const dir=fs.mkdtempSync(require('node:path').join(require('node:os').tmpdir(),'ww-stock-'));
  const path=dir+'/test.sqlite';
  const db=openStore(path);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true})});
  return {db,path};
}

test('counts, receipts, raw spoilage and stale edits survive reconnects',t=>{
  const {db,path}=fixture(t);
  assert.equal(item(db,'milk').balance,null);
  assert.throws(()=>milk(db,'receive',1),{status:400});
  milk(db,'count',1000);
  milk(db,'receive',400);
  assert.throws(()=>db.adjust({id:'milk',kind:'receive',qty:400,minimum:300,version:1}),{status:409});
  assert.throws(()=>milk(db,'discard',1401),{status:400});
  assert.throws(()=>milk(db,'count',-2),{status:400});
  assert.throws(()=>milk(db,'receive',2.5),{status:400});
  milk(db,'discard',100);
  const check=openStore(path);
  try{
    assert.equal(item(check,'milk').balance,1300);
    assert.equal(item(check,'milk').minimum,300);
    assert.deepEqual(inventory(check).events.map(e=>e.delta),[-100,400,1000]);
  }finally{check.close()}
});

test('a prepared ticket consumes each recipe once and combines shared ingredients',t=>{
  const {db}=fixture(t);
  milk(db,'count',700);
  const {id}=db.place({table:2,items:[{id:'p1',qty:1},{id:'p2',qty:2},{id:'d3',qty:2}]});
  assert.equal(item(db,'milk').balance,700);
  db.move(id,'PREPARED');
  assert.equal(item(db,'milk').balance,300);
  assert.equal(item(db,'cheese').balance,null);
  const used=inventory(db).events.filter(e=>e.ingredient==='cheese');
  assert.equal(used.length,1);
  assert.equal(used[0].delta,-260);
  db.move(id,'PREPARED');db.move(id,'DELIVERED');
  db.log({dish:'d3',qty:1,reason:'Returned'});
  assert.equal(item(db,'milk').balance,300);
  const next=db.place({table:2,items:[{id:'d3',qty:2}]});
  db.move(next.id,'PREPARED');
  assert.equal(item(db,'milk').balance,-100);
  assert.equal(milk(db,'count',50).balance,50);
  for(const role of ['kitchen','waiter','customer'])assert.equal(db.forView(role,'guest').inventory,undefined);
});

test('failed stock write rolls back both ticket and every ingredient',t=>{
  const {db,path}=fixture(t);
  milk(db,'count',1000);
  const {id}=db.place({table:1,items:[{id:'d3',qty:1}]});
  const admin=new DatabaseSync(path);
  admin.exec("CREATE TRIGGER reject_coffee BEFORE INSERT ON stock_events WHEN NEW.ingredient='coffee' BEGIN SELECT RAISE(ABORT,'storage fault'); END");
  admin.close();
  assert.throws(()=>db.move(id,'PREPARED'),/storage fault/);
  assert.equal(db.active()[0].status,'PLACED');
  assert.equal(item(db,'milk').balance,1000);
  assert.equal(inventory(db).events.length,1);
});

test('dated stock persists, prep skips expired batches and discard clears them first',t=>{
  const {db,path}=fixture(t);
  const adjust=(kind,qty,expiry)=>db.adjust({id:'milk',kind,qty,expiry,minimum:20,version:item(db,'milk').version});
  adjust('count',400,'2001-01-01');
  adjust('receive',300,'2099-04-01');
  adjust('receive',100,'2099-02-01');
  adjust('receive',50,'2099-02-01');
  const ticket=db.place({table:2,items:[{id:'d3',qty:1}]});
  db.move(ticket.id,'PREPARED');
  const second=openStore(path);
  try{
    const stock=item(second,'milk');
    assert.equal(stock.balance,650);
    assert.equal(stock.expired,400);
    assert.deepEqual(stock.lots.map(b=>[b.expiry,b.qty]),[['2001-01-01',400],['2099-04-01',250]]);
  }finally{second.close()}
  const next=db.place({table:1,items:[{id:'d3',qty:2}]});
  assert.throws(()=>db.move(next.id,'PREPARED'),{status:409});
  assert.equal(item(db,'milk').balance,650);
  adjust('discard',400);
  assert.equal(item(db,'milk').expired,0);
  adjust('receive',150);
  db.move(next.id,'PREPARED');
  assert.equal(item(db,'milk').balance,0);
  assert.deepEqual(item(db,'milk').lots,[]);
});

test('invalid expiry dates leave previous batches intact and recount replaces them',t=>{
  const {db}=fixture(t);
  const count=expiry=>db.adjust({id:'milk',qty:50,kind:'count',minimum:10,version:item(db,'milk').version,expiry});
  count('2028-02-29');
  for(const bad of ['2027-02-29','2027-13-01','01/02/2027',{},null]){
    assert.throws(()=>count(bad),{status:400});
  }
  assert.equal(item(db,'milk').lots[0].expiry,'2028-02-29');
  count('');
  assert.deepEqual(item(db,'milk').lots,[]);
});
