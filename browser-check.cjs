// Run against a disposable database. Never use the operator's DB or staff keys.
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {DatabaseSync}=require('node:sqlite');
const {provision}=require('./staff');
const {start}=require('./server');

async function main(){
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),'ww-browser-'));
  process.env.WASTEWISE_DB=path.join(temp,'demo.sqlite');
  process.env.PORT='0';
  delete process.env.WASTEWISE_CONTAINER;
  const admin=new DatabaseSync(process.env.WASTEWISE_DB);
  const keys=Object.fromEntries(['owner','kitchen','waiter'].map(role=>[role,provision(admin,role)]));
  admin.close();
  const {server,store,io}=start();
  let browser;
  try{
    await once(server,'listening');
    const base='http://127.0.0.1:'+server.address().port;
    assert.equal((await fetch(base+'/healthz')).status,200);
    browser=await chromium.launch({headless:true,channel:process.env.WW_BROWSER_CHANNEL});
    const errors=[];
    const results=fs.mkdtempSync(path.join(os.tmpdir(),'ww-screens-'));
    async function open(route,width=1280){
      const page=await browser.newPage({viewport:{width,height:870}});
      page.on('pageerror',e=>errors.push(e.message));
      page.setDefaultTimeout(12000);
      await page.goto(base+route);
      return page;
    }
    async function check(page,name){
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
      assert.ok(overflow<=1,name+' overflows the viewport by '+overflow+' pixels');
      await page.screenshot({path:path.join(results,name+'.png'),fullPage:true});
      console.log('Layout passed:',name);
    }
    async function staff(role,selector,width){
      const page=await open('/'+role+'.html',width);
      await page.locator('#accessKey').fill(keys[role]);
      await page.locator('#signin button').click();
      await page.locator(selector).first().waitFor();
      return page;
    }
    const customer=await open('/',375);
    await customer.getByText('Live · Local',{exact:true}).waitFor();
    await check(customer,'menu-mobile');
    const kitchen=await staff('kitchen','nav [data-logout]',390);
    const waiter=await staff('waiter','nav [data-logout]',768);
    const owner=await staff('owner','[data-inventory]',1280);
    await owner.locator('[data-inventory]').click();
    await owner.locator('[data-stock="milk"]').click();
    await owner.locator('#stockQty').fill('1000');
    const tomorrow=new Date(Date.now()+19800000+86400000).toISOString().slice(0,10);
    await owner.locator('#stockExpiry').fill(tomorrow);
    await owner.locator('#minimum').fill('850');
    await owner.locator('#confirm').click();
    await owner.locator('.stockrow').filter({hasText:'Milk'}).getByText('1,000 ml',{exact:true}).waitFor();
    await owner.getByText('Due soon',{exact:true}).waitFor();
    await check(owner,'owner-expiry');
    await customer.getByRole('button',{name:'Add Margherita Pizza',exact:true}).click();
    await customer.getByRole('button',{name:'Add Cold Coffee',exact:true}).click();
    await customer.locator('#table').fill('12');
    await customer.locator('#checkout button').filter({hasText:'₹368'}).click();
    await customer.getByText('Cooking',{exact:true}).waitFor();
    await kitchen.getByText('Table 12',{exact:true}).waitFor();
    await check(kitchen,'kitchen-mobile');
    await kitchen.locator('[data-advance]').click();
    await waiter.getByText('Table 12',{exact:true}).waitFor();
    await check(waiter,'waiter-tablet');
    await waiter.locator('[data-advance]').click();
    await customer.getByText('Delivered',{exact:true}).waitFor();
    await owner.locator('.stockrow').filter({hasText:'Milk'}).getByText('800 ml',{exact:true}).waitFor();
    await owner.locator('[data-overview]').click();
    await owner.locator('.stat').getByText('₹368',{exact:true}).waitFor();
    await owner.locator('[data-log]').click();
    await owner.locator('#reason').selectOption('Returned');
    await owner.locator('#confirm').click();
    await owner.locator('main').getByText('Returned',{exact:true}).waitFor();
    await check(owner,'owner-desktop');
    await owner.setViewportSize({width:375,height:812});
    await check(owner,'owner-mobile');
    await owner.locator('[data-plan="live"]').click();
    await owner.getByText('More sales history needed',{exact:true}).waitFor();
    await owner.locator('[data-plan="example"]').click();
    await owner.getByText('Batch suggestions',{exact:true}).waitFor();
    await check(owner,'forecast-mobile');
    await owner.locator('nav [data-logout]').click();
    await owner.locator('#accessKey').waitFor();
    assert.equal(await owner.locator('.forecastRow').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS: live ₹368 order, inventory, delivery, waste, forecast and logout.');
    console.log('Screenshots:',results);
    if(process.env.GITHUB_OUTPUT)fs.appendFileSync(process.env.GITHUB_OUTPUT,'shots='+results+'\n');
  }finally{
    if(browser)await browser.close();
    await new Promise(resolve=>io.close(resolve));
    store.close();
    fs.rmSync(temp,{recursive:true,force:true});
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
