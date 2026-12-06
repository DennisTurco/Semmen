/**
 * api/anteprima.js — anteprime dei link per WhatsApp (e Telegram, Facebook...)
 *
 * WhatsApp legge solo i tag <meta property="og:..."> dell'HTML e non
 * esegue JavaScript: per far vedere titolo, descrizione e immagine di
 * un evento o di un capitolo serve una pagina generata dal server.
 * vercel.json manda qui i link brevi:
 *   /e/<id>  evento            → eventi / dettaglio-evento.html
 *   /c/<id>  capitolo D&D      → dnd.html#<campagna>/cronaca/<id>
 *   /s/<id>  scheda personaggio → dnd-scheda.html#<id>
 *   /p/<id>  profilo membro    → profilo.html?id=<id>
 * La risposta contiene i tag dell'anteprima e rimanda subito alla
 * pagina vera, quindi chi tocca il link non nota nulla.
 *
 * Usa solo la chiave pubblica (anon) di Supabase, quindi vede solo ciò
 * che vedrebbe un visitatore non registrato. Configurazione: le variabili
 * d'ambiente SUPABASE_URL / SUPABASE_ANON_KEY su Vercel, oppure il file
 * api/_config.js generato da scripts/build-config.js durante il deploy.
 */

let cfg = {};
try { cfg = require('./_config.js'); } catch (_) { /* file generato solo in deploy */ }
const SUPABASE_URL = process.env.SUPABASE_URL || cfg.supabaseUrl;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || cfg.supabaseAnonKey;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITO = 'La Setta del Semmen';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Markdown → testo semplice e corto, per la descrizione dell'anteprima
function riassunto(md, max = 200) {
  const t = String(md || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, a, __, b) => b || a)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return t.length > max ? t.slice(0, max).replace(/\s\S*$/, '') + '…' : t;
}

function dataIt(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

async function rest(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Accept-Profile': 'semmen' },
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return Array.isArray(rows) ? rows[0] || null : rows;
}

async function rpc(nome, args) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${nome}`, {
    method: 'POST',
    headers: {
      apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`,
      'Content-Type': 'application/json', 'Content-Profile': 'semmen',
    },
    body: JSON.stringify(args),
  });
  return res.ok ? res.json() : null;
}

async function contenuto(tipo, id) {
  if (tipo === 'evento') {
    const e = await rest(`eventi?id=eq.${id}&select=id,titolo,descrizione,immagine,data,data_testo,luogo`);
    if (!e) return null;
    const quando = e.data_testo || dataIt(e.data);
    return {
      titolo: e.titolo,
      descrizione: [quando && `📅 ${quando}`, e.luogo && `📍 ${e.luogo}`, riassunto(e.descrizione, 140)].filter(Boolean).join(' · '),
      immagine: e.immagine,
      destinazione: `/dettaglio-evento.html#${e.id}`,
    };
  }
  if (tipo === 'capitolo') {
    const k = await rest(`dnd_capitoli?id=eq.${id}&select=id,titolo,contenuto,immagine,sessione,campagna_id,dnd_campagne(titolo,immagine)`);
    if (!k) return null;
    const camp = k.dnd_campagne || {};
    return {
      titolo: `${k.titolo} — ${camp.titolo || 'Cronache di D&D'}`,
      descrizione: [k.sessione != null && `Sessione ${k.sessione}`, riassunto(k.contenuto, 170)].filter(Boolean).join(' · '),
      immagine: k.immagine || camp.immagine,
      destinazione: `/dnd.html#${k.campagna_id}/cronaca/${k.id}`,
    };
  }
  if (tipo === 'personaggio') {
    const p = await rest(`dnd_personaggi?id=eq.${id}&select=id,nome,ritratto,razza,classe,livello,storia,dnd_campagne(titolo)`);
    if (!p) return null;
    return {
      titolo: `${p.nome} — ${[p.razza, p.classe].filter(Boolean).join(' ')} di livello ${p.livello}`,
      descrizione: [p.dnd_campagne?.titolo, riassunto(p.storia, 150)].filter(Boolean).join(' · '),
      immagine: p.ritratto,
      destinazione: `/dnd-scheda.html#${p.id}`,
    };
  }
  if (tipo === 'profilo') {
    const p = await rpc('profilo_pubblico', { p_id: id });
    if (!p) return null;
    return {
      titolo: `${p.nome}${p.grado ? ` — ${p.grado.nome}` : ''}`,
      descrizione: `Membro della Setta del Semmen${p.punti != null ? ` · ${p.punti} punti` : ''}${p.personaggi?.length ? ` · ${p.personaggi.length} personaggi D&D` : ''}`,
      immagine: null,
      destinazione: `/profilo.html?id=${p.id}`,
    };
  }
  return null;
}

const DESTINAZIONE_BASE = { evento: '/eventi.html', capitolo: '/dnd.html', personaggio: '/dnd.html', profilo: '/discepoli.html' };

module.exports = async (req, res) => {
  const { tipo, id } = req.query || {};
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const origine = `${req.headers['x-forwarded-proto'] || 'https'}://${host}`;
  const assoluta = url => !url ? `${origine}/img/app/og-cover.jpg`
    : /^https?:\/\//.test(url) ? url : `${origine}/${String(url).replace(/^\//, '')}`;

  let c = null;
  if (UUID.test(id || '') && DESTINAZIONE_BASE[tipo] && SUPABASE_URL && SUPABASE_KEY) {
    try { c = await contenuto(tipo, id); } catch (err) { console.error('[anteprima]', err); }
  }
  const dest = c ? c.destinazione : (DESTINAZIONE_BASE[tipo] || '/');
  const titolo = c ? c.titolo : SITO;
  const descrizione = c ? c.descrizione : 'Eventi, Archivio e Cronache di D&D della Setta del Semmen.';
  const immagine = assoluta(c && c.immagine);
  const url = `${origine}${req.url}`;

  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  // Le anteprime si possono tenere in cache qualche minuto
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=3600');
  res.status(c ? 200 : 404).send(`<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8">
<title>${esc(titolo)} | ${SITO}</title>
<meta name="description" content="${esc(descrizione)}">
<meta property="og:site_name" content="${SITO}">
<meta property="og:type" content="article">
<meta property="og:locale" content="it_IT">
<meta property="og:title" content="${esc(titolo)}">
<meta property="og:description" content="${esc(descrizione)}">
<meta property="og:image" content="${esc(immagine)}">
<meta property="og:url" content="${esc(url)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${esc(dest)}">
<link rel="canonical" href="${esc(origine + dest)}">
</head>
<body style="background:#080808;color:#e4e0d4;font-family:Georgia,serif;text-align:center;padding:3rem 1rem;">
<p><a href="${esc(dest)}" style="color:#c9a84c;">${esc(titolo)}</a></p>
<script>location.replace(${JSON.stringify(dest)});</script>
</body>
</html>`);
};
