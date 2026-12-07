// Script della pagina index.html (spostato fuori dall'HTML per la Content-Security-Policy)
// Statistiche con animazione scramble all'entrata in viewport
(async () => {
const statsEl = document.getElementById('stats-strip');
if (statsEl && CONFIG.stats) {
  // "Membri" riflette il numero di Discepoli censiti (stessa fonte
  // della pagina Discepoli), non un valore statico da config.js.
  let membri = CONFIG.stats.members;
  if (SemmenAuth.configured) {
    const { count, error } = await SemmenAuth.db()
      .from('discepoli')
      .select('*', { count: 'exact', head: true });
    if (!error && count) membri = String(count);
  }

  const statData = [
    { label: 'Membri',          value: membri },
    { label: 'Meme Catalogati', value: CONFIG.stats.memes    },
    { label: 'Eresie Soppresse',value: CONFIG.stats.heresies },
    { label: 'Anni di Attività',value: CONFIG.stats.years    },
  ];

  statsEl.innerHTML = statData.map(s => `
    <div class="stat-item">
      <span class="stat-item__value" data-final="${s.value}">·</span>
      <span class="stat-item__label">${s.label}</span>
    </div>
  `).join('');

  function scrambleStat(el, finalValue, delay) {
    const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789✦∞ⅠⅡⅢⅣ◯';
    const DURATION = 1100;
    setTimeout(() => {
      const startTime = Date.now();
      function step() {
        const elapsed  = Date.now() - startTime;
        const progress = Math.min(elapsed / DURATION, 1);
        const revealed = Math.floor(progress * finalValue.length);
        let display = '';
        for (let j = 0; j < finalValue.length; j++) {
          if (j < revealed) display += finalValue[j];
          else display += CHARS[Math.floor(Math.random() * CHARS.length)];
        }
        el.textContent = display;
        if (progress < 1) requestAnimationFrame(step);
        else el.textContent = finalValue;
      }
      requestAnimationFrame(step);
    }, delay);
  }

  const obs = new IntersectionObserver(entries => {
    if (!entries[0].isIntersecting) return;
    obs.disconnect();
    statsEl.querySelectorAll('.stat-item__value').forEach((el, i) => {
      scrambleStat(el, el.dataset.final, i * 180);
    });
  }, { threshold: 0.4 });

  obs.observe(statsEl);
}
})();
