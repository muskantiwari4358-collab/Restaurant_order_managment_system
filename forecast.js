'use strict';

// The cafe is in Indore. Bucket order timestamps by Indian calendar date.
const DAY=86400000, IST=19800000, WINDOW=56, MIN_DAYS=21;
const dateIndex=ms=>Math.floor((ms+IST)/DAY);
const iso=day=>new Date(day*DAY).toISOString().slice(0,10);
const mean=xs=>xs.reduce((sum,x)=>sum+x,0)/xs.length;

// Ridge regression on weekday indicators, with the overall mean as a fixed
// offset. The closed-form fit shrinks sparse weekday effects toward zero.
// Minimise sum((y - mean - effect[weekday])^2) + 2 * sum(effect^2).
function predict(history,day){
  const center=mean(history.map(x=>x.qty));
  const same=history.filter(x=>x.day%7===day%7);
  const effect=same.reduce((sum,x)=>sum+x.qty-center,0)/(same.length+2);
  return {ridge:center+effect,baseline:mean(history.slice(-7).map(x=>x.qty)),matches:same.length};
}

// On each validation date, simulate forecasting tomorrow with yesterday
// as the last available observation. Exclude the intervening day too.
function evaluate(series){
  const errors=series.slice(-7).map(obs=>{
    const train=series.filter(x=>x.day<obs.day-1);
    const fit=predict(train,obs.day);
    return {ridge:Math.abs(fit.ridge-obs.qty),baseline:Math.abs(fit.baseline-obs.qty)};
  });
  return {ridge:mean(errors.map(e=>e.ridge)),baseline:mean(errors.map(e=>e.baseline))};
}

function forecast(snapshot,now=Date.now()){
  const today=dateIndex(now), target=today+1;
  const days=new Map(),known=new Set(snapshot.menu.map(m=>m.id));
  for(const order of snapshot.orders){
    if(order.status!=='DELIVERED'||!Number.isFinite(order.ts))continue;
    const day=dateIndex(order.ts);
    if(day>=today||day<today-WINDOW)continue;
    for(const line of order.items||[]){
      if(!known.has(line?.id)||!Number.isSafeInteger(line.qty)||line.qty<=0)continue;
      if(!days.has(day))days.set(day,new Map());
      const totals=days.get(day);
      totals.set(line.id,(totals.get(line.id)||0)+line.qty);
    }
  }
  const dates=[...days.keys()].sort((a,b)=>a-b);
  const result={date:iso(target),days:dates.length,required:MIN_DAYS,rows:[],needs:[]};
  if(dates.length<MIN_DAYS)return {...result,reason:'history'};
  if(today-dates.at(-1)>7)return {...result,reason:'stale'};
  if(dates.filter(d=>d%7===target%7).length<2)return {...result,reason:'weekday'};

  const requirements=new Map();
  const {recipes,items}=snapshot.inventory;
  const surplus=new Map();
  for(const event of snapshot.waste){
    if(event.reason!=='Overproduction'||!Number.isFinite(event.ts))continue;
    const day=dateIndex(event.ts);
    if(day>=today-7&&day<today)surplus.set(event.dish,(surplus.get(event.dish)||0)+event.qty);
  }
  for(const dish of snapshot.menu){
    const series=dates.map(day=>({day,qty:days.get(day).get(dish.id)||0}));
    const over=surplus.get(dish.id)||0;
    const soldDays=series.filter(x=>x.qty>0).length;
    if(soldDays<3){
      result.rows.push({id:dish.id,portions:null,soldDays,over});
      continue;
    }
    const scores=evaluate(series);
    const method=scores.ridge<scores.baseline?'ridge':'baseline';
    const fit=predict(series,target);
    const portions=Math.round(fit[method]);
    // Overproduction is a batching cue, not evidence of lower demand.
    const hold=over?Math.min(Math.floor(portions/4),Math.ceil(over/7)):0;
    result.rows.push({id:dish.id,portions,over,hold,method,scores,soldDays,
      recent:series.slice(-7).map(x=>({date:iso(x.day),qty:x.qty}))});
    for(const [id,units] of Object.entries(recipes[dish.id]||{})){
      requirements.set(id,(requirements.get(id)||0)+units*portions);
    }
  }
  result.needs=items.filter(i=>requirements.get(i.id)>0).map(i=>{
    const required=requirements.get(i.id);
    const unavailable=(i.lots||[]).reduce((sum,b)=>sum+(b.expiry<iso(target)?b.qty:0),0);
    const short=i.balance===null||i.balance<0?null:Math.max(0,required-i.balance+unavailable);
    return {id:i.id,required,short};
  });
  return result;
}

// Read-only example. No database calls or real inventory balances.
function example(menu,recipes,now=Date.now()){
  const today=dateIndex(now),orders=[];
  for(let i=42;i>0;i--){
    const day=today-i,weekend=[0,6].includes(new Date(day*DAY).getUTCDay());
    orders.push({ts:day*DAY,status:'DELIVERED',items:menu.map(({id},j)=>({
      id,qty:6+j+(i*(j+3)%5)+(weekend&&j%2===0?9:0)
    }))});
  }
  return forecast({menu,orders,inventory:{items:[],recipes},
    waste:[{dish:'p1',reason:'Overproduction',qty:9,ts:(today-2)*DAY}]},now);
}
module.exports={forecast,example};
