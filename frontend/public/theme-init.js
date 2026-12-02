// Applies the saved theme before first paint so dark-mode users never see a
// white flash. External (not inline) because the CSP has script-src 'self'.
// Mirrors src/lib/theme/theme.ts.
(function () {
  var preference = null;
  try {
    preference = window.localStorage.getItem("mltrail-theme");
  } catch {
    // Storage unavailable: follow the system.
  }
  var dark =
    preference === "dark" ||
    (preference !== "light" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  var root = document.documentElement;
  if (dark) root.classList.add("dark");
  root.style.colorScheme = dark ? "dark" : "light";
})();
