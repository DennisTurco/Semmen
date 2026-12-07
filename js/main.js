/**
 * main.js — utilities condivise tra tutte le pagine
 */

/* ── Hamburger menu ─────────────────────────────────────────── */
(function initBurger() {
  const burger = document.getElementById('navbar-burger');
  const menu   = document.getElementById('navbar-menu');
  if (!burger || !menu) return;

  burger.addEventListener('click', () => {
    const open = menu.classList.toggle('is-open');
    burger.classList.toggle('is-open', open);
    burger.setAttribute('aria-expanded', open);
  });

  function chiudi() {
    menu.classList.remove('is-open');
    burger.classList.remove('is-open');
    burger.setAttribute('aria-expanded', 'false');
  }

  // Chiudi cliccando fuori, scegliendo una voce o con Esc
  document.addEventListener('click', e => {
    if (!burger.contains(e.target) && !menu.contains(e.target)) chiudi();
  });
  menu.addEventListener('click', e => { if (e.target.closest('.navbar__nav a')) chiudi(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.classList.contains('is-open')) { chiudi(); burger.focus(); }
  });
})();

/* ── Pulsante "torna su" nelle pagine lunghe ────────────────── */
(function initTornaSu() {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'torna-su';
  btn.setAttribute('aria-label', 'Torna in cima alla pagina');
  btn.textContent = '↑';
  btn.addEventListener('click', () => window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(btn));
  window.addEventListener('scroll', () => {
    btn.classList.toggle('is-visible', window.scrollY > window.innerHeight * 1.5);
  }, { passive: true });
})();

/* ── Navigazione attiva ─────────────────────────────────────── */
(function markActiveNav() {
  const links = document.querySelectorAll('.navbar__nav a');
  // Le sottopagine accendono la voce della sezione a cui appartengono
  const SEZIONE = {
    'dnd-scheda.html': 'dnd.html',
    'dettaglio-evento.html': 'eventi.html',
  };
  const file  = location.pathname.split('/').pop() || 'index.html';
  const path  = SEZIONE[file] || file;
  links.forEach(a => {
    const href = a.getAttribute('href').split('/').pop();
    if (href === path) {
      a.classList.add('active');
      if (href === file) a.setAttribute('aria-current', 'page');
    }
    // Segna flag audio quando si clicca "Candidati"
    if (href === 'candidatura.html') {
      a.addEventListener('click', () => {
        sessionStorage.setItem('semmen_audio_autoplay', '1');
      });
    }
  });
})();

/* ── Inline SVG del sigillo ─────────────────────────────────── */
const SEAL_SVG = `<svg class="seal" viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" aria-label="Sigillo del Semmen">
  <defs>
    <path id="outerRing" d="M100,100 m-82,0 a82,82 0 1,1 164,0 a82,82 0 1,1 -164,0"/>
    <path id="innerRing" d="M100,100 m-66,0 a66,66 0 1,1 132,0 a66,66 0 1,1 -132,0"/>
  </defs>

  <!-- Cerchi decorativi -->
  <circle cx="100" cy="100" r="95" fill="none" stroke="currentColor" stroke-width="1.5" opacity="0.5"/>
  <circle cx="100" cy="100" r="88" fill="none" stroke="currentColor" stroke-width="0.5" opacity="0.3"/>
  <circle cx="100" cy="100" r="70" fill="none" stroke="currentColor" stroke-width="1" opacity="0.4"/>
  <circle cx="100" cy="100" r="63" fill="none" stroke="currentColor" stroke-width="0.5" opacity="0.2"/>

  <!-- Puntini decorativi sul cerchio esterno -->
  <g opacity="0.4">
    ${Array.from({length: 24}, (_, i) => {
      const angle = (i * 15) * Math.PI / 180;
      const x = 100 + 91.5 * Math.cos(angle);
      const y = 100 + 91.5 * Math.sin(angle);
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${i % 3 === 0 ? 1.8 : 1}" fill="currentColor"/>`;
    }).join('')}
  </g>

  <!-- Testo circolare -->
  <text font-family="'IM Fell English', Georgia, serif" font-size="9.5" fill="currentColor" letter-spacing="3.2" opacity="0.8">
    <textPath href="#outerRing" startOffset="3%">· LA SETTA DEL SEMMEN · EST. MMXXV ·</textPath>
  </text>

  <!-- Stella centrale -->
  <image href="img/star.png" x="37" y="37" width="126" height="126"/>
</svg>`;

/* Inietta il sigillo in tutti gli elementi .seal-container */
document.querySelectorAll('.seal-container').forEach(el => {
  el.innerHTML = SEAL_SVG;
  const svg = el.querySelector('svg');
  if (svg) svg.style.color = 'var(--gold)';
});

/* ── Stato automatico eventi ────────────────────────────────── */
// "Imminente" entro 7 giorni dalla data, "Passato" se già trascorsa,
// altrimenti "In programma". Usata da eventi.js e pannello.js così lo
// stato non richiede mai un aggiornamento manuale.
const SOGLIA_IMMINENTE_GIORNI = 7;

function calcolaStatoEvento(dataStr, dataFineStr) {
  if (!dataStr) return 'In programma';
  const oggi = new Date();
  oggi.setHours(0, 0, 0, 0);
  const data = dataLocale(dataStr);
  if (!data) return 'In programma';
  const fine = dataLocale(dataFineStr) || data;

  if (fine < oggi) return 'Passato';
  // Evento di più giorni già iniziato: è in corso, quindi "Imminente"
  const diffGiorni = Math.round((data - oggi) / 86400000);
  if (diffGiorni <= SOGLIA_IMMINENTE_GIORNI) return 'Imminente';
  return 'In programma';
}

// "2026-03-12" → Date a mezzanotte locale (new Date(iso) userebbe UTC)
function dataLocale(iso) {
  if (!iso) return null;
  const [y, m, g] = String(iso).slice(0, 10).split('-').map(Number);
  const d = new Date(y, m - 1, g);
  return isNaN(d) ? null : d;
}

// Numero di giorni dell'evento (estremi inclusi), null se manca la fine
function giorniEvento(ev) {
  const inizio = dataLocale(ev.data);
  const fine = dataLocale(ev.dataFine);
  if (!inizio || !fine || fine < inizio) return null;
  return Math.round((fine - inizio) / 86400000) + 1;
}

// "21:00:00" (colonna time) → "21:00"
function hhmm(ora) {
  return ora ? String(ora).slice(0, 5) : null;
}

// Inizio e fine come Date con orario, solo se l'evento ha un'ora di
// inizio. Senza ora di fine dura 1 ora; se la fine cade prima
// dell'inizio (es. 22:00 → 02:00 nello stesso giorno) finisce il
// giorno dopo.
function intervalloOrario(ev) {
  const giorno = dataLocale(ev.data);
  const oraInizio = hhmm(ev.oraInizio);
  if (!giorno || !oraInizio) return null;
  const conOra = (d, ora) => {
    const [h, m] = ora.split(':').map(Number);
    const r = new Date(d); r.setHours(h, m, 0, 0); return r;
  };
  const inizio = conOra(giorno, oraInizio);
  let fine;
  if (hhmm(ev.oraFine)) {
    fine = conOra(dataLocale(ev.dataFine) || giorno, hhmm(ev.oraFine));
    if (fine <= inizio) fine.setDate(fine.getDate() + 1);
  } else {
    fine = new Date(inizio.getTime() + 3600000);
  }
  return { inizio, fine };
}

// Testo della durata mostrato nelle card: dall'intervallo se c'è,
// altrimenti il vecchio testo libero
function durataEvento(ev) {
  const orario = intervalloOrario(ev);
  if (orario && hhmm(ev.oraFine)) {
    const minuti = Math.round((orario.fine - orario.inizio) / 60000);
    if (minuti < 24 * 60) {
      const h = Math.floor(minuti / 60), m = minuti % 60;
      return [h ? `${h} ${h === 1 ? 'ora' : 'ore'}` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
    }
  }
  const giorni = giorniEvento(ev);
  if (giorni === null) return ev.durata || null;
  return giorni === 1 ? 'In giornata' : `${giorni} giorni`;
}

// Data mostrata: testo libero se impostato, altrimenti "dal … al …"
function dataEventoTesto(ev) {
  if (ev.dataTesto) return ev.dataTesto;
  if (!ev.data) return 'Data da definire';
  const oraInizio = hhmm(ev.oraInizio), oraFine = hhmm(ev.oraFine);
  const giorni = giorniEvento(ev);

  if (!giorni || giorni === 1) {
    // "12 marzo 2026, 21:00 → 23:30" oppure "12 marzo 2026, ore 21:00"
    const orario = oraInizio ? (oraFine ? `, ${oraInizio} → ${oraFine}` : `, ore ${oraInizio}`) : '';
    return formatDataLunga(ev.data) + orario;
  }

  // Più giorni con orari: "12 marzo 2026, 18:00 → 15 marzo 2026, 12:00"
  if (oraInizio) {
    return `${formatDataLunga(ev.data)}, ${oraInizio} → ${formatDataLunga(ev.dataFine)}${oraFine ? `, ${oraFine}` : ''}`;
  }

  const a = dataLocale(ev.data), b = dataLocale(ev.dataFine);
  const mese = d => d.toLocaleDateString('it-IT', { month: 'long' });
  // "12 → 15 marzo 2026", "28 febbraio → 3 marzo 2026", altrimenti per esteso
  if (a.getFullYear() !== b.getFullYear()) return `${formatDataLunga(ev.data)} → ${formatDataLunga(ev.dataFine)}`;
  const da = a.getMonth() === b.getMonth() ? `${a.getDate()}` : `${a.getDate()} ${mese(a)}`;
  return `${da} → ${formatDataLunga(ev.dataFine)}`;
}

function formatDataLunga(iso) {
  const d = dataLocale(iso);
  return d ? d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
}

/* ── Google Calendar (usato da eventi.js e dettaglio-evento.js)
   Link "template" di Google Calendar: apre l'evento precompilato e
   l'utente lo salva con un clic (nessuna API/OAuth necessaria).
   Con l'ora di inizio l'evento ha orari precisi (fuso Europe/Rome);
   senza, è "tutto il giorno" da `data` a `dataFine` inclusa. Per i
   vecchi eventi senza data di fine si prova a ricavare i giorni dal
   testo libero ("5-6 giorni"). */
function giorniDaDurata(durata) {
  if (!durata || !/giorn/i.test(durata)) return 1;
  const numeri = (durata.match(/\d+/g) || []).map(Number).filter(n => n > 0);
  return numeri.length ? Math.min(Math.max(...numeri), 60) : 1;
}

function ymd(d) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

function ymdhms(d) {
  return `${ymd(d)}T${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}00`;
}

// Inizio e fine per i calendari: con orario, oppure giorni interi
// (fine esclusiva, come vogliono Google Calendar e il formato .ics)
function intervalloCalendario(ev) {
  const giorno = dataLocale(ev.data);
  if (!giorno) return null;
  const orario = intervalloOrario(ev);
  if (orario) return { orario: true, ...orario };
  const fine = new Date(giorno);
  fine.setDate(fine.getDate() + (giorniEvento(ev) || giorniDaDurata(ev.durata)));
  return { orario: false, inizio: giorno, fine };
}

function googleCalendarUrl(ev) {
  const t = intervalloCalendario(ev);
  if (!t) return null;
  const orario = t.orario;
  const dates = orario
    ? `${ymdhms(t.inizio)}/${ymdhms(t.fine)}`
    : `${ymd(t.inizio)}/${ymd(t.fine)}`;

  const dettagli = [
    ev.descrizione,
    ev.dataTesto ? `Quando: ${ev.dataTesto}` : null,
    durataEvento(ev) ? `Durata: ${durataEvento(ev)}` : null,
    `Info: ${urlSito('eventi.html')}`,
  ].filter(Boolean).join('\n\n');

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: ev.titolo,
    dates,
    details: dettagli,
  });
  if (orario) params.set('ctz', 'Europe/Rome');
  if (ev.luogo) params.set('location', ev.luogo);
  return `https://calendar.google.com/calendar/render?${params}`;
}

/* ── File .ics (iPhone, Outlook, qualsiasi calendario) ───────────
   scaricaIcs('Nome', [icsEvento(ev, 'id-unico')]) scarica un file che
   il telefono apre con "Aggiungi al calendario". Lo stesso formato lo
   usa il calendario a cui ci si iscrive (api/calendario.js). */
const icsTesto = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[;,]/g, m => `\\${m}`);
const icsUtc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Righe lunghe spezzate come vuole il formato (a capo + spazio)
function icsPiega(riga) {
  const c = Array.from(riga);
  const out = [];
  for (let i = 0; i < c.length; i += 60) out.push((i ? ' ' : '') + c.slice(i, i + 60).join(''));
  return out.join('\r\n');
}

function icsEvento(ev, uid) {
  const t = intervalloCalendario(ev);
  if (!t) return null;
  const date = t.orario
    ? [`DTSTART:${icsUtc(t.inizio)}`, `DTEND:${icsUtc(t.fine)}`]
    : [`DTSTART;VALUE=DATE:${ymd(t.inizio)}`, `DTEND;VALUE=DATE:${ymd(t.fine)}`];
  return [
    'BEGIN:VEVENT', `UID:${uid}@semmen`, `DTSTAMP:${icsUtc(new Date())}`, ...date,
    `SUMMARY:${icsTesto(ev.titolo)}`,
    ev.luogo ? `LOCATION:${icsTesto(ev.luogo)}` : null,
    ev.descrizione ? `DESCRIPTION:${icsTesto(ev.descrizione)}` : null,
    ev.url ? `URL:${ev.url}` : null,
    'END:VEVENT',
  ].filter(Boolean).map(icsPiega).join('\r\n');
}

function scaricaIcs(nome, eventi) {
  const testo = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//La Setta del Semmen//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    ...eventi.filter(Boolean), 'END:VCALENDAR'].join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob([testo], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `${String(nome).replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'evento'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Indirizzo del calendario a cui iscriversi (webcal:// lo apre l'app
// Calendario del telefono). Facoltativo: solo una campagna D&D.
function urlCalendarioIscrizione(campagnaId) {
  const u = new URL('calendario.ics', location.href);
  if (campagnaId) u.searchParams.set('campagna', campagnaId);
  return u.href.replace(/^https?:/, 'webcal:');
}

/* ── Testo sicuro dentro innerHTML ───────────────────────────────
   Per i dati scritti dagli utenti (nomi, titoli, descrizioni) che
   finiscono in un template HTML. */
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

/* ── Condivisione su WhatsApp (il gruppo usa solo quello) ───────
   urlSito('eventi.html') → indirizzo completo della pagina, funziona
   anche quando il sito sta in una sottocartella (GitHub Pages). */
function urlSito(pagina) {
  return new URL(pagina, location.href).href;
}

/* ── Notifiche email (Edge Function semmen-notifica) ──────────
   inviaNotifica({ evento_id }) oppure inviaNotifica({ capitolo_id }).
   Il contenuto è già salvato: un errore qui lo segnala soltanto. */
async function inviaNotifica(body, nome) {
  showToast(`Invio email per "${nome}" in corso...`, 'info');
  const { data, error } = await SemmenAuth.client.functions.invoke('semmen-notifica', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error || msg; } catch (_) { /* risposta non JSON */ }
    showToast(`Salvato, ma email non inviate: ${msg}`, 'error');
    return;
  }
  showToast(`Email inviate a ${data.inviate} utenti.`);
}

/* Link brevi con anteprima per WhatsApp (api/anteprima.js su Vercel):
   linkCondivisione('e', idEvento, 'dettaglio-evento.html#id').
   In locale la funzione non c'è: si usa il link alla pagina normale. */
function linkCondivisione(lettera, id, paginaNormale) {
  const locale = location.protocol === 'file:' || /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(location.hostname);
  return locale ? urlSito(paginaNormale) : `${location.origin}/${lettera}/${id}`;
}

function condividiWhatsApp(testo) {
  window.open(`https://wa.me/?text=${encodeURIComponent(testo)}`, '_blank', 'noopener');
}

/* ── Toast (feedback sulle azioni, es. Pannello e Archivio) ──────
   showToast('Evento salvato')                → conferma
   showToast(error.message, 'error')          → errore, resta di più
   Il testo va sempre in textContent: si possono passare anche
   messaggi che contengono dati inseriti dagli utenti. */
const TOAST_DURATA_MS = { success: 3500, info: 3500, error: 7000 };
const TOAST_ICONE = { success: '✓', info: 'ℹ', error: '✕' };

function showToast(message, type = 'success') {
  let stack = document.getElementById('toast-stack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'toast-stack';
    stack.className = 'toast-stack';
    document.body.appendChild(stack);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast--${type}`;
  // Gli errori interrompono lo screen reader, le conferme no
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const icon = document.createElement('span');
  icon.className = 'toast__icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = TOAST_ICONE[type] || TOAST_ICONE.info;

  const text = document.createElement('span');
  text.className = 'toast__text';
  text.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast__close';
  close.setAttribute('aria-label', 'Chiudi notifica');
  close.textContent = '×';

  toast.append(icon, text, close);
  stack.appendChild(toast);
  // Al massimo 4 toast insieme: i più vecchi lasciano il posto
  while (stack.children.length > 4) stack.firstElementChild.remove();
  requestAnimationFrame(() => toast.classList.add('is-visible'));

  let timer;
  function dismiss() {
    clearTimeout(timer);
    toast.classList.remove('is-visible');
    setTimeout(() => toast.remove(), 250);
  }
  function startTimer() { timer = setTimeout(dismiss, TOAST_DURATA_MS[type] || TOAST_DURATA_MS.info); }

  close.addEventListener('click', dismiss);
  // Il passaggio del mouse ferma il timer, così si fa in tempo a leggere
  toast.addEventListener('mouseenter', () => clearTimeout(timer));
  toast.addEventListener('mouseleave', startTimer);
  startTimer();
}

/* ── Animazioni on-scroll ───────────────────────────────────────
   Diverse pagine (eventi.js, discepoli.html, attivita.js…) iniettano
   card con [data-reveal] DOPO il caricamento di main.js (es. dopo una
   fetch a Supabase), quindi non basta osservare gli elementi presenti
   al momento del load: un MutationObserver aggancia anche quelli
   aggiunti dinamicamente in seguito. */
(function initScrollReveal() {
  if (!('IntersectionObserver' in window)) {
    document.querySelectorAll('[data-reveal]').forEach(el => el.classList.add('is-visible'));
    return;
  }

  const observer = new IntersectionObserver(
    entries => entries.forEach(e => {
      if (e.isIntersecting) {
        e.target.classList.add('is-visible');
        observer.unobserve(e.target);
      }
    }),
    { threshold: 0.1 }
  );

  function observeAll(root) {
    root.querySelectorAll('[data-reveal]').forEach(el => observer.observe(el));
  }

  observeAll(document);

  new MutationObserver(mutations => {
    mutations.forEach(m => m.addedNodes.forEach(node => {
      if (node.nodeType !== 1) return;
      if (node.matches && node.matches('[data-reveal]')) observer.observe(node);
      if (node.querySelectorAll) observeAll(node);
    }));
  }).observe(document.body, { childList: true, subtree: true });
})();

/* ── Atmosfera: barra di lettura, navbar allo scroll, torcia, card ── */
(function initAtmosphere() {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const finePointer  = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  const progress = document.createElement('div');
  progress.className = 'scroll-progress';
  document.body.appendChild(progress);

  const navbar = document.querySelector('.navbar');
  let scrollTicking = false;

  function onScroll() {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.transform = `scaleX(${max > 0 ? window.scrollY / max : 0})`;
    if (navbar) navbar.classList.toggle('is-scrolled', window.scrollY > 12);
    scrollTicking = false;
  }

  window.addEventListener('scroll', () => {
    if (!scrollTicking) { scrollTicking = true; requestAnimationFrame(onScroll); }
  }, { passive: true });
  onScroll();

  if (!finePointer || reduceMotion) return;

  const torch = document.createElement('div');
  torch.className = 'torch';
  document.body.appendChild(torch);

  let px = 0, py = 0, tx = 0, ty = 0, torchRunning = false;

  function moveTorch() {
    tx += (px - tx) * 0.15;
    ty += (py - ty) * 0.15;
    torch.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    if (Math.abs(px - tx) > 0.5 || Math.abs(py - ty) > 0.5) requestAnimationFrame(moveTorch);
    else torchRunning = false;
  }

  document.addEventListener('pointermove', e => {
    px = e.clientX;
    py = e.clientY;
    torch.classList.add('is-on');
    if (!torchRunning) { torchRunning = true; requestAnimationFrame(moveTorch); }

    const card = e.target.closest && e.target.closest('.feature-card');
    if (!card) return;
    const r = card.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    card.style.setProperty('--mx', `${x * 100}%`);
    card.style.setProperty('--my', `${y * 100}%`);
    card.style.transform =
      `perspective(900px) rotateX(${(0.5 - y) * 6}deg) rotateY(${(x - 0.5) * 8}deg) translateY(-4px)`;
  }, { passive: true });

  document.addEventListener('pointerout', e => {
    const card = e.target.closest && e.target.closest('.feature-card');
    if (card && !card.contains(e.relatedTarget)) card.style.transform = '';
  });

  document.documentElement.addEventListener('pointerleave', () => torch.classList.remove('is-on'));
})();


/* ── App installabile (PWA) ──────────────────────────────────────
   Registra il service worker (sw.js) e, una volta sola, propone di
   installare il sito come app: con il pulsante del browser dove c'è
   (Android/Chrome/Edge), con le istruzioni su iPhone/iPad. */
(function initApp() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('[PWA] service worker:', err));
      // Notifiche push già attive: si ricollega il dispositivo all'utente
      // entrato (lo script serve solo se il permesso è già stato dato)
      if (window.Notification && Notification.permission === 'granted' && typeof SemmenPush === 'undefined'
          && typeof SemmenAuth !== 'undefined' && SemmenAuth.configured) {
        const s = document.createElement('script');
        s.src = 'js/push.js';
        document.body.appendChild(s);
      }
    });
  }

  const giaApp = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (giaApp) return;

  const CHIAVE = 'semmen_app_rifiutata';
  const rifiutata = () => {
    try { return Date.now() - Number(localStorage.getItem(CHIAVE) || 0) < 30 * 86400e3; } catch (_) { return false; }
  };
  const ricordaRifiuto = () => { try { localStorage.setItem(CHIAVE, String(Date.now())); } catch (_) { /* niente storage */ } };

  function mostraBanner(testo, conPulsante, onInstalla) {
    if (rifiutata() || document.querySelector('.app-install')) return;
    const box = document.createElement('div');
    box.className = 'app-install';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', "Installa l'app");
    box.innerHTML = `
      <img src="img/app/icon-192.png" alt="" width="44" height="44">
      <p class="app-install__testo"></p>
      ${conPulsante ? '<button type="button" class="btn btn--primary app-install__ok">Installa</button>' : ''}
      <button type="button" class="app-install__chiudi" aria-label="Non ora">&times;</button>`;
    box.querySelector('.app-install__testo').textContent = testo;
    box.querySelector('.app-install__chiudi').addEventListener('click', () => { ricordaRifiuto(); box.remove(); });
    box.querySelector('.app-install__ok')?.addEventListener('click', async () => { box.remove(); await onInstalla(); });
    document.body.appendChild(box);
    requestAnimationFrame(() => box.classList.add('is-visible'));
  }

  // Android, Chrome, Edge: il browser offre l'installazione
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    setTimeout(() => mostraBanner("Installa l'app della Setta: icona sul telefono e pagine anche offline.", true, async () => {
      e.prompt();
      const { outcome } = await e.userChoice;
      if (outcome !== 'accepted') ricordaRifiuto();
    }), 4000);
  });

  // iPhone / iPad (Safari non ha il pulsante): istruzioni
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !window.MSStream;
  if (ios) {
    setTimeout(() => mostraBanner('Aggiungi la Setta alla schermata Home: tocca Condividi ⬆︎ e poi "Aggiungi a Home".', false), 6000);
  }
})();

/* ── Accessibilità: finestre e comandi da tastiera ────────────────
   Vale per tutte le finestre del sito (.modal-overlay), comprese quelle
   create dalle pagine D&D:
   - hanno ruolo di dialogo e il titolo come nome;
   - all'apertura il focus entra nella finestra, alla chiusura torna dov'era;
   - Tab resta dentro la finestra, Esc la chiude (con il suo pulsante
     di chiusura, così ogni pagina fa la sua pulizia come col clic).
   Inoltre gli elementi cliccabili che non sono pulsanti (tiri dalla
   scheda, immagini da ingrandire) diventano raggiungibili col Tab e si
   attivano con Invio o Spazio. */
(function initAccessibilita() {
  const FOCUSABILI = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const CLICCABILI = '[data-roll], [data-prepara], [data-zoom], [data-zoom-src], .dnd-testo img';
  const aperte = new Map();   // finestra aperta → elemento che aveva il focus prima
  // Ultimo elemento col focus fuori dalle finestre: le pagine spesso spostano
  // il focus nel modulo prima che l'osservatore veda la finestra aprirsi
  let ultimoFuori = null;
  document.addEventListener('focusin', e => { if (!e.target.closest?.('.modal-overlay')) ultimoFuori = e.target; });
  document.addEventListener('click', e => {
    const el = e.target.closest?.('button, a[href], [role="button"], [tabindex]');
    if (el && !el.closest('.modal-overlay')) ultimoFuori = el;
  }, true);
  const visibile = el => !el.classList.contains('hidden');
  const focusabili = box => [...box.querySelectorAll(FOCUSABILI)].filter(el => el.offsetParent !== null || el === document.activeElement);

  function preparaDialogo(overlay) {
    const box = overlay.querySelector('.modal-box') || overlay;
    if (box.hasAttribute('role')) return box;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const titolo = box.querySelector('h1, h2, h3');
    if (titolo) {
      if (!titolo.id) titolo.id = `dialogo-${Math.random().toString(36).slice(2, 8)}`;
      box.setAttribute('aria-labelledby', titolo.id);
    } else if (!box.hasAttribute('aria-label')) {
      box.setAttribute('aria-label', 'Finestra');
    }
    return box;
  }

  function controlla(overlay) {
    if (visibile(overlay) && !aperte.has(overlay)) {
      const attivo = document.activeElement;
      aperte.set(overlay, attivo && !overlay.contains(attivo) && attivo !== document.body ? attivo : ultimoFuori);
      const box = preparaDialogo(overlay);
      // Il focus entra solo se la pagina non l'ha già messo dentro (es. autofocus)
      requestAnimationFrame(() => {
        if (box.contains(document.activeElement)) return;
        const primo = box.querySelector('[autofocus]') || focusabili(box).find(el => !el.matches('.modal-box__close, [data-close]')) || focusabili(box)[0];
        (primo || box).focus({ preventScroll: false });
      });
    } else if (!visibile(overlay) && aperte.has(overlay)) {
      const prima = aperte.get(overlay);
      aperte.delete(overlay);
      if (prima && prima.isConnected && typeof prima.focus === 'function') prima.focus();
    }
  }

  let scansione = 0;
  function rendiCliccabili() {
    cancelAnimationFrame(scansione);
    scansione = requestAnimationFrame(() => {
      document.querySelectorAll(CLICCABILI).forEach(el => {
        if (el.hasAttribute('tabindex') || el.matches('button, a[href], input, select, textarea')) return;
        el.setAttribute('tabindex', '0');
        el.setAttribute('role', 'button');
        if (el.tagName === 'IMG' && !el.hasAttribute('aria-label')) {
          el.setAttribute('aria-label', el.alt ? `Ingrandisci: ${el.alt}` : 'Ingrandisci immagine');
        }
        if (el.hasAttribute('data-prepara')) el.setAttribute('aria-pressed', String(el.classList.contains('prof')));
      });
    });
  }

  const osservatore = new MutationObserver(cambi => {
    let nuovi = false;
    cambi.forEach(m => {
      if (m.type === 'attributes' && m.target.classList?.contains('modal-overlay')) controlla(m.target);
      if (m.type === 'childList' && m.addedNodes.length) nuovi = true;
    });
    if (nuovi) {
      document.querySelectorAll('.modal-overlay').forEach(controlla);
      rendiCliccabili();
    }
  });
  const avvia = () => {
    osservatore.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    document.querySelectorAll('.modal-overlay').forEach(controlla);
    rendiCliccabili();
  };
  if (document.body) avvia(); else document.addEventListener('DOMContentLoaded', avvia);

  document.addEventListener('keydown', e => {
    const aperta = [...aperte.keys()].filter(o => o.isConnected && visibile(o)).pop();
    if (aperta && e.key === 'Escape') {
      const chiudi = aperta.querySelector('[data-close], .modal-box__close, [data-chiudi], [id$="-close"], [id$="-cancel"]');
      if (chiudi) chiudi.click(); else aperta.classList.add('hidden');
      e.preventDefault();
      return;
    }
    if (aperta && e.key === 'Tab') {
      const box = aperta.querySelector('.modal-box') || aperta;
      const el = focusabili(box);
      if (!el.length) return;
      const primo = el[0], ultimo = el[el.length - 1];
      if (e.shiftKey && (document.activeElement === primo || !box.contains(document.activeElement))) { ultimo.focus(); e.preventDefault(); }
      else if (!e.shiftKey && (document.activeElement === ultimo || !box.contains(document.activeElement))) { primo.focus(); e.preventDefault(); }
      return;
    }
    // Invio / Spazio sugli elementi resi cliccabili
    const t = e.target;
    if (e.defaultPrevented) return;   // l'elemento gestisce già la tastiera da sé
    if ((e.key === 'Enter' || e.key === ' ') && t instanceof HTMLElement && t.getAttribute('role') === 'button'
        && !t.matches('button, a[href], input, select, textarea')) {
      e.preventDefault();
      t.click();
    }
  });
})();
