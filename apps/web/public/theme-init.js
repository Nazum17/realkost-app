// Dipasang di <head> sebelum aplikasi dimuat agar tema tersimpan langsung dipakai (tanpa kedipan terang→gelap).
// Berkas terpisah karena CSP tidak mengizinkan skrip inline. Kunci harus sama dengan src/lib/theme.ts.
(function () {
  try {
    if (localStorage.getItem('realkost-theme') === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      var m = document.querySelector('meta[name="theme-color"]');
      if (m) m.setAttribute('content', '#0f1613');
    }
  } catch (e) {
    /* localStorage diblokir: tetap tema terang */
  }
})();
