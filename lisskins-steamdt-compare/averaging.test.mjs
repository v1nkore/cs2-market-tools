import test from 'node:test';
import assert from 'node:assert/strict';
import {buildPlan} from './averaging.mjs';
import {withOffers} from './offers.mjs';
const item = {name:'X FT', cost:501.2222, qty:2, targetQty:5, targetAvg:200, entry:165};
const row = withOffers({name:item.name, buff_rub:150}, new Map([[1,170],[2,150],[3,150],[4,180]]), 1);
const calc = (changes={}, quote=row, entry=165) => buildPlan({items:[{...item,...changes}]},{rows:[quote]},
  new Map([[item.name, {days:120, entry}]])).items[0];
test('sorted price levels, market cap, fractional basis and partial fills', () => {
  assert.deepEqual(row.lis_levels, [[150,2],[170,1],[180,1]]);
  const p = calc();
  assert.equal(p.math,166.25);
  assert.equal(p.limit,160.5);
  assert.equal(p.available,2);
  assert.equal(p.spend,470);
  assert.equal(p.projected,(501.2222+470)/5);
  assert.equal(calc({},row,145).available,0);
  assert.equal(calc({targetAvg:190}).math,149.59);
  assert.equal(calc({targetAvg:190}).limit,160.5);
  assert.equal(calc({targetAvg:190}).need,5);
  assert.equal(calc({},row,null).limit,null);
});
test('hold, missing listings, missing quotes and impossible targets', () => {
  assert.equal(calc({targetQty:2}).projected,item.cost/2);
  assert.equal(calc({targetQty:7}).spend,null);
  assert.equal(calc({}, {...row,name:'X MW'}).projected,null);
  assert.equal(calc({}, {...row,good_limit_rub:null}).limit,null);
  assert.equal(calc({targetAvg:90}).math,null);
  assert.throws(()=>calc({targetQty:1}));
});
test('the monthly trigger is independent of a deep discount needed for the final average', () => {
  const p = calc({qty:10,cost:31500,targetQty:12,targetAvg:2900,entry:1600},
    {...row,lis_rub:2300,good_limit_rub:2500,lis_levels:[[2300,6]]},2150);
  assert.equal(p.math,1650);
  assert.equal(p.limit,2150);
  assert.equal(p.need,4);
  assert.equal(p.available,0);
  assert.ok(p.atLimit>2900 && p.atLimit<3050);
});
test('a price above cost is not an averaging signal',()=>{
  const p=calc({cost:280,targetAvg:125});
  assert.equal(p.hold,true);
  assert.equal(p.limit,null);
  assert.equal(p.budget,0);
  assert.equal(p.available,null);
  assert.equal(calc({cost:310,targetAvg:120}).limit,150);
});

test('watch and no-add prices do not change the portfolio or spending',()=>{
 const watch={...row,name:'Other FT'};
 const plan=buildPlan({items:[{...item,targetQty:2}]},{rows:[row,watch]},new Map([[item.name,{entry:152}],[watch.name,{entry:155}]]));
 assert.equal(plan.items.length,1);
 assert.equal(plan.items[0].limit,152);
 assert.equal(plan.items[0].budget,0);
 assert.equal(plan.items[0].after,item.cost);
 assert.equal(plan.watch[0].limit,155);
 assert.equal(plan.watch[0].first,true);
});
