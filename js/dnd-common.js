/**
 * dnd-common.js — costanti e helper condivisi da dnd.html e dnd-scheda.html
 * (regole D&D 5e, markdown, upload immagini, nomi dei giocatori).
 */

const DND = (function () {
  const CARATTERISTICHE = [
    { key: 'forza',        label: 'Forza',        abbr: 'FOR' },
    { key: 'destrezza',    label: 'Destrezza',    abbr: 'DES' },
    { key: 'costituzione', label: 'Costituzione', abbr: 'COS' },
    { key: 'intelligenza', label: 'Intelligenza', abbr: 'INT' },
    { key: 'saggezza',     label: 'Saggezza',     abbr: 'SAG' },
    { key: 'carisma',      label: 'Carisma',      abbr: 'CAR' },
  ];

  const ABILITA = [
    { key: 'acrobazia',          label: 'Acrobazia',          car: 'destrezza' },
    { key: 'addestrare_animali', label: 'Addestrare Animali', car: 'saggezza' },
    { key: 'arcano',             label: 'Arcano',             car: 'intelligenza' },
    { key: 'atletica',           label: 'Atletica',           car: 'forza' },
    { key: 'furtivita',          label: 'Furtività',          car: 'destrezza' },
    { key: 'indagare',           label: 'Indagare',           car: 'intelligenza' },
    { key: 'inganno',            label: 'Inganno',            car: 'carisma' },
    { key: 'intimidire',         label: 'Intimidire',         car: 'carisma' },
    { key: 'intrattenere',       label: 'Intrattenere',       car: 'carisma' },
    { key: 'intuizione',         label: 'Intuizione',         car: 'saggezza' },
    { key: 'medicina',           label: 'Medicina',           car: 'saggezza' },
    { key: 'natura',             label: 'Natura',             car: 'intelligenza' },
    { key: 'percezione',         label: 'Percezione',         car: 'saggezza' },
    { key: 'persuasione',        label: 'Persuasione',        car: 'carisma' },
    { key: 'rapidita_di_mano',   label: 'Rapidità di Mano',   car: 'destrezza' },
    { key: 'religione',          label: 'Religione',          car: 'intelligenza' },
    { key: 'sopravvivenza',      label: 'Sopravvivenza',      car: 'saggezza' },
    { key: 'storia',             label: 'Storia',             car: 'intelligenza' },
  ];

  const STATI = {
    attivo:   { label: 'In viaggio', icon: 'fa-person-walking' },
    caduto:   { label: 'Caduto',     icon: 'fa-skull' },
    ritirato: { label: 'Ritirato',   icon: 'fa-house-chimney' },
    disperso: { label: 'Disperso',   icon: 'fa-question' },
  };

  const mod = score => Math.floor(((Number(score) || 10) - 10) / 2);
  const fmtMod = n => (n >= 0 ? `+${n}` : `${n}`);
  const bonusCompetenza = pg => pg.bonus_competenza ?? (2 + Math.floor(((pg.livello || 1) - 1) / 4));

  /* ── Indice dei collegamenti [[Nome]] ───────────────────────
     Ogni testo markdown può citare un'altra voce della campagna con
     [[Nome]] (o [[Nome|testo mostrato]]): personaggi della compagnia,
     personaggi incontrati, creature, luoghi della mappa, capitoli e
     avvenimenti della cronologia. L'indice si carica una volta per
     campagna con caricaIndice(). */
  const TIPI_LINK = {
    pg:        { label: 'Scheda',       icon: 'fa-user-shield' },
    incontro:  { label: 'Personaggio',  icon: 'fa-masks-theater' },
    nemico:    { label: 'Bestiario',    icon: 'fa-dragon' },
    luogo:     { label: 'Luogo',        icon: 'fa-location-dot' },
    capitolo:  { label: 'Capitolo',     icon: 'fa-scroll' },
    tempo:     { label: 'Cronologia',   icon: 'fa-timeline' },
  };
  let indice = [];
  const norm = s => String(s || '').trim().toLowerCase();

  // capitoliGiaCaricati: se la pagina li ha già scaricati, non si richiedono di nuovo
  async function caricaIndice(campagnaId, capitoliGiaCaricati = null) {
    const sb = SemmenAuth.db();
    const base = `dnd.html#${campagnaId}`;
    const ok = r => {
      if (r?.error) console.error('[D&D] indice dei collegamenti:', r.error);
      return r && !r.error ? r.data || [] : [];
    };
    const [pg, comp, cap, mappe, tempo] = await Promise.all([
      sb.from('dnd_personaggi').select('id, nome').eq('campagna_id', campagnaId),
      sb.from('dnd_compendio').select('id, nome, tipo').eq('campagna_id', campagnaId),
      capitoliGiaCaricati ? { data: capitoliGiaCaricati }
        : sb.from('dnd_capitoli').select('id, titolo, sessione, contenuto').eq('campagna_id', campagnaId),
      sb.from('dnd_mappe').select('id, dnd_mappa_punti(id, titolo)').eq('campagna_id', campagnaId),
      sb.from('dnd_cronologia').select('id, titolo').eq('campagna_id', campagnaId),
    ]);
    indice = [
      ...ok(pg).map(x => ({ tipo: 'pg', id: x.id, nome: x.nome, href: `dnd-scheda.html#${x.id}` })),
      ...ok(comp).map(x => ({ tipo: x.tipo === 'nemico' ? 'nemico' : 'incontro', id: x.id, nome: x.nome,
        href: `${base}/${x.tipo === 'nemico' ? 'bestiario' : 'personaggi'}/${x.id}` })),
      ...ok(mappe).flatMap(m => (m.dnd_mappa_punti || []).map(x => ({ tipo: 'luogo', id: x.id, nome: x.titolo, mappa: m.id, href: `${base}/mappa/${x.id}` }))),
      ...ok(cap).map(x => ({ tipo: 'capitolo', id: x.id, nome: x.titolo, sessione: x.sessione, testo: x.contenuto || '', href: `${base}/cronaca/${x.id}` })),
      ...ok(tempo).map(x => ({ tipo: 'tempo', id: x.id, nome: x.titolo, href: `${base}/cronologia/${x.id}` })),
    ];
    return indice;
  }

  const trova = nome => indice.find(x => norm(x.nome) === norm(nome));

  // Il testo cita il nome come parola intera ("Ash" non trova "Ashley"),
  // con [[Nome]] oppure semplicemente per esteso
  const reCache = new Map();
  function citaNome(testo, nome) {
    const n = norm(nome);
    if (n.length < 3 || !testo) return false;
    if (!reCache.has(n)) {
      const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      reCache.set(n, new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'iu'));
    }
    return reCache.get(n).test(testo);
  }

  // Capitoli che citano un nome
  function citatoIn(nome, escludiId) {
    return indice.filter(x => x.tipo === 'capitolo' && x.id !== escludiId && citaNome(x.testo, nome));
  }

  function htmlCitatoIn(nome, escludiId) {
    const caps = citatoIn(nome, escludiId);
    if (!caps.length) return '';
    return `<div class="dnd-citato">
      <p class="dnd-citato__label"><i class="fa-solid fa-scroll" aria-hidden="true"></i> Compare nella cronaca</p>
      <ul>${caps.map(c => `<li><a href="${c.href}">${c.sessione != null ? `S${c.sessione} · ` : ''}${escapeHtml(c.nome)}</a></li>`).join('')}</ul>
    </div>`;
  }

  // Voci per il menu "Collega a…" degli editor
  function vociIndice() {
    return indice.slice().sort((a, b) => a.tipo.localeCompare(b.tipo) || a.nome.localeCompare(b.nome))
      .map(x => ({ ...x, tipoLabel: TIPI_LINK[x.tipo].label }));
  }

  // [[Nome]] e [[Nome|testo]] → link (prima del markdown, fuori dai blocchi di codice)
  function sostituisciLink(text) {
    return text.replace(/\[\[([^\]|\n]+)(?:\|([^\]\n]+))?\]\]/g, (_, nome, mostrato) => {
      const voce = trova(nome);
      const etichetta = escapeHtml((mostrato || nome).trim());
      if (!voce) return `<span class="dnd-link dnd-link--mancante" title="Nessuna voce con questo nome">${etichetta}</span>`;
      const t = TIPI_LINK[voce.tipo];
      return `<a class="dnd-link dnd-link--${voce.tipo}" href="${voce.href}" title="${t.label}: ${escapeHtml(voce.nome)}"><i class="fa-solid ${t.icon}" aria-hidden="true"></i>${etichetta}</a>`;
    });
  }

  /* Immagini nel testo con posizione: ![didascalia](url "destra")
     posizioni: sinistra, destra, larga (a tutta larghezza), centro.
     Diventano <figure> con didascalia, il testo scorre accanto. */
  const POSIZIONI = ['sinistra', 'destra', 'larga', 'centro'];
  function figure(html) {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    tpl.content.querySelectorAll('img').forEach(img => {
      const pos = norm(img.getAttribute('title'));
      if (!POSIZIONI.includes(pos)) return;
      const fig = document.createElement('figure');
      fig.className = `dnd-fig dnd-fig--${pos}`;
      img.removeAttribute('title');
      img.loading = 'lazy';
      const contenitore = img.parentElement;
      // Se l'immagine è l'unica cosa nel paragrafo, la figura prende il posto del paragrafo
      const solo = contenitore.tagName === 'P' && contenitore.textContent.trim() === '' && contenitore.children.length === 1;
      (solo ? contenitore : img).replaceWith(fig);
      fig.appendChild(img);
      if (img.alt) {
        const cap = document.createElement('figcaption');
        cap.textContent = img.alt;
        fig.appendChild(cap);
      }
    });
    return tpl.innerHTML;
  }

  // Testo markdown dei campi liberi → HTML sicuro (stesse librerie dell'Archivio)
  function md(text) {
    if (!text) return '';
    if (typeof marked === 'undefined' || typeof DOMPurify === 'undefined') {
      return `<p>${sostituisciLink(escapeHtml(text)).replace(/\n/g, '<br>')}</p>`;
    }
    return figure(DOMPurify.sanitize(marked.parse(sostituisciLink(text), { breaks: true })));
  }

  // Bucket pubblico dnd-immagini (migrazione 012)
  async function upload(file) {
    const ext  = (file.name.split('.').pop() || 'jpg').toLowerCase();
    const path = `${crypto.randomUUID()}.${ext}`;
    const storage = SemmenAuth.client.storage.from('dnd-immagini');
    const { error } = await storage.upload(path, file, { upsert: false });
    if (error) return { error };
    return { url: storage.getPublicUrl(path).data.publicUrl };
  }

  // Immagini caricate nel bucket dnd-immagini che non servono più (contenuto
  // eliminato o immagine sostituita): si tolgono dallo Storage. Pulizia
  // "a perdere": se non riesce (permessi, rete) il contenuto resta comunque salvato.
  const MARCA_BUCKET = '/storage/v1/object/public/dnd-immagini/';
  async function rimuoviImmagini(urls) {
    const percorsi = [...new Set((urls || []).filter(u => typeof u === 'string' && u.includes(MARCA_BUCKET))
      .map(u => decodeURIComponent(u.split(MARCA_BUCKET)[1].split(/[?#]/)[0])))];
    if (!percorsi.length || !SemmenAuth.client) return;
    const { error } = await SemmenAuth.client.storage.from('dnd-immagini').remove(percorsi);
    if (error) console.warn('[D&D] immagini non rimosse dallo Storage:', error.message);
  }
  // URL delle immagini scritte nel markdown: ![didascalia](url "posizione")
  const immaginiNelTesto = testo => [...String(testo || '').matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)/g)].map(m => m[1]);

  // id → nome mostrato, per giocatori e Master (funzione pubblica, solo nomi)
  let nomiCache = null;
  async function nomiUtenti() {
    if (nomiCache) return nomiCache;
    const { data, error } = await SemmenAuth.db().rpc('dnd_nomi_utenti');
    if (error) console.error('[D&D] nomi utenti:', error);
    nomiCache = Object.fromEntries((data || []).map(u => [u.id, u.display_name]));
    return nomiCache;
  }
  function resetNomi() { nomiCache = null; }

  // Elenco completo degli utenti, solo per Editor/Admin (selezione giocatori/Master)
  async function directory() {
    const { data, error } = await SemmenAuth.db().rpc('directory_utenti');
    if (error) { console.error('[D&D] directory_utenti:', error); return []; }
    return data || [];
  }

  const isEditor = profile => !!profile && (profile.role === 'admin' || profile.role === 'editor');

  function formatData(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? iso : d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  /* ── Condizioni (regole 5e) ──────────────────────────────── */
  const CONDIZIONI = [
    { key: 'accecato',     label: 'Accecato',     icon: 'fa-eye-slash' },
    { key: 'affascinato',  label: 'Affascinato',  icon: 'fa-heart' },
    { key: 'afferrato',    label: 'Afferrato',    icon: 'fa-hand-back-fist' },
    { key: 'assordato',    label: 'Assordato',    icon: 'fa-ear-deaf' },
    { key: 'avvelenato',   label: 'Avvelenato',   icon: 'fa-skull-crossbones' },
    { key: 'incapacitato', label: 'Incapacitato', icon: 'fa-ban' },
    { key: 'invisibile',   label: 'Invisibile',   icon: 'fa-ghost' },
    { key: 'paralizzato',  label: 'Paralizzato',  icon: 'fa-bolt' },
    { key: 'pietrificato', label: 'Pietrificato', icon: 'fa-gem' },
    { key: 'privo_di_sensi', label: 'Privo di sensi', icon: 'fa-bed' },
    { key: 'prono',        label: 'Prono',        icon: 'fa-person-falling' },
    { key: 'spaventato',   label: 'Spaventato',   icon: 'fa-face-flushed' },
    { key: 'stordito',     label: 'Stordito',     icon: 'fa-dizzy' },
    { key: 'trattenuto',   label: 'Trattenuto',   icon: 'fa-link' },
    { key: 'concentrazione', label: 'Concentrazione', icon: 'fa-brain' },
  ];

  // Etichette delle condizioni attive (anche l'indebolimento); compatto = solo icone
  function htmlCondizioni(pg, compatto = false) {
    const attive = CONDIZIONI.filter(c => (pg.condizioni || []).includes(c.key));
    const indeb = Number(pg.indebolimento) || 0;
    if (!attive.length && !indeb) return '';
    return `<div class="dnd-condizioni ${compatto ? 'dnd-condizioni--compatte' : ''}">
      ${attive.map(c => `<span class="dnd-condizione" title="${c.label}"><i class="fa-solid ${c.icon}" aria-hidden="true"></i>${compatto ? `<span class="sr-only">${c.label}</span>` : c.label}</span>`).join('')}
      ${indeb ? `<span class="dnd-condizione dnd-condizione--indeb" title="Indebolimento ${indeb}"><i class="fa-solid fa-battery-quarter" aria-hidden="true"></i>${compatto ? indeb : `Indebolimento ${indeb}`}</span>` : ''}
    </div>`;
  }

  /* ── Tiri di dado ───────────────────────────────────────────
     Il risultato compare in un toast e, se la pagina ha impostato il
     contesto (campagna e personaggio), finisce nello storico dei tiri
     della campagna (tabella dnd_tiri, visibile al Tavolo). */
  let contestoTiri = null;    // { campagna_id, personaggio_id?, chi }
  const impostaContestoTiri = c => { contestoTiri = c; };

  async function registraTiro({ etichetta, dettaglio, totale, esito = null, segreto = false }) {
    if (!contestoTiri?.campagna_id || !SemmenAuth.configured) return;
    const { error } = await SemmenAuth.db().from('dnd_tiri').insert({
      campagna_id: contestoTiri.campagna_id,
      personaggio_id: contestoTiri.personaggio_id || null,
      chi: contestoTiri.chi || null,
      etichetta, dettaglio, totale, esito, segreto,
    });
    // Chi non gioca nella campagna non scrive nello storico: il tiro resta solo nel toast
    if (error) { if (error.code !== '42501') console.warn('[D&D] tiro non registrato:', error.message); return; }
    document.dispatchEvent(new CustomEvent('dnd:tiro'));
  }

  function tira(label, modificatore, opzioni = {}) {
    const d20 = 1 + Math.floor(Math.random() * 20);
    const tot = d20 + modificatore;
    const esito = d20 === 20 ? 'critico' : d20 === 1 ? 'fallimento' : null;
    const tag = esito === 'critico' ? ' — CRITICO!' : esito ? ' — Fallimento critico' : '';
    showToast(`🎲 ${label}: ${d20} ${fmtMod(modificatore)} = ${tot}${tag}`, d20 === 1 ? 'error' : 'info');
    registraTiro({ etichetta: label, dettaglio: `[${d20}] ${fmtMod(modificatore)}`, totale: tot, esito, segreto: !!opzioni.segreto });
    return { d20, tot };
  }

  // Formula libera: "1d8+3 taglienti", "2d6", "d20-1", "4d6"
  function tiraFormula(label, formula, opzioni = {}) {
    const termini = String(formula || '').replace(/\s+/g, '').match(/[+-]?(\d*d\d+|\d+)/gi);
    if (!termini) { showToast(`Nessun dado in "${formula}".`, 'error'); return null; }
    let tot = 0;
    const parti = [];
    let d20 = null;
    termini.forEach(t => {
      const segno = t[0] === '-' ? -1 : 1;
      const x = t.replace(/^[+-]/, '');
      const dado = x.match(/^(\d*)d(\d+)$/i);
      const pre = segno < 0 ? '−' : (parti.length ? '+' : '');
      if (dado) {
        const facce = Math.max(1, Number(dado[2]) || 1);
        const r = Array.from({ length: Math.min(Number(dado[1]) || 1, 100) }, () => 1 + Math.floor(Math.random() * facce));
        if (facce === 20 && r.length === 1 && d20 === null) d20 = r[0];
        tot += segno * r.reduce((a, b) => a + b, 0);
        parti.push(`${pre}[${r.join('+')}]`);
      } else {
        tot += segno * Number(x);
        parti.push(`${pre}${x}`);
      }
    });
    const totale = opzioni.minimoZero ? Math.max(0, tot) : tot;
    const esito = d20 === 20 ? 'critico' : d20 === 1 ? 'fallimento' : null;
    showToast(`🎲 ${label}: ${parti.join(' ')} = ${totale}`, esito === 'fallimento' ? 'error' : 'info');
    registraTiro({ etichetta: label, dettaglio: parti.join(' '), totale, esito, segreto: !!opzioni.segreto });
    return { totale, parti };
  }

  /* ── Lightbox per le immagini della cronaca ─────────────────── */
  let primaDelLightbox = null;
  function apriLightbox(src, didascalia) {
    let box = document.getElementById('dnd-lightbox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'dnd-lightbox';
      box.className = 'dnd-lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', 'Immagine ingrandita');
      box.innerHTML = `
        <button type="button" class="dnd-lightbox__close" aria-label="Chiudi">&times;</button>
        <figure><img alt=""><figcaption></figcaption></figure>`;
      document.body.appendChild(box);
      const chiudi = () => {
        if (!box.classList.contains('is-open')) return;
        box.classList.remove('is-open');
        if (primaDelLightbox?.isConnected) primaDelLightbox.focus();
      };
      box.addEventListener('click', e => { if (e.target.tagName !== 'IMG') chiudi(); });
      document.addEventListener('keydown', e => { if (e.key === 'Escape') chiudi(); });
    }
    primaDelLightbox = document.activeElement;
    box.querySelector('img').src = src;
    box.querySelector('img').alt = didascalia || '';
    box.querySelector('figcaption').textContent = didascalia || '';
    box.classList.add('is-open');
    box.querySelector('.dnd-lightbox__close').focus();
  }

  return {
    CARATTERISTICHE, ABILITA, STATI, mod, fmtMod, bonusCompetenza, md, upload,
    nomiUtenti, resetNomi, directory, isEditor, formatData, tira, tiraFormula, apriLightbox,
    caricaIndice, citatoIn, citaNome, htmlCitatoIn, vociIndice, TIPI_LINK,
    rimuoviImmagini, immaginiNelTesto, CONDIZIONI, htmlCondizioni, impostaContestoTiri,
  };
})();
