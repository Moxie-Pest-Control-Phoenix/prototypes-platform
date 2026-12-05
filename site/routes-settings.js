// Settings and people, for admins.
//   GET    /settings                  your publish tokens
//   POST   /settings/tokens           make one: shown once, on the answer to this post
//   DELETE /settings/tokens/<id>      revoke one of yours
//   GET    /people                    everyone: what they can see, when they signed in, what they last opened
//   POST   /people                    add someone by email: they see every feature (viewers table)
//   DELETE /people                    remove them (email in the form)
//   POST   /people/<id>/revoke        ends all that person's sessions
//
// A token is 32 random bytes, ptp_<base64url>, kept only as a SHA-256 and tied to one admin. The
// token auth itself is in tokens.js.

import { randomToken, sha256 } from './google.js';
import { HttpError, redirect, sendHtml } from './http.js';
import { buttonForm, count, dateLabel, formField, html, initials, layout, peopleCount, when } from './render.js';
import { iso } from './sessions.js';
import { emailProblem } from './routes-shares.js';

export default function settingsRoutes(ctx) {
  const { db, config, now } = ctx;

  async function settings({ res, person, token }, { made = null, problem = null } = {}) {
    const { rows } = await db.query('SELECT id, label, created_at, last_used_at, revoked_at FROM publish_tokens WHERE person_id = $1 ORDER BY created_at DESC', [person.id]);
    sendHtml(res, problem ? 400 : 200, layout({
      title: 'Settings', person, token, section: 'settings',
      body: html`<h1>Settings</h1>
<section class="block"><h2>Publish tokens</h2>
<p class="muted">A token lets a laptop publish with <code>publish.py</code>. It’s yours alone, and it stops working if you stop being an admin.</p>
${made && html`<div class="notice" role="status">
  <p><strong>Copy this now. It won’t be shown again.</strong></p>
  <p class="linkline"><code>${made}</code> <button class="btn quiet" type="button" data-copy="${made}" hidden>Copy</button></p>
  <p>Put it in <code>~/.claude/prototypes.json</code> as <code>{"site": "${config.siteUrl}", "token": "…"}</code>, then <code>chmod 600</code> that file.</p>
</div>`}
<form class="add" method="post" action="/settings/tokens">${formField(token)}
  <label for="label">New token</label>
  <div class="field"><input id="label" name="label" required maxlength="80" autocomplete="off" placeholder="My laptop"><button class="btn primary" type="submit">Make token</button></div>
  ${problem && html`<p class="notice bad" role="alert">${problem}</p>`}
</form>
${rows.length
    ? html`<ul class="list">${rows.map((t) => html`<li class="row">
  <span class="grow"><strong>${t.label}</strong><small>Made ${dateLabel(t.created_at)} · ${t.last_used_at ? `Last used ${dateLabel(t.last_used_at)}` : 'Never used'}</small></span>
  ${t.revoked_at ? html`<span class="tag">Revoked</span>` : buttonForm({ action: `/settings/tokens/${t.id}`, token, label: 'Revoke', method: 'DELETE', cls: 'btn quiet' })}
</li>`)}</ul>`
    : html`<p class="empty">No tokens yet.</p>`}
</section>`,
    }));
  }

  /**
   * Everyone, one line each: who they are, what they can see, when they last signed in, and (for
   * those who see the view log) what they last opened. A summary and filter tabs on top; the rare
   * actions sit in a menu at the end of the line.
   */
  async function people({ res, person, token, url }, { problem = null, email = '' } = {}) {
    const t = now();
    const { rows } = await db.query(
      `WITH everyone AS (SELECT email FROM people UNION SELECT email FROM viewers WHERE removed_at IS NULL)
       SELECT e.email, p.id, p.name, p.created_at, p.last_sign_in_at,
          v.added_at AS every_since,
          (SELECT count(*)::int FROM shares s JOIN features f ON f.id = s.feature_id
            WHERE s.email = e.email AND s.removed_at IS NULL AND f.archived_at IS NULL) AS shared,
          (SELECT count(*)::int FROM access_requests a WHERE a.person_id = p.id AND a.resolved_at IS NULL) AS asked,
          (SELECT count(*)::int FROM sessions x WHERE x.person_id = p.id AND x.revoked_at IS NULL AND x.expires_at > $1) AS live,
          lv.started_at AS viewed_at, lv.title AS viewed_title
         FROM everyone e
         LEFT JOIN people p ON p.email = e.email
         LEFT JOIN viewers v ON v.email = e.email AND v.removed_at IS NULL
         LEFT JOIN LATERAL (SELECT vi.started_at, f.title FROM visits vi JOIN features f ON f.id = vi.feature_id
                             WHERE vi.person_id = p.id ORDER BY vi.started_at DESC LIMIT 1) lv ON true
        ORDER BY p.last_sign_in_at DESC NULLS LAST, coalesce(nullif(p.name, ''), e.email)`,
      [iso(t)],
    );
    const admins = config.adminEmails();
    const kindOf = (r) => (admins.has(r.email) ? 'admins' : r.every_since ? 'every' : r.shared ? 'shared' : 'none');
    const TABS = [['all', 'Everyone'], ['every', 'Every feature'], ['shared', 'Some features'], ['admins', 'Admins'], ['none', 'No access'], ['waiting', 'Not signed in yet']];
    const counts = { all: rows.length, waiting: rows.filter((r) => !r.last_sign_in_at).length };
    for (const r of rows) counts[kindOf(r)] = (counts[kindOf(r)] ?? 0) + 1;
    const asked = String(url?.searchParams.get('show') ?? 'all');
    const show = TABS.some(([k]) => k === asked) ? asked : 'all';
    const shown = rows.filter((r) => show === 'all' || (show === 'waiting' ? !r.last_sign_in_at : kindOf(r) === show));
    const week = rows.filter((r) => r.last_sign_in_at && t - new Date(r.last_sign_in_at).getTime() < 7 * 864e5).length;

    const canSeeWords = (r) => ({
      admins: 'Everything (admin)',
      every: 'Every feature',
      shared: `${count(r.shared, 'feature')}`,
      none: r.asked > 0 ? 'Nothing yet, asked' : 'Nothing yet',
    })[kindOf(r)];
    const menu = (r) => {
      const items = [
        r.every_since && buttonForm({ action: '/people', token, label: 'Remove from every feature', method: 'DELETE', cls: 'menu-item', fields: { email: r.email } }),
        r.live > 0 && buttonForm({ action: `/people/${r.id}/revoke`, token, label: 'Sign out everywhere', cls: 'menu-item' }),
        person.views && r.id && html`<a class="menu-item" href="/views?person=${r.id}">See what they viewed</a>`,
      ].filter(Boolean);
      return items.length ? html`<details class="dots"><summary aria-label="More for ${r.name || r.email}">⋯</summary><div class="dots-menu">${items}</div></details>` : '';
    };
    sendHtml(res, problem ? 400 : 200, layout({
      title: 'People', person, token, section: 'people',
      body: html`<div class="head-row"><div class="grow"><h1>People</h1>
<p class="muted summary">${peopleCount(rows.length)} · ${week} signed in this week · ${counts.waiting} not signed in yet</p></div>
<details class="add-person"${problem ? html` open` : ''}>
  <summary class="btn primary">Add a person</summary>
  <form class="add pop" method="post" action="/people">${formField(token)}
    <label for="email">Their email</label>
    <div class="field"><input id="email" name="email" type="email" required autocomplete="off" value="${email}" placeholder="name@${config.allowedDomain}"><button class="btn primary" type="submit">Add</button></div>
    <p class="muted">They’ll see every prototype that isn’t archived. Nobody gets an email, so send them the link yourself. To share one feature only, use Sharing on that feature.</p>
    ${problem && html`<p class="notice bad" role="alert">${problem}</p>`}
  </form>
</details></div>
<nav class="pills" aria-label="Show">${TABS.filter(([k]) => k === 'all' || counts[k]).map(([k, label]) => html`<a class="pill" href="${k === 'all' ? '/people' : `/people?show=${k}`}"${k === show ? html` aria-current="true"` : ''}>${label} <span>${counts[k] ?? 0}</span></a>`)}</nav>
${shown.length
    ? html`<ul class="plist">${shown.map((r) => html`<li class="prow">
  <span class="face" aria-hidden="true">${initials(r.name, r.email)}</span>
  <span class="pwho"><strong>${r.name || r.email}</strong>${r.name ? html`<small>${r.email}</small>` : ''}</span>
  <span class="pcol"><small>Can see</small><span class="${kindOf(r) === 'none' ? 'muted' : ''}">${canSeeWords(r)}</span></span>
  <span class="pcol"><small>Signed in</small>${r.last_sign_in_at ? when(r.last_sign_in_at, t) : html`<span class="muted">Not yet</span>`}</span>
  ${person.views && html`<span class="pcol wide"><small>Last viewed</small>${r.viewed_at ? html`<span class="clip">${r.viewed_title}</span> <span class="muted">· ${when(r.viewed_at, t)}</span>` : html`<span class="muted">Nothing yet</span>`}</span>`}
  <span class="pend">${menu(r)}</span>
</li>`)}</ul>`
    : html`<p class="empty">Nobody here.</p>`}
<p class="muted foot">Being an admin is a site setting, so it isn’t changed here.</p>`,
    }));
  }

  return [
    { method: 'GET', path: '/settings', auth: 'admin', run: (call) => settings(call) },
    {
      method: 'POST', path: '/settings/tokens', auth: 'admin',
      async run(call) {
        const { person, form } = call;
        const label = String(form?.get('label') ?? '').trim().slice(0, 80);
        if (!label) return settings(call, { problem: 'Give the token a name.' });
        const made = `ptp_${randomToken(32)}`;
        await db.query('INSERT INTO publish_tokens (person_id, token_hash, label, created_at) VALUES ($1, $2, $3, $4)', [person.id, sha256(made), label, iso(now())]);
        await settings(call, { made });
      },
    },
    {
      method: 'DELETE', path: /^\/settings\/tokens\/(\d{1,18})$/, auth: 'admin',
      async run({ res, person, m }) {
        await db.query('UPDATE publish_tokens SET revoked_at = $3 WHERE id = $1 AND person_id = $2 AND revoked_at IS NULL', [m[1], person.id, iso(now())]);
        redirect(res, '/settings');
      },
    },
    { method: 'GET', path: '/people', auth: 'admin', run: (call) => people(call) },
    {
      method: 'POST', path: '/people', auth: 'admin',
      async run(call) {
        const { res, person, form } = call;
        const email = String(form?.get('email') ?? '').trim().toLowerCase();
        const problem = emailProblem(email, config)
          ?? (config.adminEmails().has(email) ? `${email} is an admin, so they already see everything.` : null);
        if (problem) return people(call, { problem, email });
        const t = iso(now());
        await db.tx(async (q) => {
          await q.query('INSERT INTO viewers (email, added_by, added_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [email, person.id, t]);
          await q.query(
            `UPDATE access_requests SET resolved_at = $2, resolved_by = $3
              WHERE resolved_at IS NULL AND person_id IN (SELECT id FROM people WHERE email = $1)`,
            [email, t, person.id],
          );
        });
        redirect(res, '/people');
      },
    },
    {
      method: 'DELETE', path: '/people', auth: 'admin',
      async run({ res, person, form }) {
        const email = String(form?.get('email') ?? '').trim().toLowerCase();
        await db.query('UPDATE viewers SET removed_at = $2, removed_by = $3 WHERE email = $1 AND removed_at IS NULL', [email, iso(now()), person.id]);
        redirect(res, '/people');
      },
    },
    {
      method: 'POST', path: /^\/people\/(\d{1,18})\/revoke$/, auth: 'admin',
      async run({ res, m }) {
        const found = (await db.query('SELECT id FROM people WHERE id = $1', [m[1]])).rows[0];
        if (!found) throw new HttpError(404, 'There’s nobody with that id.');
        await ctx.sessions.revokeAll(found.id);
        redirect(res, '/people');
      },
    },
  ];
}
