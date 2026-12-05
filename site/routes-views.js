// The view log: who opened which prototype, when, for how long, and what they looked at.
//   POST /api/visits/<id>   the open page says it's still being looked at (wrapper.js, every 30s)
//   GET  /views             the log. ?feature=<key> one feature, with who hasn't opened it yet;
//                           ?person=<id> one person; ?admins=1 counts admins' own visits too
//
// Only those in canSeeViews (access.js) see the log or any link to it: admins, narrowed to
// VIEW_LOG_EMAILS when that's set. A visit is written when the feature page opens (recordVisit,
// from routes-feature.js), so a person who never opens a link has no row at all.

import { canSeeViews } from './access.js';
import { HttpError, readJson, sendHtml, sendJson } from './http.js';
import { count, duration, html, layout, peopleCount, when } from './render.js';
import { iso } from './sessions.js';

/** A beat further apart than this means the page was hidden or asleep: that gap isn't counted. */
export const BEAT_GAP_SECONDS = 75;
const MAX_SCREENS = 300;
const SCREEN = /^(overview|s-[a-z0-9-]{1,118})$/;
const ROWS = 300;

/** A new visit to a feature's page: its id, which the page sends back with each beat. */
export async function recordVisit(db, { featureId, personId, revision, at }) {
  const { rows } = await db.query(
    'INSERT INTO visits (feature_id, person_id, revision, started_at, last_seen_at) VALUES ($1, $2, $3, $4, $4) RETURNING id',
    [featureId, personId, revision, iso(at)],
  );
  return String(rows[0].id);
}

/** "Info only", "Prototype, 1 screen", "Info and prototype, 6 screens". */
export function lookedAt(screens) {
  const list = Array.isArray(screens) ? screens : [];
  const proto = list.filter((s) => s !== 'overview').length;
  if (!proto) return 'Info only';
  return `${list.includes('overview') ? 'Info and prototype' : 'Prototype'}, ${count(proto, 'screen')}`;
}

export default function viewRoutes(ctx) {
  const { db, config, now } = ctx;

  /** Everyone who can see this feature without being an admin: shared on it, or on every feature. */
  async function audience(featureId) {
    const { rows } = await db.query(
      `SELECT e.email, p.id, p.name FROM (
          SELECT email FROM shares WHERE feature_id = $1 AND removed_at IS NULL
          UNION SELECT email FROM viewers WHERE removed_at IS NULL) e
        LEFT JOIN people p ON p.email = e.email ORDER BY coalesce(p.name, e.email)`,
      [featureId],
    );
    const admins = config.adminEmails();
    return rows.filter((r) => !admins.has(r.email));
  }

  async function page({ res, person, token, url }) {
    const key = url.searchParams.get('feature');
    const who = url.searchParams.get('person');
    const withAdmins = url.searchParams.get('admins') === '1';
    if (who !== null && !/^\d{1,18}$/.test(who)) throw new HttpError(404, 'There’s nobody with that id.');
    const feature = key === null ? null : (await db.query('SELECT id, key, title FROM features WHERE key = $1', [key])).rows[0];
    if (key !== null && !feature) throw new HttpError(404, 'There’s no feature at this address.');
    const subject = who === null ? null : (await db.query('SELECT id, name, email FROM people WHERE id = $1', [who])).rows[0];
    if (who !== null && !subject) throw new HttpError(404, 'There’s nobody with that id.');

    const admins = [...config.adminEmails()];
    const t = now();
    const { rows: visits } = await db.query(
      `SELECT v.started_at, v.last_seen_at, v.active_seconds, v.screens, v.revision,
              f.key, f.title, p.id AS person_id, p.name, p.email
         FROM visits v JOIN features f ON f.id = v.feature_id JOIN people p ON p.id = v.person_id
        WHERE ($1::bigint IS NULL OR v.feature_id = $1) AND ($2::bigint IS NULL OR v.person_id = $2)
          AND ($3::boolean OR NOT (p.email = ANY($4::text[])))
        ORDER BY v.started_at DESC LIMIT ${ROWS}`,
      [feature?.id ?? null, subject?.id ?? null, withAdmins || subject !== null, admins],
    );

    // For one feature: who could open it and hasn't yet.
    let reach = null;
    if (feature) {
      const people = await audience(feature.id);
      const opened = new Set((await db.query('SELECT DISTINCT p.email FROM visits v JOIN people p ON p.id = v.person_id WHERE v.feature_id = $1', [feature.id])).rows.map((r) => r.email));
      reach = { total: people.length, opened: people.filter((p) => opened.has(p.email)).length, waiting: people.filter((p) => !opened.has(p.email)) };
    }

    const link = (params) => {
      const q = new URLSearchParams({ ...(feature ? { feature: feature.key } : {}), ...(subject ? { person: String(subject.id) } : {}), ...(withAdmins ? { admins: '1' } : {}), ...params });
      for (const [k, v] of [...q]) if (v === '') q.delete(k);
      const s = q.toString();
      return s ? `/views?${s}` : '/views';
    };
    const recent = visits.filter((v) => t - new Date(v.started_at).getTime() < 7 * 864e5);
    const heading = feature ? `Views of ${feature.title}` : subject ? `Views by ${subject.name || subject.email}` : 'Views';

    const body = html`<h1>${heading}</h1>
<p class="muted summary">${count(recent.length, 'view')} in the last 7 days by ${peopleCount(new Set(recent.map((v) => v.person_id)).size)} · time is counted only while the prototype is in front of them · only ${config.viewLogEmails().size ? 'you and the others named in the site’s settings' : 'admins'} see this page</p>
${(feature || subject) && html`<p class="crumb"><a href="/views${withAdmins ? '?admins=1' : ''}">← All views</a></p>`}
${reach && html`<section class="block"><h2>Opened by ${reach.opened} of ${peopleCount(reach.total)} who can see it</h2>
${reach.waiting.length
    ? html`<p class="muted">Not opened yet: ${reach.waiting.map((p, i) => html`${i ? ', ' : ''}${p.id ? html`<a href="/views?person=${p.id}">${p.name || p.email}</a>` : p.email}`)}${'.'}</p>`
    : reach.total ? html`<p class="muted">Everyone who can see it has opened it.</p>` : html`<p class="muted">It isn’t shared with anyone yet.</p>`}
</section>`}
<p class="filters">${subject === null && html`${withAdmins
    ? html`<a href="${link({ admins: '' })}">Hide admins’ own views</a>`
    : html`<a href="${link({ admins: '1' })}">Include admins’ own views</a>`}`}</p>
${visits.length
    ? html`<table class="table"><thead><tr><th>When</th>${!subject && html`<th>Who</th>`}${!feature && html`<th>Prototype</th>`}<th>Time spent</th><th>Looked at</th></tr></thead><tbody>
${visits.map((v) => html`<tr>
  <td class="nowrap">${when(v.started_at, t)}</td>
  ${!subject && html`<td><a href="${`/views?person=${v.person_id}`}">${v.name || v.email}</a>${admins.includes(v.email) && html` <span class="tag">Admin</span>`}</td>`}
  ${!feature && html`<td><a href="${`/views?feature=${v.key}`}">${v.title}</a><small>Revision ${v.revision ?? '?'}</small></td>`}
  <td class="nowrap">${duration(v.active_seconds)}</td>
  <td>${lookedAt(v.screens)}${feature && html`<small>Revision ${v.revision ?? '?'}</small>`}</td>
</tr>`)}
</tbody></table>${visits.length === ROWS && html`<p class="muted">The latest ${ROWS} shown.</p>`}`
    : html`<p class="empty">No views yet${withAdmins || subject ? '' : ' from anyone but admins'}.</p>`}`;
    sendHtml(res, 200, layout({ title: heading, person, token, section: 'views', body }));
  }

  return [
    {
      method: 'GET', path: '/views', auth: 'admin',
      async run(call) {
        if (!canSeeViews(call.person, config)) throw new HttpError(403, 'Only the people named in the site’s settings see the view log.');
        await page(call);
      },
    },
    {
      method: 'POST', path: /^\/api\/visits\/(\d{1,18})$/, auth: 'session',
      async run({ req, res, person, m }) {
        const body = await readJson(req);
        const given = Array.isArray(body?.screens) ? body.screens.filter((s) => typeof s === 'string' && SCREEN.test(s)) : [];
        const t = now();
        const found = (await db.query('SELECT last_seen_at, screens FROM visits WHERE id = $1 AND person_id = $2', [m[1], person.id])).rows[0];
        if (!found) throw new HttpError(404, 'There’s no such visit.');
        const gap = Math.max(0, Math.round((t - new Date(found.last_seen_at).getTime()) / 1000));
        const screens = [...new Set([...(found.screens ?? []), ...given])].slice(0, MAX_SCREENS);
        await db.query(
          'UPDATE visits SET last_seen_at = $2, active_seconds = active_seconds + $3, screens = $4 WHERE id = $1',
          [m[1], iso(t), gap <= BEAT_GAP_SECONDS ? gap : 0, JSON.stringify(screens)],
        );
        sendJson(res, 200, { ok: true });
      },
    },
  ];
}
