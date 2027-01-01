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
  // Revert to regularization when the weekday has fewer than three samples.
  const seasonal=same.length>=3?mean(same.map(x=>x.qty)):center+effect;
  return {seasonal,ridge:center+effect,baseline:mean(history.slice(-7).map(x=>x.qty)),matches:same.length};
}

// On each validation date, simulate forecasting tomorrow with yesterday
// as the last available observation. Exclude the intervening day too.
function evaluate(series){
  const errors=series.slice(-7).map(obs=>{
    const train=series.filter(x=>x.day<obs.day-1);
    const fit=predict(train,obs.day);
    return {seasonal:Math.abs(fit.seasonal-obs.qty),ridge:Math.abs(fit.ridge-obs.qty),baseline:Math.abs(fit.baseline-obs.qty)};
  });
  return {seasonal:mean(errors.map(e=>e.seasonal)),ridge:mean(errors.map(e=>e.ridge)),baseline:mean(errors.map(e=>e.baseline))};
}

function chooseMethod(scores,matches){
  const best=scores.ridge<scores.baseline?'ridge':'baseline';
  return matches>=3 && scores.seasonal<scores[best]?'seasonal':best;
}

// Replay the full selection procedure at each historical cutoff. The actual
// sale is used for scoring only, never for choosing that day's method.
function backtest(series){
  const days=[];
  for(const obs of series.slice(-7)){
    const train=series.filter(x=>x.day<obs.day-1);
    if(train.length<MIN_DAYS || obs.day-1-train.at(-1).day>7 ||
       train.filter(x=>x.qty>0).length<3)continue;
    const fit=predict(train,obs.day);
    if(fit.matches<2)continue;
    const method=chooseMethod(evaluate(train),fit.matches);
    days.push({date:iso(obs.day),actual:obs.qty,method,
      predicted:Math.round(fit[method]),average:Math.round(fit.baseline)});
  }
  if(!days.length)return null;
  const error=key=>mean(days.map(d=>Math.abs(d[key]-d.actual)));
  return {days,mae:error('predicted'),baselineMae:error('average')};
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
    const fit=predict(series,target);
    const method=chooseMethod(scores,fit.matches);
    const portions=Math.round(fit[method]);
    // Overproduction is a batching cue, not evidence of lower demand.
    const hold=over?Math.min(Math.floor(portions/4),Math.ceil(over/7)):0;
    result.rows.push({id:dish.id,portions,over,hold,method,scores,soldDays,backtest:backtest(series),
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
// Read-only owner suggestions. Use completed India days, independent of the chart filter.
function recommendations({inventory,menu,waste,plan},now=Date.now()){
  const today=dateIndex(now), tips=[];
  const lots=inventory.items.flatMap(item=>(item.lots||[]).map(lot=>({...lot,item})))
    .sort((a,b)=>a.expiry.localeCompare(b.expiry));
  const expired=lots.filter(l=>l.expiry<iso(today));
  const soon=lots.find(l=>l.expiry>=iso(today)&&l.expiry<=iso(today+2));
  const describe=l=>l.item.name+' · '+l.qty+' '+l.item.unit;
  if(expired.length){
    const first=expired[0];
    tips.push({kind:'expired',title:describe(first),
      detail:'Expired '+first.expiry+'. Separate expired stock and record disposal.'+
        (expired.length>1?' Check '+(expired.length-1)+' more expired batches.':'')});
  }
  if(soon){
    const dish=menu.find(d=>inventory.recipes[d.id]?.[soon.item.id]);
    const when=soon.expiry===iso(today)?'today':soon.expiry===iso(today+1)?'tomorrow':soon.expiry;
    tips.push({kind:'soon',title:describe(soon),
      detail:'Due '+when+'. Check the label and condition before service.'+
        (dish?' Recipe to check for existing orders: '+dish.name+'.':'')});
  }
  const batches=plan.rows.filter(r=>r.hold>0&&r.portions>r.hold)
    .sort((a,b)=>b.hold-a.hold||b.over-a.over);
  if(batches.length){
    const r=batches[0];
    tips.push({kind:'batch',title:menu.find(d=>d.id===r.id).name,
      detail:r.over+' extra portions logged in 7 days. Start with '+(r.portions-r.hold)+
        ' of '+r.portions+' forecast tomorrow. Make the rest as ordered.'});
  }
  const actions={
    Spillage:'Check serving containers and handoffs.',
    Returned:'Check order accuracy and ask why dishes came back.',
    Overproduction:'Try a smaller first batch and track repeat orders.',
    Expired:'Review holding times and label preparation dates.'
  };
  const groups=new Map();
  for(const e of waste){
    const day=dateIndex(e.ts);
    if(!Number.isFinite(day)||day<today-7||day>=today||!Object.hasOwn(actions,e.reason))continue;
    if(e.reason==='Overproduction'&&batches[0]?.id===e.dish)continue;
    const key=e.dish+'|'+e.reason;
    const g=groups.get(key)||{dish:e.dish,reason:e.reason,qty:0};
    g.qty+=e.qty;
    groups.set(key,g);
  }
  const top=[...groups.values()].sort((a,b)=>b.qty-a.qty)[0];
  if(top){
    const dish=menu.find(d=>d.id===top.dish);
    if(dish)tips.push({kind:'review',title:dish.name,
      detail:top.reason+' · '+top.qty+(top.qty===1?' portion':' portions')+' in 7 days. '+actions[top.reason]});
  }
  return tips;
}
module.exports={forecast,example,recommendations};
