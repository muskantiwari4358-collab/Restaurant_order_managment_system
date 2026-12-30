// Exercise the actual inline UI against SQLite without a browser or network.
// DOM and transport are test doubles. Run with node --test on Node 24+.
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {openStore}=require('./server');

test('customer cart → kitchen → waiter → owner and discarded portions',async t=>{
  const db=openStore(':memory:');
  t.after(()=>db.close());
  const html=readFileSync(path.join(__dirname,'wastewise.html'),'utf8');
  const source=html.split('<script>')[1].split('</script>')[0];
  const handlers={},fields={},events={},local=new Map();
  const field=id=>fields[id]??={showModal(){this.open=true},close(){this.open=false}};
  async function fetch(url,options){
    const body=options.body && JSON.parse(options.body);
    let value;
    if(url==='/api/service')value=db.snapshot();
    else if(url==='/api/order')value=db.place(body);
    else if(url==='/api/waste')db.log(body);
    else {
      const [,id,status]=url.match(/^\/api\/order\/([^/]+)\/(prepared|delivered)$/);
      db.move(id,status.toUpperCase());
    }
    return {ok:true,json:async()=>value||{ok:true}};
  }
  vm.runInNewContext(source,{
    fetch,AbortSignal,location:{pathname:'/'},window:{scrollTo(){}},
    localStorage:{getItem:k=>local.get(k),setItem:(k,v)=>local.set(k,v)},
    document:{querySelector:field,addEventListener:(e,h)=>handlers[e]=h},
    io:()=>({on:(e,h)=>events[e]=h}),setTimeout(){},clearTimeout(){},setInterval(){}
  });
  const click=dataset=>handlers.click({target:{closest:()=>({dataset})}});
  const submit=id=>handlers.submit({preventDefault(){},target:{id}});
  const screen=()=>field('main').innerHTML;
  await click({refresh:''});
  assert.match(screen(),/Our menu/);
  click({more:'0'}); click({more:'6'});
  click({view:'2'}); click({view:'1'});
  assert.match(screen(),/Place order · ₹368/);
  handlers.input({target:{id:'table',value:'12'}});
  await Promise.all([submit('checkout'),submit('checkout')]);
  assert.equal(db.active().length,1);
  const advance=db.active()[0].id;
  assert.match(screen(),/Your tickets/);
  click({view:'2'});
  assert.ok(screen().includes('data-advance="'+advance+'"'));
  await click({advance});
  assert.doesNotMatch(screen(),/Table 12/);
  click({view:'3'});assert.match(screen(),/Table 12/);
  await click({advance});
  assert.equal(db.active().length,0);
  click({view:'0'});assert.match(screen(),/₹368/);
  click({log:''});
  field('#dish').value='6';field('#qty').value='2';field('#reason').value='Returned';
  await submit('waste');
  assert.equal(db.snapshot().waste[0].qty,2);
  assert.match(screen(),/Returned/);
  db.place({table:8,items:[{id:'p2',qty:1}]});
  await events['order:new']();
  assert.match(screen(),/T8</);
});
