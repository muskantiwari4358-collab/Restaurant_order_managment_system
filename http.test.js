// npm ci first. Uses an ephemeral loopback port and a separate SQLite database.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { start } = require('./server');
let installed = true;
try { require.resolve('express'); require.resolve('socket.io'); }
catch { installed = false; }

test('HTTP routes serve the four screens and persist a complete ticket', {
  skip: installed ? false : 'Install dependencies with npm ci to test HTTP'
}, async t=>{
  process.env.WASTEWISE_DB = ':memory:';
  process.env.PORT = '0';
  const {server,store,io} = start();
  t.after(async()=>{
    await new Promise(done=>io.close(done));
    store.close();
  });
  await once(server,'listening');
  const base = 'http://127.0.0.1:'+server.address().port;
  const post = (url,data={}) => fetch(base+url,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)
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
  assert.equal((await post(ticket+'/delivered')).status,409);
  assert.equal((await post(ticket+'/prepared')).status,200);
  assert.equal((await post(ticket+'/delivered')).status,200);
  assert.equal((await post('/api/waste',{dish:'p1',qty:1,reason:'Returned'})).status,200);
  const snapshot = await (await fetch(base+'/api/service')).json();
  assert.equal(snapshot.orders[0].status,'DELIVERED');
  assert.equal(snapshot.waste.length,1);
});
