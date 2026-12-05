// Tiny HTML templating. html`…` escapes every value unless it came from html`…` or raw(), so a
// title, a name or a note can't become markup. layout() is the page around every screen.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

class Safe {
  constructor(text) { this.text = text; }
  toString() { return this.text; }
}

/** Text that is already safe HTML (the markdown helper's output, say). */
export const raw = (text) => new Safe(String(text));

const piece = (v) => {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (Array.isArray(v)) return v.map(piece).join('');
  return v instanceof Safe ? v.text : escapeHtml(v);
};

export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, i) => { out += piece(v) + strings[i + 1]; });
  return new Safe(out);
}

const WHEN = { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' };

/** When something happened, as people read it, in Phoenix: "Dec 4, 2026, 3:05 PM". */
export const dateLabel = (t) => (t ? new Date(t).toLocaleString('en-US', WHEN) : '');

const DAY_KEY = { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' };
const TIME = { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit' };
const dayKey = (ms) => new Date(ms).toLocaleDateString('en-CA', DAY_KEY);

/**
 * When something happened, short, for lists: "Today, 3:05 PM", "Yesterday, 9:10 AM", "Dec 2, 3:05 PM",
 * and the year only when it isn't this one. Always in Phoenix. now: the site's clock.
 */
export function whenShort(t, now = Date.now()) {
  if (!t) return '';
  const ms = new Date(t).getTime();
  const time = new Date(ms).toLocaleTimeString('en-US', TIME);
  if (dayKey(ms) === dayKey(now)) return `Today, ${time}`;
  if (dayKey(ms) === dayKey(now - 864e5)) return `Yesterday, ${time}`;
  const sameYear = dayKey(ms).slice(0, 4) === dayKey(now).slice(0, 4);
  const day = new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Phoenix', month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  return sameYear ? `${day}, ${time}` : day;
}

/** A time to show in a list: short, with the full date and time on hover. */
export const when = (t, now) => (t ? html`<time datetime="${new Date(t).toISOString()}" title="${dateLabel(t)}">${whenShort(t, now)}</time>` : '');

/** Up to two initials for a person's round badge. */
export function initials(name, email) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (words.length) return (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : '')).toUpperCase();
  return String(email || '?')[0].toUpperCase();
}

/** How long, in words: "under a minute", "1 min", "1 hr 5 min". */
export function duration(seconds) {
  const m = Math.floor(Number(seconds) / 60);
  if (!(m >= 1)) return 'under a minute';
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** "1 note", "2 notes". */
export const count = (n, word) => `${n} ${word}${Number(n) === 1 ? '' : 's'}`;

/** "1 person", "3 people". */
export const peopleCount = (n) => `${n} ${Number(n) === 1 ? 'person' : 'people'}`;

/** The hidden field every form carries. */
export const formField = (token) => html`<input type="hidden" name="_token" value="${token}">`;

/** A form with one button: the page's way to send a change. method DELETE goes as a field. */
export function buttonForm({ action, token, label, method = 'POST', cls = 'btn', fields = {} }) {
  return html`<form class="inline" method="post" action="${action}">${formField(token)}${method === 'POST' ? '' : html`<input type="hidden" name="_method" value="${method}">`}${Object.entries(fields).map(([k, v]) => html`<input type="hidden" name="${k}" value="${v}">`)}<button class="${cls}" type="submit">${label}</button></form>`;
}

function header({ person, token, section }) {
  const link = (href, label, key) => html`<a href="${href}"${section === key ? raw(' aria-current="page"') : ''}>${label}</a>`;
  return html`<header class="bar">
  <a class="brand" href="/"><img class="mark" src="/logo.svg" alt="" width="24" height="24">Orbit Prototypes</a>
  ${person && html`<nav class="nav" aria-label="Main">${link('/', 'Features', 'home')}${person.admin && link('/people', 'People', 'people')}${person.views && link('/views', 'Views', 'views')}${person.admin && link('/settings', 'Settings', 'settings')}</nav>`}
  <div class="who">
    ${person && html`<span class="name">${person.name || person.email}</span>${buttonForm({ action: '/auth/sign-out', token, label: 'Sign out', cls: 'btn quiet' })}`}
  </div>
</header>`;
}

/** A whole page. person and token are empty on the sign-in page. stage: the whole window is body's, with no site header. */
export function layout({ title, person = null, token = '', section = '', body, plain = false, stage = false }) {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Orbit Prototypes</title>
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/icon.png" type="image/png" sizes="256x256">
<link rel="stylesheet" href="/site.css">
<script src="/site.js"></script>
</head>
<body>
${!plain && !stage && header({ person, token, section })}
<main class="${stage ? 'stage' : plain ? 'center' : 'page'}">${body}</main>
</body>
</html>
`;
}
