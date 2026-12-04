// Fixes the site adds to prototype pages published before the page template had them. Each
// revision's page is a file of its own, made once, so a fix to the template (the wireframe skill's
// prototype.html) only reaches revisions published after it. This brings the older ones along when
// they're served. A page made from the fixed template carries FIXED_MARK and is sent as it is.
//
//   1. Decisions and Notes scroll inside their panel; the prototype beside them stays put.
//   2. Dark is for the screens inside the device only: the page around them stays light.

export const FIXED_MARK = 'pt-fixes-2026-12';

const LIGHT = `--pt-bg: oklch(0.968 0.007 249); --pt-soft: #f5f9fc; --pt-surface: #fff; --pt-fg: oklch(0.290 0.008 250); --pt-muted: oklch(0.47 0.030 249); --pt-line: oklch(0.929 0.013 249);
  --pt-accent: #0c77d8; --pt-accent-soft: #edf6fc; --pt-primary: oklch(0.565 0.195 249); --pt-on-primary: #fff;
  --pt-good: #008d1a; --pt-good-soft: #e6f4e8; --pt-warn: #9a6207; --pt-warn-soft: #fff2de; --pt-fix: #d32f2f;
  --pt-pin-change: #0c77d8; --pt-pin-change-fg: #fff; --pt-pin-question: #ffbd59; --pt-pin-question-fg: #123250; --pt-pin-idea: #008d1a; --pt-pin-idea-fg: #fff;
  --pt-lift: 0 1px 3px rgb(18 50 80 / .08); color-scheme: light;`;

export const PAGE_FIX = `
<style data-site-fix="${FIXED_MARK}">
@media (min-width: 1001px) {
  .pt-app:has(> #pt-proto:not([hidden])) { height: 100vh; min-height: 0; overflow: hidden; }
  .pt-app:has(> #pt-proto:not([hidden])) > #pt-proto, .pt-work, .pt-side { overflow: hidden; }
}
html:root[data-theme], html:root:not([data-theme="light"]) { ${LIGHT} }
html body { background: var(--pt-soft); color: var(--pt-fg); }
</style>
`;

/** The page as it should be sent: unchanged when it already has the fixes. */
export function withFixes(bytes) {
  const text = Buffer.from(bytes).toString('utf8');
  if (text.includes(FIXED_MARK)) return bytes;
  return Buffer.from(text + PAGE_FIX, 'utf8');
}
