// The view log (routes-views.js), the People page's one table, dates with times, and the fixes the
// site adds to pages published before the template had them (page-fixes.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADA, SAM, STU, onSite, person, publish, publishFields, SITE, withFeature } from './helpers.js';
import { FIXED_MARK, withFixes } from '../site/page-fixes.js';
import { dateLabel, duration } from '../site/render.js';
import { lookedAt } from '../site/routes-views.js';

const BEA = 'bea.boss@example.test';
const visitOf = (text) => /data-visit="(\d+)"/.exec(text)?.[1];
const beat = (b, id, screens = []) => b.get(`/api/visits/${id}`, {
  method: 'POST', headers: { origin: SITE, 'content-type': 'application/json', 'x-requested-with': 'prototypes' }, body: JSON.stringify({ screens }),
});
const visits = async (s) => (await s.db.query('SELECT person_id, revision, active_seconds, screens FROM visits ORDER BY id')).rows;

test('dates on the site say the time too, in Phoenix', () => {
  assert.equal(dateLabel('2026-12-04T22:05:00Z'), 'Dec 4, 2026, 3:05 PM');
  assert.equal(dateLabel(null), '');
});

test('durations and what was looked at read as words', () => {
  assert.equal(duration(0), 'under a minute');
  assert.equal(duration(59), 'under a minute');
  assert.equal(duration(60 * 7 + 5), '7 min');
  assert.equal(duration(3600 + 300), '1 hr 5 min');
  assert.equal(duration(7200), '2 hr');
  assert.equal(lookedAt([]), 'Info only');
  assert.equal(lookedAt(['overview']), 'Info only');
  assert.equal(lookedAt(['s-team']), 'Prototype, 1 screen');
  assert.equal(lookedAt(['overview', 's-team', 's-job']), 'Info and prototype, 2 screens');
});

test('opening a feature writes a visit; beats add the time in front and the screens', onSite(async (s) => {
  const { ada, key } = await withFeature(s);
  await ada.post('/people', { email: SAM });
  const sam = await person(s, SAM, 'Sam Shared');
  const page = await sam.page(`/f/${key}`);
  assert.equal(page.status, 200);
  const id = visitOf(page.text);
  assert.ok(id, 'the frame carries the visit id');

  s.clock.t += 30_000;
  assert.equal((await beat(sam, id, ['overview'])).status, 200);
  s.clock.t += 30_000;
  await beat(sam, id, ['s-team', 'overview', 'not a screen', 'S-BAD']);
  s.clock.t += 10 * 60_000; // the tab sat hidden: not counted
  await beat(sam, id, ['s-job']);
  const [v] = await visits(s);
  assert.equal(v.revision, 1);
  assert.equal(v.active_seconds, 60);
  assert.deepEqual(v.screens, ['overview', 's-team', 's-job']);
}));

test('a beat only counts for the visit’s own person, and only from the site’s page', onSite(async (s) => {
  const { ada, key } = await withFeature(s);
  await ada.post('/people', { email: SAM });
  const sam = await person(s, SAM);
  const id = visitOf((await sam.page(`/f/${key}`)).text);
  assert.equal((await beat(ada, id)).status, 404, 'someone else’s visit');
  const noMark = await sam.get(`/api/visits/${id}`, { method: 'POST', headers: { origin: SITE, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(noMark.status, 403);
  const elsewhere = await sam.get(`/api/visits/${id}`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json', 'x-requested-with': 'prototypes' }, body: '{}' });
  assert.equal(elsewhere.status, 403);
}));

test('the Views page: admins only, admins’ own views hidden unless asked, who hasn’t opened it yet', onSite(async (s) => {
  const { ada, key } = await withFeature(s);
  await ada.post(`/f/${key}/shares`, { email: SAM });
  await ada.post(`/f/${key}/shares`, { email: STU });
  const sam = await person(s, SAM, 'Sam Shared');
  await sam.page(`/f/${key}`);
  await ada.page(`/f/${key}`);

  assert.equal((await sam.get('/views')).status, 403);
  assert.doesNotMatch((await sam.page('/')).text, /href="\/views"/);
  assert.doesNotMatch((await sam.page(`/f/${key}`)).text, /Who has viewed this/);

  const all = (await ada.page('/views')).text;
  assert.match(all, /Sam Shared/);
  assert.doesNotMatch(all, />Ada Admin<\/a>/);
  assert.match((await ada.page("/views?admins=1")).text, />Ada Admin<\/a> <span class="tag">Admin/);
  assert.match((await ada.page(`/f/${key}`)).text, /Who has viewed this/);

  const one = (await ada.page(`/views?feature=${key}`)).text;
  assert.match(one, /Opened by 1 of 2 people who can see it/);
  assert.match(one, /Not opened yet: stu\.stranger@example\.test/);
  assert.equal((await ada.get('/views?feature=nope')).status, 404);
  assert.equal((await ada.get('/views?person=x')).status, 404);
}));

test('VIEW_LOG_EMAILS narrows the log to those admins', onSite(async (s) => {
  const { key } = await withFeature(s);
  const bea = await person(s, BEA, 'Bea Boss');
  assert.equal((await bea.get('/views')).status, 403);
  assert.doesNotMatch((await bea.page(`/f/${key}`)).text, /Who has viewed this/);
  const ada = await person(s, ADA);
  assert.equal((await ada.get('/views')).status, 200);
}, { env: { VIEW_LOG_EMAILS: ADA } }));

test('People: one line each, a summary, tabs with counts, actions in a menu', onSite(async (s) => {
  const { ada, key } = await withFeature(s);
  s.clock.t = Date.parse('2026-12-04T22:05:00Z');
  const sam = await person(s, SAM, 'Sam Shared');
  await ada.post(`/f/${key}/shares`, { email: SAM });
  await sam.page(`/f/${key}`);
  await ada.post('/people', { email: 'new.hire@example.test' });
  const page = (await ada.page('/people')).text;
  assert.match(page, /3 people · 1 signed in this week · 1 not signed in yet/);
  assert.match(page, /Everyone <span>3<\/span>/);
  assert.match(page, /Sam Shared[\s\S]*1 feature[\s\S]*title="Dec 4, 2026, 3:05 PM">Today, 3:05 PM[\s\S]*Freeze header/);
  assert.match(page, /new\.hire@example\.test[\s\S]*Every feature[\s\S]*Not yet/);
  assert.match(page, /Remove from every feature/);
  const waiting = (await ada.page('/people?show=waiting')).text;
  assert.match(waiting, /new\.hire@example\.test/);
  assert.doesNotMatch(waiting, /<strong>Sam Shared<\/strong>/);
}));

test('Features: search, filters with counts, sort, and New for you', onSite(async (s) => {
  const { ada, token } = await withFeature(s);
  await publish(s, token, publishFields({ key: 'orbit-1-apples', title: 'Apples' }));
  await ada.post('/people', { email: SAM });
  const sam = await person(s, SAM);
  let home = (await sam.page('/')).text;
  assert.match(home, /New for you <span>2<\/span>/);
  await sam.page('/f/orbit-1-apples');
  home = (await sam.page('/')).text;
  assert.match(home, /New for you <span>1<\/span>/);
  const sorted = (await sam.page('/?sort=name')).text;
  assert.ok(sorted.indexOf('Apples') < sorted.indexOf('Freeze header'));
  const found = (await sam.page('/?q=freeze')).text;
  assert.doesNotMatch(found, /<strong>Apples<\/strong>/);
  assert.match(found, /<strong>Freeze header<\/strong>/);
  assert.match((await ada.page('/')).text, /Opened by 1 of 1/);
  assert.doesNotMatch(home, /Opened by/);
}));

test('older pages get the panel and Dark fixes when served; pages that have them are sent as they are', onSite(async (s) => {
  const old = Buffer.from('<!doctype html><title>old</title><div class="pt-app"></div>');
  const fixed = withFixes(old).toString();
  assert.ok(fixed.startsWith(old.toString()));
  assert.match(fixed, new RegExp(`data-site-fix="${FIXED_MARK}"`));
  assert.match(fixed, /height: 100vh/);
  const current = Buffer.from(`<style>/* ${FIXED_MARK} */</style>`);
  assert.equal(withFixes(current), current);

  const { ada, token } = await withFeature(s);
  await publish(s, token, publishFields({ page_version: '2', page: { filename: 'page.html', type: 'text/html; charset=utf-8', data: '<!doctype html><title>new</title><style>/* pt-fixes-2026-12 */</style>' } }));
  const frame = { headers: { 'sec-fetch-dest': 'iframe' } };
  const r1 = await (await ada.get('/f/orbit-296-freeze-header/r1/page', frame)).text();
  assert.match(r1, /data-site-fix/);
  const r2 = await (await ada.get('/f/orbit-296-freeze-header/r2/page', frame)).text();
  assert.doesNotMatch(r2, /data-site-fix/);
}));

test('a revision list shows when each was published', onSite(async (s) => {
  const { ada, token } = await withFeature(s);
  s.clock.t = Date.parse('2026-12-04T22:05:00Z');
  await publish(s, token, publishFields({ page_version: '2' }));
  const page = (await ada.page('/f/orbit-296-freeze-header')).text;
  assert.match(page, /Revision 2 \(latest\)<\/b><small>Dec 4, 2026, 3:05 PM<\/small>/);
}));
