/**
 * Dynamic Island Apple Fluid Interaction
 * Memberikan animasi pegas saat scroll, interaksi haptik, & transisi pembuka aplikasi iPhone
 */
(function() {
  function initDynamicIsland() {
    const appHeader = document.querySelector('header.app-header');
    if (!appHeader) return;

    // 1. Efek scroll adaptif: Dynamic Island sedikit memadat dengan glow kaca lebih pekat saat halaman digulir
    let scrollTicking = false;
    function updateScrollState() {
      if (window.scrollY > 24) {
        appHeader.classList.add('island-scrolled');
      } else {
        appHeader.classList.remove('island-scrolled');
      }
      scrollTicking = false;
    }

    window.addEventListener('scroll', function() {
      if (!scrollTicking) {
        window.requestAnimationFrame(updateScrollState);
        scrollTicking = true;
      }
    }, { passive: true });
    updateScrollState();

    // 2. Efek buka aplikasi iPhone saat mengeklik tautan di dalam Dynamic Island (Brand atau tombol Beranda)
    const navTriggers = appHeader.querySelectorAll('a.brand-title, .header-meta a.btn');
    navTriggers.forEach(function(linkEl) {
      linkEl.addEventListener('click', function(e) {
        const targetUrl = linkEl.getAttribute('href');
        const currentPath = window.location.pathname;
        const isCurrentPage = (!targetUrl || targetUrl === currentPath || (targetUrl === '/' && (currentPath === '/' || currentPath === '/index.html')));

        appHeader.classList.remove('island-launching');
        void appHeader.offsetWidth; // trigger reflow
        appHeader.classList.add('island-launching');

        if (!isCurrentPage && targetUrl) {
          e.preventDefault();
          setTimeout(function() {
            window.location.href = targetUrl;
          }, 190);
        } else {
          setTimeout(function() {
            appHeader.classList.remove('island-launching');
          }, 420);
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDynamicIsland);
  } else {
    initDynamicIsland();
  }
})();
