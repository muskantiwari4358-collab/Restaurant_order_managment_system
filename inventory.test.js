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
