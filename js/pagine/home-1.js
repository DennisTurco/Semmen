// Script della pagina index.html (spostato fuori dall'HTML per la Content-Security-Policy)
/* ── Nascondi "Candidati" a chi è già membro ──────────────── */
(async function hideCandidatiSeGiaMembro() {
  if (!SemmenAuth.configured) return;
  const profile = await SemmenAuth.getProfile();
  if (profile && profile.role !== 'utente') {
    const btn  = document.getElementById('hero-candidati-btn');
    const card = document.getElementById('feature-candidati-card');
    if (btn)  btn.remove();
    if (card) card.remove();
  }
})();

/* ── Splash screen ──────────────────────────────────────── */
(function initSplash() {
  if (sessionStorage.getItem('semmen_splash_shown')) {
    document.getElementById('splash').remove();
    return;
  }
  sessionStorage.setItem('semmen_splash_shown', '1');

  const splash  = document.getElementById('splash');
  const textEl  = document.getElementById('splash-text');
  const PHRASE  = 'ORDO ARCANUS MEMORUM';
  let i = 0;

  // Typewriter dopo la rotazione del sigillo
  setTimeout(() => {
    const timer = setInterval(() => {
      textEl.textContent = PHRASE.slice(0, ++i);
      if (i >= PHRASE.length) {
        clearInterval(timer);
        setTimeout(() => {
          splash.classList.add('fade-out');
          setTimeout(() => splash.remove(), 950);
        }, 900);
      }
    }, 75);
  }, 1100);
})();

/* ── Particelle fluttuanti ──────────────────────────────── */
(function initParticles() {
  const canvas = document.getElementById('particles-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const CHAR  = '✦';
  const COUNT = 38;
  let particles = [];

  function resize() {
    const hero = canvas.parentElement;
    canvas.width  = hero.offsetWidth;
    canvas.height = hero.offsetHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  for (let i = 0; i < COUNT; i++) {
    particles.push({
      x:       Math.random() * canvas.width,
      y:       Math.random() * canvas.height,
      size:    Math.random() * 9 + 5,
      speed:   Math.random() * 0.28 + 0.08,
      opacity: Math.random() * 0.35 + 0.05,
      drift:   (Math.random() - 0.5) * 0.18,
      phase:   Math.random() * Math.PI * 2,
    });
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const t = Date.now() * 0.0008;
    particles.forEach(p => {
      const alpha = p.opacity + Math.sin(t + p.phase) * 0.08;
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.font = `${p.size}px serif`;
      ctx.fillStyle = '#c9a84c';
      ctx.fillText(CHAR, p.x, p.y);
      p.y -= p.speed;
      p.x += p.drift;
      if (p.y < -16) { p.y = canvas.height + 16; p.x = Math.random() * canvas.width; }
      if (p.x < -16) p.x = canvas.width + 16;
      if (p.x > canvas.width + 16) p.x = -16;
    });
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  }
  draw();
})();
