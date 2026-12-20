(() => {
  const THEME_KEY = "rnp-theme";

  const readMode = () => {
    try {
      const query = new URLSearchParams(location.search).get("theme");
      if (query === "light" || query === "dark") {
        localStorage.setItem(THEME_KEY, query);
        return query;
      }
      const stored = localStorage.getItem(THEME_KEY);
      if (stored === "light" || stored === "dark") return stored;
    } catch {
      // Storage can be unavailable in privacy modes; fall back to system.
    }
    return "system";
  };

  const mode = readMode();
  const dark =
    mode === "dark" ||
    (mode === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.dataset.themeMode = mode;
})();
