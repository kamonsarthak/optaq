// Runs before first paint so a dark-mode page never flashes white.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let saved = null;
    try {
      saved = localStorage.getItem('optaq-theme');
    } catch {}
    document.documentElement.classList.toggle('dark', saved ? saved === 'dark' : dark.matches);
    window.dispatchEvent(new Event('optaq-theme'));
  };
  apply();
  dark.addEventListener('change', apply);
  window.optaqTheme = {
    toggle() {
      const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
      // Choosing what the system already uses means "follow the system" again.
      if ((next === 'dark') === dark.matches) localStorage.removeItem('optaq-theme');
      else localStorage.setItem('optaq-theme', next);
      apply();
    },
  };
})();
