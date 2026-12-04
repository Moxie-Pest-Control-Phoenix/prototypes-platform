// The site's one script, under the strict policy. The pages all work without it: it only adds the
// Copy buttons, which stay hidden if it doesn't run. The site itself is always light: Dark is a
// setting of the screens inside a prototype, not of the site around them.

(function () {
  document.addEventListener('DOMContentLoaded', () => {
    for (const b of document.querySelectorAll('[data-copy]')) {
      if (!navigator.clipboard) continue;
      b.hidden = false;
      const word = b.textContent;
      b.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(b.dataset.copy); b.textContent = 'Copied'; } catch { b.textContent = 'Couldn’t copy'; }
        setTimeout(() => { b.textContent = word; }, 1500);
      });
    }
  });
})();
