// The site's one script, under the strict policy. The pages all work without it: it only adds the
// Copy buttons, which stay hidden if it doesn't run. The site itself is always light: Dark is a
// setting of the screens inside a prototype, not of the site around them.

(function () {
  document.addEventListener('DOMContentLoaded', () => {
    // Sort: choosing one applies it, with no Go button.
    for (const sel of document.querySelectorAll('[data-autosubmit]')) sel.addEventListener('change', () => sel.form.submit());
    // Search filters the list as you type; Enter still asks the site, so a link keeps the search.
    const input = document.querySelector('[data-find-input]');
    const list = document.querySelector('[data-find-list]');
    if (input && list) {
      const none = document.querySelector('[data-find-empty]');
      const filter = () => {
        const words = input.value.trim().toLowerCase();
        let shown = 0;
        for (const li of list.children) { const hit = !words || li.dataset.find.includes(words); li.hidden = !hit; if (hit) shown++; }
        list.hidden = shown === 0;
        if (none) none.hidden = shown !== 0;
      };
      input.addEventListener('input', filter);
      document.addEventListener('keydown', (e) => {
        if (e.key === '/' && document.activeElement === document.body) { e.preventDefault(); input.focus(); }
      });
    }
    // One ⋯ menu open at a time, and a click elsewhere closes it.
    document.addEventListener('click', (e) => {
      for (const d of document.querySelectorAll('details.dots[open], details.add-person[open]')) if (!d.contains(e.target)) d.open = false;
    });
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
