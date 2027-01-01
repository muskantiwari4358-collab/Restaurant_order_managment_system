'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require.resolve('./docs/index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

// Each context represents a new tab, with no backend or persistent storage.
function openDemo() {
  const fields = {}, events = {};
  const field = key => fields[key] ??= {
    showModal() { this.open = true; },
    close() { this.open = false; }
  };
  const context = vm.createContext({
    document: {querySelector: field, addEventListener: (key, fn) => events[key] = fn},
    window: {scrollTo() {}}, setTimeout() {}, clearTimeout() {}, TextEncoder
  });
  vm.runInContext(script, context);
  return {
    click: dataset => events.click({target: {closest: () => ({dataset})}}),
    submit: id => events.submit({target: {id}, preventDefault() {}}),
    screen: () => field('main').innerHTML,
    state: vm.runInContext('store', context),
    importCSV: context.importSample
  };
}

test('sample ticket moves through all four stations and resets in a new tab', async () => {
  const {click, submit, screen, state} = openDemo();
  const milk = () => state.items.find(i => i.id === 'milk').balance;
  const initial = milk();
  await click({plan: 'live'});
  assert.match(screen(), /Ingredient check/);
  assert.match(screen(), /Past forecasts · 7 days/);
  assert.match(screen(), /class="comparison"><span>Planned<\/span><span>Sold/);
  assert.equal((screen().match(/class="pair"/g)||[]).length,49);
  assert.doesNotMatch(screen(), /height:(NaN|Infinity)/);
  assert.match(screen(), /Average miss in portions per day/);
  await click({overview: ''});
  await click({inventory: ''});
  assert.match(screen(), /Expiry watch/);
  await click({view: '1'});
  await click({more: '0'});
  await click({more: '6'});
  await submit('checkout');
  const ticket = state.orders.at(-1);
  assert.equal(ticket.total, 368);
  assert.equal(milk(), initial);
  await click({view: '2'});
  assert.ok(screen().includes(ticket.id.slice(4)));
  await click({advance: ticket.id});
  assert.equal(milk(), initial - 200);
  await click({view: '3'});
  assert.ok(screen().includes(ticket.id.slice(4)));
  await click({advance: ticket.id});
  assert.equal(milk(), initial - 200);
  await click({view: '1'});
  assert.match(screen(), /Delivered/);
  await click({view: '0'});
  assert.match(screen(), /36 delivered orders/);
  assert.equal(openDemo().state.orders.length, state.orders.length - 1);
});

test('sample CSV preview is read-only, rejects stale imports and skips duplicates', () => {
  const {importCSV, state} = openDemo();
  const csv = 'date_ist,dish_id,portions_wasted,waste_reason,unit_cost_inr\n2020-01-01,b1,2,Returned,32.45';
  const before = state.waste.length;
  const preview = importCSV(csv);
  assert.equal(preview.cost, 6490);
  assert.equal(state.waste.length, before);
  assert.equal(importCSV(csv, preview.previewId).added, 1);
  assert.throws(() => importCSV(csv, preview.previewId), /changed/);
  assert.equal(importCSV(csv).duplicates, 1);
  assert.equal(state.waste.length, before + 1);
});

test('forecast comparisons show errors and dates for each dish in both samples', async () => {
  const {click,screen}=openDemo();
  for (const plan of ['live','example']) {
    await click({plan});
    assert.equal((screen().match(/class="score"/g)||[]).length,7);
    assert.equal((screen().match(/was closer by|Both methods had the same error/g)||[]).length,7);
    assert.match(screen(),/<th scope="row">\d{1,2} [A-Za-z]+<\/th>/);
    assert.doesNotMatch(screen(),/NaN|Invalid Date/);
  }
});
