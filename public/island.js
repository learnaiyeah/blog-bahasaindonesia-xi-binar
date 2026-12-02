/**
 * Dynamic Island Apple Fluid Interaction & Page Choreography
 * Memberikan animasi pegas saat scroll, transisi keluar/masuk halaman, & dukungan bfcache
 */
(function() {
  function resetTransitionState() {
    document.body.classList.remove('page-exiting');
    const appHeader = document.querySelector('header.app-header');
    if (appHeader) {
      appHeader.classList.remove('island-launching');
    }
  }

  window.navigateWithAppleTransition = function(targetUrl) {
    if (!targetUrl) return;
    const appHeader = document.querySelector('header.app-header');
    if (appHeader) {
      appHeader.classList.remove('island-launching');
      void appHeader.offsetWidth;
      appHeader.classList.add('island-launching');
    }
    document.body.classList.add('page-exiting');
    setTimeout(function() {
      window.location.href = targetUrl;
    }, 190);
  };

  function initDynamicIsland() {
    resetTransitionState();
    const appHeader = document.querySelector('header.app-header');

    // 1. Efek scroll adaptif pada Dynamic Island
    if (appHeader) {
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
    }

    // 2. Koreografi transisi keluar untuk tautan navigasi menu & halaman
    const navLinks = document.querySelectorAll(
      'header.app-header a.brand-title, header.app-header .header-meta a.btn, a.role-card, a.btn-outline, a#switch-role-link'
    );
    navLinks.forEach(function(linkEl) {
      linkEl.addEventListener('click', function(e) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || linkEl.target === '_blank') {
          return;
        }
        const targetUrl = linkEl.getAttribute('href');
        if (!targetUrl || targetUrl.startsWith('#') || targetUrl.startsWith('javascript:')) {
          return;
        }

        const currentPath = window.location.pathname;
        const isCurrentPage = (targetUrl === currentPath || (targetUrl === '/' && (currentPath === '/' || currentPath === '/index.html')));

        if (isCurrentPage) {
          if (appHeader) {
            appHeader.classList.remove('island-launching');
            void appHeader.offsetWidth;
            appHeader.classList.add('island-launching');
            setTimeout(function() {
              appHeader.classList.remove('island-launching');
            }, 400);
          }
          return;
        }

        e.preventDefault();
        window.navigateWithAppleTransition(targetUrl);
      });
    });
  }

  window.addEventListener('pageshow', function(e) {
    if (e.persisted) {
      resetTransitionState();
    }
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initDynamicIsland);
  } else {
    initDynamicIsland();
  }
})();
