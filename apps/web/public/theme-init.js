// Applies the saved theme and the organization's accent color before first paint (no flash). Kept as an external
// file because the Content-Security-Policy forbids inline scripts.
(function () {
  try {
    var m = localStorage.getItem('geohub_theme') || 'system';
    var dark = m === 'dark' || (m === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  } catch (e) {
    document.documentElement.dataset.theme = 'light';
  }
  try {
    var b = JSON.parse(localStorage.getItem('geohub.branding') || '{}');
    document.documentElement.dataset.accent = b.accent || 'emerald';
  } catch (e) {}
})();
