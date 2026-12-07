/**
 * api/calendario.js — calendario a cui iscriversi (formato iCalendar)
 *
 *   /calendario.ics                 eventi della Setta + sessioni di D&D
 *   /calendario.ics?campagna=<id>   solo le sessioni di quella campagna
 *
 * vercel.json manda qui /calendario.ics. Le app Calendario (iPhone,
 * Google, Outlook) lo riscaricano da sole ogni tanto, quindi eventi
 * nuovi o spostati compaiono senza fare nulla.
 *
 * Usa solo la chiave pubblica (anon) di Supabase: contiene solo ciò che
 * vede un visitatore non registrato (eventi e date delle sessioni).
 * Configurazione come api/anteprima.js.
 */

let cfg = {};
try { cfg = require('./_config.js'); } catch (_) { /* file generato solo in deploy */ }
const SUPABASE_URL = process.env.SUPABASE_URL || cfg.supabaseUrl;
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || cfg.supabaseAnonKey;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DURATA_SESSIONE_ORE = 4;

// Fuso dell'Italia, così gli orari degli eventi restano quelli scritti
// anche quando cambia l'ora legale
const FUSO = [
  'BEGIN:VTIMEZONE', 'TZID:Europe/Rome',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:+0100', 'TZOFFSETTO:+0200', 'TZNAME:CEST',
  'DTSTART:19700329T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:+0200', 'TZOFFSETTO:+0100', 'TZNAME:CET',
  'DTSTART:19701025T030000', 'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU', 'END:STANDARD',
  'END:VTIMEZONE',
];

const testo = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/[;,]/g, m => `\\${m}`);
const utc = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const pad = n => String(n).padStart(2, '0');
// Le date "da orologio" (senza fuso) si tengono in Date UTC e si leggono con i getUTC*
const giorno = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const locale = d => `${giorno(d)}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}00`;
const dataDa = (iso, ora) => {
  const [y, m, g] = String(iso).slice(0, 10).split('-').map(Number);
  const [h, min] = ora ? String(ora).split(':').map(Number) : [0, 0];
  return new Date(Date.UTC(y, m - 1, g, h || 0, min || 0));
};

function piega(riga) {
  const c = Array.from(riga);
  const out = [];
  for (let i = 0; i < c.length; i += 60) out.push((i ? ' ' : '') + c.slice(i, i + 60).join(''));
  return out.join('\r\n');
}

// Giorni dal vecchio testo libero ("5-6 giorni"), per gli eventi senza data di fine
function giorniDaDurata(durata) {
  if (!durata || !/giorn/i.test(durata)) return 1;
  const n = (String(durata).match(/\d+/g) || []).map(Number).filter(x => x > 0);
  return n.length ? Math.min(Math.max(...n), 60) : 1;
}

function vevent({ uid, inizio, fine, titolo, luogo, descrizione, url }) {
  return [
    'BEGIN:VEVENT', `UID:${uid}@semmen`, `DTSTAMP:${utc(new Date())}`, ...inizio, ...fine,
    `SUMMARY:${testo(titolo)}`,
    luogo ? `LOCATION:${testo(luogo)}` : null,
    descrizione ? `DESCRIPTION:${testo(descrizione)}` : null,
    url ? `URL:${url}` : null,
    'END:VEVENT',
  ].filter(Boolean).map(piega);
}

function eventoIcs(e, origine) {
  if (!e.data) return [];
  let inizio, fine;
  if (e.ora_inizio) {
    const a = dataDa(e.data, e.ora_inizio);
    let b = e.ora_fine ? dataDa(e.data_fine || e.data, e.ora_fine) : new Date(a.getTime() + 3600e3);
    if (b <= a) b = new Date(b.getTime() + 86400e3);
    inizio = [`DTSTART;TZID=Europe/Rome:${locale(a)}`];
    fine   = [`DTEND;TZID=Europe/Rome:${locale(b)}`];
  } else {
    const a = dataDa(e.data);
    const giorni = e.data_fine ? Math.round((dataDa(e.data_fine) - a) / 86400e3) + 1 : giorniDaDurata(e.durata);
    inizio = [`DTSTART;VALUE=DATE:${giorno(a)}`];
    fine   = [`DTEND;VALUE=DATE:${giorno(new Date(a.getTime() + giorni * 86400e3))}`];
  }
  const url = `${origine}/dettaglio-evento.html#${e.id}`;
  return vevent({
    uid: `evento-${e.id}`, inizio, fine, titolo: e.titolo, luogo: e.luogo,
    descrizione: [e.descrizione, `Dettagli e adesioni: ${url}`].filter(Boolean).join('\n\n'), url,
  });
}

function sessioneIcs(s, origine) {
  const a = new Date(s.data);
  if (isNaN(a)) return [];
  const titolo = s.dnd_campagne?.titolo || 'Campagna';
  const url = `${origine}/dnd.html#${s.campagna_id}`;
  return vevent({
    uid: `sessione-${s.campagna_id}-${a.toISOString().slice(0, 16)}`,
    inizio: [`DTSTART:${utc(a)}`],
    fine: [`DTEND:${utc(new Date(a.getTime() + DURATA_SESSIONE_ORE * 3600e3))}`],
    titolo: `D&D — ${titolo}`, luogo: s.luogo,
    descrizione: [s.note, `La campagna: ${url}`].filter(Boolean).join('\n\n'), url,
  });
}

async function rest(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Accept-Profile': 'semmen' },
  });
  if (!res.ok) { console.error('[calendario]', path, res.status); return []; }
  return res.json();
}

module.exports = async (req, res) => {
  const { campagna } = req.query || {};
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const origine = `${req.headers['x-forwarded-proto'] || 'https'}://${host}`;
  if (campagna && !UUID.test(campagna)) { res.status(400).send('Campagna non valida'); return; }

  let righe = [];
  let nome = 'La Setta del Semmen';
  if (SUPABASE_URL && SUPABASE_KEY) {
    try {
      const sessioniPath = 'dnd_sessioni?select=campagna_id,data,luogo,note,dnd_campagne(titolo)&order=data.desc&limit=300'
        + (campagna ? `&campagna_id=eq.${campagna}` : '');
      const [eventi, sessioni] = await Promise.all([
        campagna ? [] : rest('eventi?select=id,titolo,data,data_fine,ora_inizio,ora_fine,durata,luogo,descrizione&data=not.is.null&order=data.desc&limit=300'),
        rest(sessioniPath),
      ]);
      if (campagna) nome = `D&D — ${sessioni[0]?.dnd_campagne?.titolo || 'Sessioni'}`;
      righe = [
        ...eventi.flatMap(e => eventoIcs(e, origine)),
        ...sessioni.flatMap(s => sessioneIcs(s, origine)),
      ];
    } catch (err) { console.error('[calendario]', err); }
  }

  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//La Setta del Semmen//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    piega(`X-WR-CALNAME:${testo(nome)}`), 'X-WR-TIMEZONE:Europe/Rome',
    'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
    ...FUSO, ...righe, 'END:VCALENDAR',
  ].join('\r\n') + '\r\n';

  res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
  res.setHeader('Content-Disposition', 'inline; filename="semmen.ics"');
  res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
  res.status(200).send(ics);
};
