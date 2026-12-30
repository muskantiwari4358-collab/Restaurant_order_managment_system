// npm ci first. Uses an ephemeral loopback port and a separate SQLite database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { start } = require('./server');
const { provision } = require('./staff');
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
let installed = true;
try { require.resolve('express'); require.resolve('socket.io'); }
catch { installed = false; }

test('HTTP routes serve the four screens and persist a complete ticket', {
  skip: installed ? false : 'Install dependencies with npm ci to test HTTP'
}, async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'wastewise-http-'));
  process.env.WASTEWISE_DB=path.join(dir,'test.sqlite');
  const admin=new DatabaseSync(process.env.WASTEWISE_DB);
  const keys=['owner','kitchen','waiter'].map(role=>({role,key:provision(admin,role)}));
  admin.close();
  process.env.PORT = '0';
  const {server,store,io} = start();
  t.after(async()=>{
    await new Promise(done=>io.close(done));
    store.close();
    fs.rmSync(dir,{recursive:true,force:true});
  });
  await once(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port;
  const post = (url,data={},token) => fetch(base+url,{
    method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(data)
  });
  for (const route of ['/','/kitchen.html','/waiter.html','/owner.html']) {
    const response = await fetch(base+route);
    assert.equal(response.status,200);
    assert.match(await response.text(),/WasteWise/);
  }
  assert.equal((await fetch(base+'/socket.io/socket.io.js')).status,200);
  assert.equal((await post('/api/order',{})).status,400);
  const result = await post('/api/order',{table:'4',items:[{id:'d3',qty:2}]});
  const {id,total} = await result.json();
  assert.equal(total,238);
  const ticket = '/api/order/'+id;
  assert.equal((await post(ticket+'/delivered')).status,401);
  const [owner,kitchen,waiter]=await Promise.all(keys.map(async credentials=>{
    const reply=await post('/api/login',credentials);
    assert.equal(reply.status,200);
    return (await reply.json()).token;
  }));
  assert.equal((await post(ticket+'/delivered',{},waiter)).status,409);
  assert.equal((await post(ticket+'/prepared',{},waiter)).status,403);
  assert.equal((await post(ticket+'/prepared',{},kitchen)).status,200);
  assert.equal((await post(ticket+'/delivered',{},waiter)).status,200);
  assert.equal((await post('/api/waste',{dish:'p1',qty:1,reason:'Returned'},owner)).status,200);
  const snapshot = await (await fetch(base+'/api/service',{headers:{Authorization:'Bearer '+owner}})).json();
  assert.equal(snapshot.orders[0].status,'DELIVERED');
  assert.equal(snapshot.waste.length,1);
  const cookie=result.headers.get('set-cookie').split(';')[0];
  const customer=await (await fetch(base+'/api/service',{headers:{Cookie:cookie}})).json();
  assert.equal(customer.orders[0].id,id);
  assert.equal(customer.waste.length,0);
  assert.equal((await (await fetch(base+'/api/service')).json()).orders.length,0);
});
