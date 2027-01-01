// Exercise the inline UI, server handlers and SQLite. Only DOM, network and
// Express dispatch are simulated. http.test.js checks the actual HTTP stack.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {DatabaseSync}=require('node:sqlite');
const {openStore,installRoutes}=require('./server');
const {provision,access}=require('./staff');

function fixture(t){
  const db=openStore(':memory:');
  const control=new DatabaseSync(':memory:');
  db.auth=access(control);
  t.after(()=>{db.close();control.close()});
  const keys=Object.fromEntries(['owner','kitchen','waiter'].map(r=>[r,provision(control,r)]));
  const routes={},events=[];
  const add=method=>(route,...handlers)=>routes[method+' '+route]=handlers;
  const app={get:add('GET'),post:add('POST'),use:add('USE')};
  installRoutes(app,db,{emit:(...args)=>events.push(args)});
  function client(){
    let cookie='';
    return async (url,options={})=>{
      const method=options.method||'GET';
      const route=url.replace(/order\/[^/]+\//,'order/:id/');
      const headers={Cookie:cookie,...options.headers};
      const req={method,get:k=>headers[k],is:m=>headers['Content-Type']===m,
        body:options.body&&JSON.parse(options.body),params:{id:url.split('/')[3]}};
      let value;
      const res={set(){},cookie(k,v,opts){assert.ok(opts.httpOnly);cookie=k+'='+v},json(v){value=v}};
      const stack=[...routes['USE /api'],...routes[method+' '+route]];
      const next=()=>stack.shift()(req,res,next);
      try{next()}catch(e){
        if(!e.status)throw e;
        return {ok:false,status:e.status,json:async()=>({error:e.message})};
      }
      return {ok:true,status:200,json:async()=>value};
    };
  }
  return {db,control,keys,client,events};
}
const post=(body,token)=>({method:'POST',headers:{'Content-Type':'application/json',
  ...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});
const read=async (client,token)=>(await client('/api/service',{headers:token?{Authorization:'Bearer '+token}:{}})).json();

test('independent customers, staff scope, key rotation, logout and notification privacy',async t=>{
  const {client,keys,events,control}=fixture(t);
  const first=client(),second=client();
  const input={table:8,items:[{id:'b1',qty:1}]};
  const {id}=await (await first('/api/order',post(input))).json();
  await second('/api/order',post({...input,table:9}));
  assert.deepEqual((await read(first)).orders.map(o=>o.id),[id]);
  assert.equal((await read(second)).orders[0].table,'9');
  assert.equal((await read(client())).orders.length,0);
  const login=async(role,key)=>first('/api/login',post({role,key}));
  assert.equal((await login('owner',keys.waiter)).status,401);
  const staff={};
  for(const role in keys)staff[role]=(await (await login(role,keys[role])).json()).token;
  const path='/api/order/'+id;
  for(const role of ['kitchen','waiter']){
    assert.equal((await first('/api/inventory',post({},staff[role]))).status,403);
    assert.equal((await read(first,staff[role])).inventory,undefined);
    assert.equal((await read(first,staff[role])).tips,undefined);
  }
  assert.equal((await first('/api/inventory',post({}))).status,401);
  assert.equal((await first(path+'/prepared',post({}))).status,401);
  assert.equal((await first(path+'/prepared',post({},staff.waiter))).status,403);
  assert.equal((await first('/api/waste',post({},staff.kitchen))).status,403);
  assert.equal((await read(first,staff.waiter)).orders.length,0);
  const kitchen=(await read(first,staff.kitchen)).orders;
  assert.equal(kitchen.length,2);
  assert.equal(kitchen[0].payment,undefined);
  assert.equal(kitchen[0].guest,undefined);
  await first(path+'/prepared',post({},staff.kitchen));
  assert.equal((await read(first,staff.waiter)).orders.length,1);
  assert.equal((await first(path+'/delivered',post({},staff.kitchen))).status,403);
  await first(path+'/delivered',post({},staff.waiter));
  await first('/api/waste',post({dish:'d3',qty:1,reason:'Returned'},staff.owner));
  assert.equal((await read(first,staff.owner)).waste.length,1);
  assert.equal((await read(first)).waste.length,0);
  assert.equal((await read(first,staff.kitchen)).waste.length,0);
  assert.equal(events.length,5);
  for(const event of events)assert.deepEqual(event,['service:changed']);
  await first('/api/logout',post({},staff.owner));
  assert.equal((await read(first,staff.owner)).role,'customer');
  provision(control,'kitchen');
  assert.equal((await read(first,staff.kitchen)).role,'customer');
});

test('expiry and login cooldown',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  let now=0;
  const auth=access(db,()=>now),key=provision(db,'owner');
  const session=auth.login('owner',key);
  now=session.expires;
  assert.equal(auth.roleOf(session.token),'customer');
  for(let i=0;i<10;i++)assert.throws(()=>auth.login('owner',''),{status:401});
  assert.throws(()=>auth.login('owner',key),{status:429});
  now+=60000;assert.equal(auth.login('owner',key).role,'owner');
});

test('guest cart → kitchen → waiter → owner, waste entry and sign out',async t=>{
  const {db,keys,client}=fixture(t);
  const html=readFileSync(path.join(__dirname,'wastewise.html'),'utf8');
  const source=html.split('<script>')[1].split('</script>')[0];
  const handlers={},fields={},events={};
  const field=id=>fields[id]??={showModal(){this.open=true},close(){this.open=false}};
  vm.runInNewContext(source,{
    fetch:client(),AbortSignal,location:{pathname:'/'},window:{scrollTo(){},addEventListener(){}},
    document:{querySelector:id=>id==='#signin'&&!field('main').innerHTML?.includes('id="signin"')?null:field(id),
      addEventListener:(e,h)=>handlers[e]=h},
    io:()=>({on:(e,h)=>events[e]=h}),setTimeout(){},clearTimeout(){},setInterval(){}
  });
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})}});
  const submit=id=>handlers.submit({preventDefault(){},target:{id}});
  const screen=()=>field('main').innerHTML;
  const station=async(view,role)=>{
    await click({view});assert.match(screen(),/Staff access/);
    field('#accessKey').value=keys[role];await submit('signin');
    assert.equal(field('#accessKey').value,'');
  };
  await click({refresh:''});
  assert.match(screen(),/Our menu/);
  await click({more:'0'});await click({more:'6'});
  await click({view:'2'});await click({view:'1'});
  assert.match(screen(),/Place order · ₹368/);
  handlers.input({target:{id:'table',value:'12'}});
  await Promise.all([submit('checkout'),submit('checkout')]);
  assert.equal(db.active().length,1);
  const advance=db.active()[0].id;
  assert.match(screen(),/Your tickets/);
  await station('2','kitchen');
  assert.ok(screen().includes('data-advance="'+advance+'"'));
  await click({advance});assert.doesNotMatch(screen(),/Table 12/);
  await station('3','waiter');assert.match(screen(),/Table 12/);
  await click({advance});assert.equal(db.active().length,0);
  await station('0','owner');assert.match(screen(),/₹368/);
  await click({plan:'live'});
  assert.match(screen(),/More sales history needed/);
  await click({plan:'example'});
  assert.match(screen(),/Simulated sales and waste/);
  assert.match(screen(),/Batch suggestions/);
  assert.match(screen(),/portions across 7 dishes/);
  assert.equal(db.snapshot().orders.length,1);
  await click({plan:'live'});
  assert.doesNotMatch(screen(),/Simulated sales/);
  await click({overview:''});
  await click({inventory:''});
  assert.match(screen(),/Ingredient stock/);
  assert.match(screen(),/Not counted/);
  await click({stock:'milk'});
  field('#stockKind').value='count';
  field('#stockQty').value='500';
  field('#stockExpiry').value='2020-01-01';
  field('#minimum').value='600';
  await submit('stock');
  assert.match(screen(),/500 ml/);
  assert.match(screen(),/Expired/);
  assert.match(screen(),/Expiry watch/);
  await click({overview:''});
  assert.match(screen(),/1 expiry alert/);
  assert.match(screen(),/Expired stock/);
  await click({advice:'inventory'});
  assert.match(screen(),/Ingredient stock/);
  await click({overview:''});
  await click({inventory:''});
  await click({stock:'milk'});
  field('#stockExpiry').value='';
  await submit('stock');
  assert.match(screen(),/Low stock/);
  await click({overview:''});
  assert.match(screen(),/Inventory · 1 low/);
  await click({log:''});
  field('#dish').value='6';field('#qty').value='2';field('#reason').value='Returned';
  field('#unitCost').value='32.45';
  await submit('waste');assert.match(screen(),/Returned/);
  assert.match(screen(),/₹64.90/);
  await click({log:''});
  field('#unitCost').value='';
  field('#qty').value='1';
  await submit('waste');
  assert.match(screen(),/1 portion excluded/);
  assert.match(screen(),/Waste trend/);
  await click({period:'28'});
  assert.match(screen(),/Previous 28 days/);
  assert.match(screen(),/3 portions/);
  assert.match(screen(),/Export CSV/);
  assert.match(screen(),/₹64.90/);
  db.place({table:8,items:[{id:'p2',qty:1}]});
  await events['service:changed']();assert.match(screen(),/T8</);
  await click({tickets:'ready'});
  assert.match(screen(),/No matching orders/);
  await click({tickets:'delivered'});
  assert.doesNotMatch(screen(),/T8</);
  for(let i=20;i<30;i++)db.place({table:i,items:[{id:'p2',qty:1}]});
  await events['service:changed']();
  assert.doesNotMatch(screen(),/T29</);
  await click({tickets:'cooking'});
  assert.equal(screen().match(/class="row ticket"/g).length,8);
  assert.match(screen(),/Show 3 more orders/);
  await click({expandOrders:''});
  assert.equal(screen().match(/class="row ticket"/g).length,11);
  await click({expandOrders:''});
  assert.equal(screen().match(/class="row ticket"/g).length,8);
  await click({logout:''});assert.match(screen(),/Staff access/);
  assert.doesNotMatch(screen(),/Returned|Export CSV|Waste trend|Waste prevention/);
});

test('waste reporting handles IST midnight, previous periods, CSV quoting and unpriced entries',()=>{
  const html=readFileSync(path.join(__dirname,'wastewise.html'),'utf8');
  const helpers=html.slice(html.indexOf('const serviceDay='),html.indexOf('function downloadWaste('));
  const {serviceDay,wastePeriod,wasteCSV}=vm.runInNewContext(helpers+';({serviceDay,wastePeriod,wasteCSV})');
  const start=Date.parse('2026-12-31T18:30:00Z'),day=86400000;
  const today=serviceDay(start);
  const rows=[[0,2,'Returned',3245,start],[0,1,'Spillage',null,start-1],
    [0,3,'Expired',0,start-6*day],[0,4,'Expired',10,start-7*day],[0,2,'Returned',100,start+day]];
  const week=wastePeriod(rows,today,7);
  assert.equal(week.qty,6);
  assert.equal(week.previous,4);
  assert.equal(week.cost,6490);
  assert.equal(week.missing,1);
  assert.equal(week.buckets[6].qty,2);
  assert.equal(week.buckets[5].qty,1);
  assert.equal(wastePeriod(rows,today,28).buckets[2].qty,4);
  const lines=wasteCSV(week.entries,[{id:'d3',name:'Coffee, "iced"'}]).split('\r\n');
  assert.equal(lines[1],'"2027-01-01","d3","Coffee, ""iced""",2,"Returned","32.45","64.90"');
  assert.match(lines[2],/"Spillage","",""$/);
  assert.match(lines[3],/"0.00","0.00"$/);
  assert.equal(lines.length,5);
});

test('only an owner can preview and import waste, with repeat entries and stale previews handled',async t=>{
  const {db,client,keys}=fixture(t);
  const send=client(),url='/api/waste/import';
  const line='"2026-01-01","d3","Cold Coffee",2,"Returned","32.45","64.90"';
  const csv='\ufeffdate_ist,dish_id,dish_name,portions_wasted,waste_reason,unit_cost_inr,total_cost_inr\r\n'+line+'\r\n'+line+'\r\n';
  assert.equal((await send(url,post({csv}))).status,401);
  const login=async role=>(await (await send('/api/login',post({role,key:keys[role]}))).json()).token;
  const kitchen=await login('kitchen');
  assert.equal((await send(url,post({csv},kitchen))).status,403);
  const token=await login('owner');
  const preview=await (await send(url,post({csv},token))).json();
  assert.equal(preview.portions,4);
  assert.equal(preview.cost,12980);
  assert.equal(db.snapshot().waste.length,0);
  const body={csv,previewId:preview.previewId};
  assert.equal((await send(url,post(body,token))).status,200);
  assert.equal((await send(url,post(body,token))).status,409);
  assert.equal(db.importWaste(csv).added,0);
  assert.equal(db.snapshot().waste.length,2);
  assert.equal(db.snapshot().waste[0].unitCostPaise,3245);
  assert.equal(db.snapshot().waste[0].ts,Date.parse('2025-12-31T18:30:00Z'));
});

test('sample data skips zero rows, preserves unknown costs and rejects invalid files before writing',t=>{
  const {db}=fixture(t);
  const csv='date_ist,dish_id,portions_wasted,waste_reason,unit_price_inr\n2026-01-01,p1,0,,249\n2026-01-02,d3,2,Spillage,119';
  for(const row of ['2026-02-30,d3,1,Returned,119','2026-01-01,xyz,1,Returned,99','"2026-01-01,d3,1,Expired,0','2026-01-01,d3,-1,Expired,0']){
    assert.throws(()=>db.importWaste(csv+'\n'+row,'invalid'),{status:400});
  }
  assert.equal(db.snapshot().waste.length,0);
  const report=db.importWaste(csv);
  assert.equal(report.zero,1);
  assert.equal(report.unknown,2);
  db.importWaste(csv,report.previewId);
  assert.equal(db.snapshot().waste[0].unitCostPaise,null);
  assert.equal(db.snapshot().orders.length,0);
  assert.equal(db.forView('owner').inventory.events.length,0);
});

test('daily summaries use order date in India, delivered sales and partial waste costs',()=>{
 const midnight=Date.parse('2027-01-01T00:00:00+05:30'),day=86400000;
 for(const file of ['wastewise.html','docs/index.html']){
   const html=readFileSync(path.join(__dirname,file),'utf8');
   const code=html.slice(html.indexOf('const serviceDay='),html.indexOf('function downloadDaily('));
   const {dailyCSV,serviceDay}=vm.runInNewContext(code+';({dailyCSV,serviceDay})');
   const order={state:2,ts:midnight,items:[[0,1],[6,2]],total:487,table:'private'};
   const orders=[order,{...order,state:1},{...order,ts:midnight+day},{...order,ts:midnight-28*day}];
   const waste=[[0,2,'Returned',3245,midnight],[1,1,'Expired',null,midnight],
     [2,2,'Expired',null,midnight-1],[3,1,'Spillage',0,midnight-2*day]];
   for(const days of [7,28]){
     const csv=dailyCSV(orders,waste,serviceDay(midnight),days);
     const rows=csv.trim().split('\r\n');
     assert.equal(rows.length,days+1);
     assert.equal(rows.at(-1),'2027-01-01,1,3,487.00,3,64.90,1');
     assert.equal(rows.at(-2),'2026-12-31,0,0,0.00,2,,2');
     assert.equal(rows.at(-3),'2026-12-30,0,0,0.00,1,0.00,0');
     assert.doesNotMatch(csv,/private/);
   }
 }
});
