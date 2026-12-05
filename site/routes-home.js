// The home page: your features (all of them, for an admin), and, for an admin, who has asked for
// access. And /healthz, which anyone may ask.

import { sendHtml, sendJson } from './http.js';
import { buttonForm, count, html, layout, when } from './render.js';

/**
 * Features with their numbers: the latest revision, notes, the last note, when this person last
 * opened it, and (for the view log) how many of the people who can see it have opened it.
 * $1 is the person's id, $2 the admins' emails.
 */
const LIST = `SELECT f.key, f.title, f.ticket_key, f.archived_at, f.updated_at,
    (SELECT max(r.n) FROM revisions r JOIN documents d ON d.id = r.document_id WHERE d.feature_id = f.id AND d.type = 'prototype') AS latest_revision,
    (SELECT count(*)::int FROM notes n WHERE n.feature_id = f.id AND n.deleted_at IS NULL) AS note_count,
    (SELECT count(*)::int FROM notes n WHERE n.feature_id = f.id AND n.deleted_at IS NULL AND n.kind = 'question') AS question_count,
    (SELECT max(n.created_at) FROM notes n WHERE n.feature_id = f.id AND n.deleted_at IS NULL) AS last_note_at,
    (SELECT max(v.started_at) FROM visits v WHERE v.feature_id = f.id AND v.person_id = $1) AS my_last_visit,
    (SELECT count(*)::int FROM (SELECT email FROM shares s WHERE s.feature_id = f.id AND s.removed_at IS NULL
        UNION SELECT email FROM viewers WHERE removed_at IS NULL) a WHERE NOT (a.email = ANY($2::text[]))) AS audience,
    (SELECT count(DISTINCT v.person_id)::int FROM visits v JOIN people p ON p.id = v.person_id
        WHERE v.feature_id = f.id AND NOT (p.email = ANY($2::text[]))) AS opened_by
  FROM features f`;

export async function listFeatures(db, person, admins = []) {
  const { rows } = person.admin
    ? await db.query(`${LIST} ORDER BY f.archived_at IS NOT NULL, f.updated_at DESC`, [person.id, admins])
    : await db.query(
      `${LIST} WHERE f.archived_at IS NULL
          AND (EXISTS (SELECT 1 FROM shares s WHERE s.feature_id = f.id AND s.email = $3 AND s.removed_at IS NULL)
               OR EXISTS (SELECT 1 FROM viewers v WHERE v.email = $3 AND v.removed_at IS NULL))
        ORDER BY f.updated_at DESC`,
      [person.id, admins, person.email],
    );
  return rows;
}

/** New for this person: never opened, or a newer revision since they last did. */
const isNew = (f) => !f.my_last_visit || new Date(f.updated_at) > new Date(f.my_last_visit);

const SORTS = [
  ['updated', 'Recently updated', (a, b) => new Date(b.updated_at) - new Date(a.updated_at)],
  ['notes', 'Latest notes', (a, b) => new Date(b.last_note_at ?? 0) - new Date(a.last_note_at ?? 0)],
  ['most', 'Most notes', (a, b) => b.note_count - a.note_count],
  ['name', 'Name, A to Z', (a, b) => a.title.localeCompare(b.title)],
];

function row(f, { t, views, admin }) {
  const fresh = !admin && isNew(f);
  return html`<li data-find="${`${f.title} ${f.ticket_key ?? ''}`.toLowerCase()}"><a class="row frow" href="/f/${f.key}">
  <span class="grow"><strong>${f.title}</strong>${fresh && !f.archived_at && html` <span class="tag new">${f.my_last_visit ? 'Updated for you' : 'New for you'}</span>`}${f.archived_at && html` <span class="tag quiet">Archived</span>`}
    <small>${f.ticket_key && `${f.ticket_key} · `}Revision ${f.latest_revision ?? 0} · Updated ${when(f.updated_at, t)}</small></span>
  ${views && html`<span class="meta"><span class="${f.audience && f.opened_by < f.audience ? 'warn-text' : ''}">${f.audience ? `Opened by ${f.opened_by} of ${f.audience}` : 'Not shared'}</span><small>People who can see it</small></span>`}
  <span class="meta">${count(f.note_count, 'note')}${f.question_count > 0 && html`<span class="q"> · ${count(f.question_count, 'question')}</span>`}<small>${f.last_note_at ? html`Last ${when(f.last_note_at, t)}` : 'None yet'}</small></span>
</a></li>`;
}

function requests(items, token) {
  if (!items.length) return null;
  return html`<section class="block"><h2>Access requests</h2>
<ul class="list">${items.map((r) => html`<li class="row">
  <span class="grow"><strong>${r.name || r.email}</strong><small>${r.email} asked for <a href="/f/${r.key}">${r.title}</a> · ${when(r.created_at)}</small></span>
  ${buttonForm({ action: `/f/${r.key}/shares`, token, label: 'Add them', cls: 'btn primary', fields: { email: r.email } })}
  ${buttonForm({ action: `/f/${r.key}/requests/${r.id}`, token, label: 'Dismiss', method: 'DELETE', cls: 'btn quiet' })}
</li>`)}</ul></section>`;
}

export default function homeRoutes(ctx) {
  const { db, config, now } = ctx;
  return [
    {
      method: 'GET', path: '/', auth: 'session',
      async run({ res, person, token, url }) {
        const t = now();
        const all = await listFeatures(db, person, [...config.adminEmails()]);
        const asked = person.admin ? (await db.query(
          `SELECT a.id, a.created_at, f.key, f.title, p.name, p.email
             FROM access_requests a JOIN features f ON f.id = a.feature_id JOIN people p ON p.id = a.person_id
            WHERE a.resolved_at IS NULL ORDER BY a.created_at`,
        )).rows : [];
        const q = String(url.searchParams.get('q') ?? '').trim().slice(0, 100);
        const sortKey = SORTS.some(([k]) => k === url.searchParams.get('sort')) ? url.searchParams.get('sort') : 'updated';
        const FILTERS = [
          ['all', 'All', (f) => !f.archived_at],
          ['new', person.admin ? 'New to me' : 'New for you', (f) => !f.archived_at && isNew(f)],
          ['notes', 'With notes', (f) => !f.archived_at && f.note_count > 0],
          ...(person.views ? [['unopened', 'Not opened by everyone', (f) => !f.archived_at && f.audience > f.opened_by]] : []),
          ...(person.admin ? [['archived', 'Archived', (f) => Boolean(f.archived_at)]] : []),
        ];
        const show = FILTERS.find(([k]) => k === url.searchParams.get('show')) ?? FILTERS[0];
        const needle = q.toLowerCase();
        const features = all.filter(show[2])
          .filter((f) => !needle || `${f.title} ${f.ticket_key ?? ''}`.toLowerCase().includes(needle))
          .sort(SORTS.find(([k]) => k === sortKey)[2]);
        const link = (over) => {
          const p = new URLSearchParams({ ...(q ? { q } : {}), ...(sortKey !== 'updated' ? { sort: sortKey } : {}), ...(show[0] !== 'all' ? { show: show[0] } : {}), ...over });
          for (const [k, v] of [...p]) if (!v || (k === 'show' && v === 'all')) p.delete(k);
          const text = p.toString();
          return text ? `/?${text}` : '/';
        };
        const empty = !all.length
          ? (person.admin ? 'Nothing is published yet. Publish a prototype from your laptop and it shows up here.' : 'Nothing is shared with you yet. When someone shares a feature, it shows up here.')
          : 'Nothing matches. Try another filter or search.';
        sendHtml(res, 200, layout({
          title: 'Features', person, token, section: 'home',
          body: html`<h1>${person.admin ? 'All features' : 'Shared with you'}</h1>
${requests(asked, token)}
${all.length > 0 && html`<form class="tools" method="get" action="/" role="search">
  <input type="search" name="q" value="${q}" placeholder="Search by name or ticket" aria-label="Search features" data-find-input autocomplete="off">
  ${show[0] !== 'all' && html`<input type="hidden" name="show" value="${show[0]}">`}
  <label class="sort">Sort <select name="sort" data-autosubmit>${SORTS.map(([k, label]) => html`<option value="${k}"${k === sortKey ? html` selected` : ''}>${label}</option>`)}</select></label>
  <noscript><button class="btn" type="submit">Go</button></noscript>
</form>
<nav class="pills" aria-label="Show">${FILTERS.map(([k, label, test]) => html`<a class="pill" href="${link({ show: k })}"${k === show[0] ? html` aria-current="true"` : ''}>${label} <span>${all.filter(test).length}</span></a>`)}</nav>`}
${features.length ? html`<ul class="list" data-find-list>${features.map((f) => row(f, { t, views: person.views, admin: person.admin }))}</ul><p class="empty" data-find-empty hidden>Nothing matches that search.</p>` : html`<p class="empty">${empty}</p>`}`,
        }));
      },
    },
    {
      method: 'GET', path: '/healthz', auth: 'public', ready: false,
      async run({ res }) {
        try {
          const last = (await db.query('SELECT max(name) AS name FROM schema_migrations')).rows[0]?.name ?? '';
          sendJson(res, 200, { ok: true, migration: last.replace(/\.sql$/, '') });
        } catch {
          sendJson(res, 503, { ok: false, error: 'The database can’t be reached.' });
        }
      },
    },
  ];
}
