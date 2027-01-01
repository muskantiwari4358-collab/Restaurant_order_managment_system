const test=require('node:test');
const assert=require('node:assert/strict');
const {forecast,example}=require('./forecast');
const {openStore}=require('./server');

const DAY=86400000;
// 00:30 IST on 31 Dec 2026
const now=Date.parse('2026-12-30T19:00:00Z');
const order=(ts,qty,status='DELIVERED')=>({ts,status,items:[{id:'d3',qty}]});
const sample=(length,qty=()=>10)=>({
  menu:[{id:'d3'},{id:'p1'}],
  orders:Array.from({length},(_,i)=>order(now-(i+1)*DAY,qty(i+1))),
  waste:[],
  inventory:{recipes:{d3:{milk:200,coffee:6}},items:[{id:'milk',balance:1250},{id:'coffee',balance:null}]}
});

test('India date boundary, sparse data, stale records and missing weekday',()=>{
  const s=sample(20);
  s.orders.push(order(now-30*60000,50),order(now-DAY*23,20,'PLACED'),order(now-DAY*24,5,'PREPARED'),order(now+DAY,20));
  const plan=forecast(s,now);
  assert.equal(plan.date,'2027-01-01');
  assert.equal(plan.days,20);assert.equal(plan.reason,'history');
  assert.equal(forecast(sample(35),now+DAY*8).reason,'stale');
  const gaps=sample(35);
  gaps.orders=gaps.orders.filter((_,i)=>(i+2)%7!==0);
  assert.equal(forecast(gaps,now).reason,'weekday');
});
test('flat sales use the simple average, unknown stock stays unknown and sparse dishes get no estimate',()=>{
  const s=sample(28);
  s.waste.push({ts:now-DAY,dish:'d3',reason:'Overproduction',qty:12},
    {ts:now-DAY,dish:'d3',reason:'Returned',qty:10},
    {ts:now-DAY*8,dish:'d3',reason:'Overproduction',qty:9});
  const {rows,needs}=forecast(s,now);
  assert.equal(rows[0].method,'baseline');
  assert.equal(rows[0].scores.baseline,0);
  assert.equal(rows[0].portions,10);
  assert.equal(rows[0].hold,2);
  assert.equal(rows[0].over,12);
  assert.equal(rows[1].portions,null);
  assert.deepEqual(needs,[{id:'milk',required:2000,short:750},{id:'coffee',required:60,short:null}]);
});
test('repeated weekday peaks favour the weekday model; incomplete and future sales are excluded',()=>{
  const s=sample(42,i=>i%7===6?30:5);
  const plan=forecast(s,now);
  assert.equal(plan.rows[0].method,'seasonal');
  assert.ok(plan.rows[0].scores.seasonal<plan.rows[0].scores.ridge);
  assert.ok(plan.rows[0].scores.ridge<plan.rows[0].scores.baseline);
  assert.equal(plan.rows[0].portions,30);
  s.orders.push(order(now,99),order(now+DAY,99),order(now-DAY,99,'PREPARED'));
  assert.deepEqual(forecast(s,now),plan);
});
test('validation never trains on the intervening day',()=>{
  const s=sample(28,i=>i===2?80:10);
  // Only the 80-portion day incurs error. That value is too recent to
  // influence the following day during the rolling historical check.
  assert.equal(forecast(s,now).rows[0].scores.baseline,10);
});
test('owner-only example is deterministic and leaves orders, waste and inventory unchanged',t=>{
  const db=openStore(':memory:');t.after(()=>db.close());
  const before=db.snapshot();
  const owner=db.forView('owner');
  assert.equal(owner.plan.reason,'history');
  const demo=example(owner.menu,owner.inventory.recipes,now);
  assert.equal(demo.rows.length,7);assert.equal(demo.needs.length,0);
  assert.deepEqual(demo,example(owner.menu,owner.inventory.recipes,now));
  for(const role of ['kitchen','waiter','customer']){
    const view=db.forView(role,'guest');
    assert.equal(view.plan,undefined);assert.equal(view.examplePlan,undefined);
  }
  assert.deepEqual(db.snapshot(),before);
  assert.deepEqual(db.forView('owner').inventory.events,[]);
});

test('SQLite history feeds the real owner plan and stock check, independently of sample mode',t=>{
  const fs=require('node:fs');
  const path=require('node:path');
  const {DatabaseSync}=require('node:sqlite');
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ww-plan-'));
  const file=path.join(dir,'test.sqlite');
  const db=openStore(file);
  t.after(()=>{db.close();fs.rmSync(dir,{recursive:true,force:true})});
  db.adjust({id:'milk',kind:'count',version:0,minimum:500,qty:1000});
  const seed=new DatabaseSync(file);
  const insert=seed.prepare("INSERT INTO orders(id,ts,status,details) VALUES (?,?,'DELIVERED',?)");
  const clock=Date.now();
  for(let i=1;i<=28;i++)insert.run('test'+i,clock-i*DAY,JSON.stringify({items:[{id:'d3',qty:8}]}));
  seed.close();
  const {plan,examplePlan}=db.forView('owner');
  assert.equal(plan.days,28);
  assert.equal(plan.rows.find(x=>x.id==='d3').portions,8);
  assert.deepEqual(plan.needs.find(x=>x.id==='milk'),{id:'milk',required:1600,short:600});
  assert.deepEqual(examplePlan.needs,[]);
  assert.equal(db.forView('owner').inventory.items.find(x=>x.id==='milk').balance,1000);
});

test('tomorrow excludes batches dated today or earlier in India',()=>{
  const s=sample(28);
  s.inventory.items[0].lots=[
    {expiry:'2026-12-30',qty:100},{expiry:'2026-12-31',qty:300},{expiry:'2027-01-01',qty:850}
  ];
  assert.equal(forecast(s,now).needs[0].short,1150);
});

test('owner actions separate expired lots, upcoming stock and a forecast-backed batch',()=>{
  const {recommendations}=require('./forecast');
  const s=sample(28);
  s.menu[0].name='Cold Coffee';
  Object.assign(s.inventory.items[0],{name:'Milk',unit:'ml',lots:[
    {expiry:'2027-01-03',qty:600},{expiry:'2026-12-30',qty:100},{expiry:'2026-12-31',qty:550}
  ]});
  s.waste.push({dish:'d3',reason:'Overproduction',qty:12,ts:now-DAY});
  s.plan=forecast(s,now);
  const copy=structuredClone(s);
  const tips=recommendations(s,now);
  assert.deepEqual(tips.map(t=>t.kind),['expired','soon','batch']);
  assert.match(tips[0].title,/100 ml/);
  assert.doesNotMatch(tips[0].detail,/Coffee/);
  assert.match(tips[1].detail,/Due today.*Cold Coffee/);
  assert.match(tips[2].detail,/Start with 8 of 10/);
  assert.deepEqual(s,copy);
});
test('review uses only seven complete India days and does not invent forecasts',()=>{
  const {recommendations}=require('./forecast');
  const s=sample(3);
  s.menu[0].name='Cold Coffee';
  s.plan=forecast(s,now);
  assert.deepEqual(recommendations(s,now),[]);
  const event=(ago,qty,reason)=>({dish:'d3',reason,qty,ts:now-ago*DAY});
  s.waste.push(event(0,99,'Spillage'),event(8,99,'Expired'),
    event(7,3,'Returned'),event(1,2,'Returned'),event(2,4,'Spillage'));
  const tips=recommendations(s,now);
  assert.equal(tips.length,1);
  assert.match(tips[0].detail,/Returned · 5 portions/);
});

test('historical replay chooses models before seeing actual or intervening sales',()=>{
  const replay=s=>forecast(s,now).rows[0].backtest;
  const flat=replay(sample(35));
  assert.equal(flat.days.length,7);
  assert.equal(flat.mae,0);
  assert.equal(flat.baselineMae,0);
  const spike=replay(sample(35,i=>i<=2?80:10));
  assert.equal(spike.mae,20);
  assert.equal(spike.baselineMae,20);
  for(const d of spike.days){
    assert.equal(d.predicted,10);
    assert.equal(d.method,'baseline');
  }
  assert.equal(replay(sample(21)),null);
  assert.equal(replay(sample(23)).days.length,1);
});

test('weekday peaks outperform the average on held-out service days',()=>{
  const replay=forecast(sample(42,i=>i%7===6?30:5),now).rows[0].backtest;
  assert.ok(replay.mae<replay.baselineMae);
  assert.ok(replay.days.every(d=>d.method==='seasonal'));
  assert.equal(replay.mae,0);
  assert.equal(replay.days.at(-1).date,'2026-12-30');
});

test('two matching weekdays keep the regularized weekday estimate',()=>{
  const s=sample(42,i=>i%7===6?30:5);
  s.orders=s.orders.filter((o,i)=>(i+1)%7!==6 || i<14);
  const row=forecast(s,now).rows[0];
  assert.equal(row.method,'ridge');
  assert.ok(row.portions<30 && row.portions>5);
});
