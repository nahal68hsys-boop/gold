// Offline tests: parser, validation, change rule, and a full run with a fake D1 and fake fetch.
import assert from 'node:assert/strict';
import { parseBajus, validate, decide, run } from './src/index.js';

const enPage = (a, b, c, d) => `<html><head><script>var x="22 KARAT Gold 1 BDT/GRAM"</script></head><body>
<nav><a>Home</a><a>সনাতন</a></nav>
<table><tr><th>Product</th><th>Description</th><th>Price</th></tr>
<tr><td><b>22 KARAT</b> Gold</td><td>CADMIUM (HALLMARKED GOLD)</td><td><span>${a}</span> BDT/GRAM</td></tr>
<tr><td>21 KARAT Gold</td><td>CADMIUM (HALLMARKED GOLD)</td><td>${b} BDT/GRAM</td></tr>
<tr><td>18 KARAT Gold</td><td>CADMIUM (HALLMARKED GOLD)</td><td>${c} BDT/GRAM</td></tr>
<tr><td>TRADITIONAL Gold</td><td></td><td>${d} BDT/GRAM</td></tr></table>
<p>প্রতি ভরি স্বর্ণের দাম gold price</p></body></html>`;

const bnPage = `<div><h3>Gold And Silver Rate</h3><ul>
<li>২২ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম স্বর্ণের মূল্য : ১৭৪৬০/-</li>
<li>২১ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম স্বর্ণের মূল্য : ১৬৬৭৫/-</li>
<li>১৮ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম স্বর্ণের মূল্য : ১৪৩২৫/-</li>
<li>২২ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম রূপার মূল্য : ২৭৫/-</li>
<li>২১ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম রূপার মূল্য : ২৬৫/-</li>
<li>১৮ ক্যা: ক্যাডমিয়াম (হলমার্ককৃত) প্রতি গ্রাম রূপার মূল্য : ২২৫/-</li>
<li>সনাতন পদ্ধতির প্রতি গ্রাম স্বর্ণের মূল্য : ১১৬৭৫/-</li>
<li>সনাতন পদ্ধতির প্রতি গ্রাম রূপার মূল্য : ১৭০/-</li></ul></div>`;

// 1. English table (gold only)
let p = parseBajus(enPage('17,460', '16,675', '14,325', '11,675'));
assert.deepEqual(p.gold, { k22: 17460, k21: 16675, k18: 14325, sn: 11675 });
assert.equal(p.silver, null);

// 2. Bengali home page lines (gold and silver, Bengali digits)
p = parseBajus(bnPage);
assert.deepEqual(p.gold, { k22: 17460, k21: 16675, k18: 14325, sn: 11675 });
assert.deepEqual(p.silver, { k22: 275, k21: 265, k18: 225, sn: 170 });

// 3. A missing price must not borrow the next row's number
p = parseBajus(enPage('', '16,675', '14,325', '11,675').replace('<span></span> BDT/GRAM', 'N/A'));
assert.equal(p.gold, null);

// 4. Validation
assert.equal(validate({ k22: 17460, k21: 16675, k18: 14325, sn: 11675 }, null).errors.length, 0);
assert.ok(validate({ k22: 17460, k21: 16675, k18: 18000, sn: 11675 }, null).errors.length > 0);
assert.ok(validate(null, null).errors.length > 0);
assert.equal(validate({ k22: 17460, k21: 16675, k18: 14325, sn: 11675 }, { k22: 1, k21: 1, k18: 1, sn: 1 }).silverOk, false);

// 5. Change rule
const g = { k22: 17460, k21: 16675, k18: 14325, sn: 11675 };
const row = { g22: 17460, g21: 16675, g18: 14325, gsn: 11675, s22: null };
assert.equal(decide(null, g, null).action, 'save');
assert.equal(decide(row, g, null).action, 'none');
const g2 = { k22: 17560, k21: 16770, k18: 14410, sn: 11740 };
assert.equal(decide(row, g2, null).action, 'save');
const big = { k22: 25000, k21: 23875, k18: 20500, sn: 16700 };
const dBig = decide(row, big, null);
assert.equal(dBig.action, 'hold');
assert.equal(decide(row, big, null, dBig.sig).action, 'save');

// 6. Full run with fake fetch and fake D1
const db = { prices: [], meta: {} };
const fakeDB = {
  prepare(sql) {
    return {
      args: [],
      bind(...a) { this.args = a; return this; },
      async first() {
        if (sql.startsWith('SELECT * FROM prices')) return db.prices.at(-1) || null;
        if (sql.startsWith('SELECT value FROM meta')) return db.meta[this.args[0]] ? { value: db.meta[this.args[0]] } : null;
        throw new Error('unexpected first: ' + sql);
      },
      async run() {
        if (sql.startsWith('INSERT INTO prices')) {
          const a = this.args; db.prices.push({ changed_at: a[0], g22: a[1], g21: a[2], g18: a[3], gsn: a[4], s22: a[5], s21: a[6], s18: a[7], ssn: a[8], source: a[9] });
        } else if (sql.startsWith('INSERT INTO meta')) db.meta[this.args[0]] = this.args[1];
        else throw new Error('unexpected run: ' + sql);
      },
    };
  },
};
let hookCalls = 0, pageA = enPage('17,460', '16,675', '14,325', '11,675'), pageB = bnPage, down = false;
globalThis.fetch = async (url) => {
  if (String(url).includes('hook.example')) { hookCalls++; return new Response('{}', { status: 200 }); }
  if (down) throw new Error('connect failed');
  const body = String(url).endsWith('/gold-price') ? pageA : pageB;
  return new Response(body, { status: 200 });
};
const env = { DB: fakeDB, DEPLOY_HOOK_URL: 'https://hook.example/x' };

let r = await run(env);
assert.equal(r.action, 'save'); assert.equal(db.prices.length, 1); assert.equal(hookCalls, 1);
assert.equal(db.prices[0].s22, 275);                        // silver came from the home page
r = await run(env);
assert.equal(r.action, 'none'); assert.equal(db.prices.length, 1); assert.equal(hookCalls, 1); // nothing saved, no rebuild
pageA = enPage('17,560', '16,770', '14,410', '11,740'); pageB = bnPage.replace('১৭৪৬০', '১৭৫৬০').replace('১৬৬৭৫', '১৬৭৭০').replace('১৪৩২৫', '১৪৪১০').replace('১১৬৭৫', '১১৭৪০');
r = await run(env);
assert.equal(r.action, 'save'); assert.equal(db.prices.length, 2); assert.equal(hookCalls, 2);
assert.equal(db.prices[1].s22, 275);                        // silver kept when only the gold page was read
down = true;
r = await run(env);
assert.equal(r.ok, false); assert.equal(db.prices.length, 2);   // outage keeps the last good prices
assert.equal(JSON.parse(db.meta.status).failCount, 1);
down = false;
r = await run(env);
assert.equal(r.ok, true); assert.equal(JSON.parse(db.meta.status).failCount, 0);

// 7. Dry run needs no database
r = await run({}, { dry: true });
assert.equal(r.ok, true); assert.equal(r.gold.k22, 17560);

console.log('all bot tests passed');
