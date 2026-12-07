// Script della pagina candidatura.html (spostato fuori dall'HTML per la Content-Security-Policy)
(function() {
  const audio  = document.getElementById('ambient-audio');
  const btn    = document.getElementById('audio-toggle');
  const iconPlay  = document.getElementById('audio-icon-play');
  const iconPause = document.getElementById('audio-icon-pause');
  const label  = document.getElementById('audio-label');

  audio.volume = 0.35;

  // Autoplay se arrivato dalla navbar
  if (sessionStorage.getItem('semmen_audio_autoplay') === '1') {
    sessionStorage.removeItem('semmen_audio_autoplay');
    audio.play().then(() => {
      iconPlay.style.display  = 'none';
      iconPause.style.display = '';
      label.textContent = 'In ascolto...';
      btn.classList.add('is-playing');
    }).catch(() => {});
  }

  btn.addEventListener('click', () => {
    if (audio.paused) {
      audio.play().then(() => {
        iconPlay.style.display  = 'none';
        iconPause.style.display = '';
        label.textContent = 'In ascolto...';
        btn.classList.add('is-playing');
      }).catch(() => {});
    } else {
      audio.pause();
      iconPlay.style.display  = '';
      iconPause.style.display = 'none';
      label.textContent = 'Canti Gregoriani';
      btn.classList.remove('is-playing');
    }
  });
})();
