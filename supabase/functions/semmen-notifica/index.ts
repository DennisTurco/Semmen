// ============================================================
// Edge Function — semmen-notifica
// ============================================================
// Manda una email e una notifica sul telefono (Web Push) quando:
//   - viene creato un nuovo evento   → body { "evento_id": "..." }   (Pannello)
//   - esce un nuovo capitolo D&D     → body { "capitolo_id": "..." } (dnd.html)
//   - promemoria della prossima sessione D&D, solo ai giocatori e al
//     Master della campagna       → body { "promemoria_campagna_id": "..." }
//   - nel tracker dell'iniziativa tocca a un personaggio: solo push ai
//     suoi giocatori                → body { "turno_campagna_id": "..." }
//   - prova dalla pagina Account: solo push ai dispositivi di chi
//     chiama                        → body { "prova_push": true }
// La chiama il sito con il token di chi ha creato il contenuto: un
// Editor/Admin, oppure il Master della campagna per capitoli e promemoria.
//
// Le email partono una per destinatario (nessuno vede gli indirizzi
// degli altri) tramite Resend (https://resend.com). Ogni contenuto
// viene notificato UNA volta sola (colonna notifica_inviata_at).
// Ogni utente sceglie dalla pagina Account cosa ricevere:
//   profiles.notifiche_email (eventi), profiles.notifiche_dnd (cronaca D&D).
//
// Le notifiche push vanno ai dispositivi iscritti (tabella push_iscrizioni,
// migrazione 018) con l'argomento attivo (eventi / dnd); i dispositivi
// scaduti (risposta 404/410 del servizio push) vengono tolti.
//
// Secrets da impostare (Supabase → Edge Functions → Secrets, oppure
// `supabase secrets set NOME=valore`):
// Email: con EmailJS (lo stesso servizio di candidature e shop) oppure,
// se configurato, con Resend. Basta uno dei due.
//   EMAILJS_SERVICE_ID   servizio e modello EmailJS (gli stessi del sito);
//   EMAILJS_TEMPLATE_ID  il modello generico (modello-emailjs.html qui accanto,
//                        lo stesso dello shop): "To Email" = {{to_email}},
//                        Subject = {{subject}}; campi etichetta, titolo,
//                        sottotitolo, message.
//   EMAILJS_PUBLIC_KEY   chiave pubblica (Account → API keys)
//   EMAILJS_PRIVATE_KEY  chiave privata (Account → API keys). Serve anche
//                        "Allow EmailJS API for non-browser applications"
//                        in Account → Security.
//   RESEND_API_KEY     in alternativa: chiave API di Resend
//   MAIL_FROM          mittente verificato su Resend, es. "La Setta del Semmen <eventi@tuodominio.it>"
//   SITE_URL           URL pubblico del sito, es. "https://semmen.vercel.app"
//   VAPID_PUBLIC_KEY   chiavi VAPID (npx web-push generate-vapid-keys)  (push)
//   VAPID_PRIVATE_KEY
//   VAPID_SUBJECT      facoltativo, es. "mailto:tu@esempio.it" (altrimenti SITE_URL)
// Basta una delle due parti configurate: senza servizio email partono
// solo le push, senza VAPID solo le email.
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già forniti da Supabase.
//
// Deploy:  supabase functions deploy semmen-notifica
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';
import webpush from 'npm:web-push@3.6.7';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function escapeHtml(s: unknown) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]!));
}

function formatData(iso: string | null) {
  if (!iso) return 'Data da definire';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' });
}

// Primo paragrafo del markdown, senza simboli, per l'anteprima nell'email
function estratto(md: string | null, max = 420) {
  if (!md) return '';
  const testo = md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')       // immagini
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')     // link
    .replace(/[#>*_`~-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return testo.length > max ? testo.slice(0, max).replace(/\s\S*$/, '') + '…' : testo;
}

const ora = (t: string | null) => (t ? String(t).slice(0, 5) : '');

type Push = { titolo: string; testo: string; url: string; tag?: string; immagine?: string | null };

// Ordine del tracker come lo mostra il Tavolo (js/dnd-tavolo.js)
type Voce = { nome?: string; valore?: number | null; personaggio_id?: string | null };
const ordinaVoci = (voci: Voce[]) => voci.slice()
  .sort((a, b) => (Number(b.valore) || -99) - (Number(a.valore) || -99));

type Contenuto = {
  tabella: 'eventi' | 'dnd_capitoli' | 'dnd_campagne';
  preferenza: 'notifiche_email' | 'notifiche_dnd';
  argomento: 'eventi' | 'dnd';      // colonna di push_iscrizioni
  pushTitolo: string;
  pushTesto: string;
  pushUrl: string;                  // pagina del sito, relativa
  subject: string;
  etichetta: string;
  titolo: string;
  intro: string;
  righe: string[];
  testo: string;
  immagine: string | null;
  link: string;
  cta: string;
};

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Metodo non consentito' }, 405);

  const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY');
  const MAIL_FROM      = Deno.env.get('MAIL_FROM');
  const SITE_URL       = (Deno.env.get('SITE_URL') || '').replace(/\/$/, '');
  const VAPID_PUBLIC   = Deno.env.get('VAPID_PUBLIC_KEY');
  const VAPID_PRIVATE  = Deno.env.get('VAPID_PRIVATE_KEY');
  const EMAILJS = {
    service:  Deno.env.get('EMAILJS_SERVICE_ID'),
    template: Deno.env.get('EMAILJS_TEMPLATE_ID'),
    pubblica: Deno.env.get('EMAILJS_PUBLIC_KEY'),
    privata:  Deno.env.get('EMAILJS_PRIVATE_KEY'),
  };
  const resendAttivo  = !!(RESEND_API_KEY && MAIL_FROM);
  const emailjsAttivo = !!(EMAILJS.service && EMAILJS.template && EMAILJS.pubblica && EMAILJS.privata);
  const emailAttive = resendAttivo || emailjsAttivo;
  const pushAttive  = !!(VAPID_PUBLIC && VAPID_PRIVATE);
  if (!emailAttive && !pushAttive) {
    return json({ error: 'Notifiche non configurate (servono le chiavi EmailJS o Resend, e/o le chiavi VAPID)' }, 500);
  }
  if (pushAttive) {
    webpush.setVapidDetails(Deno.env.get('VAPID_SUBJECT') || SITE_URL || 'mailto:noreply@example.com', VAPID_PUBLIC!, VAPID_PRIVATE!);
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  );
  const db = admin.schema('semmen');

  // ── Chi chiama deve essere Editor o Admin ─────────────────────
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const { data: userData, error: userError } = await admin.auth.getUser(token);
  if (userError || !userData?.user) return json({ error: 'Non autenticato' }, 401);

  let body: {
    evento_id?: string; capitolo_id?: string; promemoria_campagna_id?: string;
    turno_campagna_id?: string; prova_push?: boolean;
  } = {};
  try { body = await req.json(); } catch { /* corpo non valido */ }

  // ── Notifiche push ────────────────────────────────────────────
  // argomento: solo i dispositivi che lo vogliono; soloUtenti: null = tutti
  async function inviaPush(argomento: 'eventi' | 'dnd' | null, soloUtenti: string[] | null, p: Push) {
    if (!pushAttive || (soloUtenti && !soloUtenti.length)) return 0;
    let q = db.from('push_iscrizioni').select('endpoint, p256dh, auth');
    if (argomento) q = q.eq(argomento, true);
    if (soloUtenti) q = q.in('user_id', soloUtenti);
    const { data: disp, error } = await q;
    if (error) { console.error('[push]', error.message); return 0; }
    const payload = JSON.stringify({
      titolo: p.titolo, testo: p.testo.slice(0, 300), url: p.url, tag: p.tag, immagine: p.immagine || undefined,
    });
    let ok = 0;
    const scaduti: string[] = [];
    await Promise.all((disp || []).map(async d => {
      try {
        await webpush.sendNotification({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload, { TTL: 60 * 60 * 24 });
        ok++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) scaduti.push(d.endpoint);
        else console.error('[push]', code, (err as Error).message);
      }
    }));
    if (scaduti.length) await db.from('push_iscrizioni').delete().in('endpoint', scaduti);
    return ok;
  }

  // Prova dalla pagina Account: solo i dispositivi di chi chiama
  if (body.prova_push) {
    if (!pushAttive) return json({ error: 'Notifiche push non configurate sul server' }, 500);
    const push = await inviaPush(null, [userData.user.id], {
      titolo: 'La Setta del Semmen', testo: 'Le notifiche funzionano: da ora i Grandi Maestri sanno dove trovarti.',
      url: 'account.html', tag: 'prova',
    });
    return json({ push });
  }

  // Editor/Admin possono tutto; il Master solo per la propria campagna
  const { data: caller, error: callerError } = await db.from('profiles').select('role').eq('id', userData.user.id).single();
  // Un errore qui è quasi sempre di permessi sullo schema (migrazione 019), non dell'utente
  if (callerError) return json({ error: `Database non raggiungibile dalla funzione: ${callerError.message}` }, 500);
  const editor = !!caller && ['admin', 'editor'].includes(caller.role);
  if (!editor) {
    let campagnaId: string | null = body.promemoria_campagna_id || body.turno_campagna_id || null;
    if (!campagnaId && body.capitolo_id) {
      const { data: k } = await db.from('dnd_capitoli').select('campagna_id').eq('id', body.capitolo_id).maybeSingle();
      campagnaId = k?.campagna_id || null;
    }
    const { data: camp } = campagnaId
      ? await db.from('dnd_campagne').select('master_id').eq('id', campagnaId).maybeSingle()
      : { data: null };
    if (!camp || camp.master_id !== userData.user.id) return json({ error: 'Permesso negato' }, 403);
  }

  const assoluta = (url: string | null) => !url ? null
    : /^https?:\/\//.test(url) ? url
    : SITE_URL ? `${SITE_URL}/${url.replace(/^\//, '')}` : null;

  // Prenota l'invio in modo atomico: solo la prima chiamata trova
  // notifica_inviata_at ancora vuoto, le altre non aggiornano nulla.
  const prenota = (tabella: string, id: string, colonne: string) => db
    .from(tabella)
    .update({ notifica_inviata_at: new Date().toISOString() })
    .eq('id', id)
    .is('notifica_inviata_at', null)
    .select(colonne)
    .maybeSingle();

  // "Tocca a te": solo push, ai giocatori del personaggio di turno
  if (body.turno_campagna_id) {
    const { data: ini } = await db.from('dnd_iniziativa')
      .select('attivo, round, turno, voci, dnd_campagne(titolo)').eq('campagna_id', body.turno_campagna_id).maybeSingle();
    if (!ini?.attivo) return json({ push: 0 });
    const ordine = ordinaVoci(Array.isArray(ini.voci) ? ini.voci : []);
    const voce = ordine[ini.turno];
    if (!voce?.personaggio_id) return json({ push: 0 });
    const { data: link } = await db.from('dnd_personaggio_utenti').select('user_id').eq('personaggio_id', voce.personaggio_id);
    const dopo = ordine[(ini.turno + 1) % ordine.length];
    const push = await inviaPush('dnd', (link || []).map((l: { user_id: string }) => l.user_id), {
      titolo: `⚔ Tocca a ${voce.nome || 'te'}!`,
      testo: `${(ini as any).dnd_campagne?.titolo || 'Combattimento'} · round ${ini.round}${dopo && dopo !== voce ? ` · dopo: ${dopo.nome}` : ''}`,
      url: `dnd.html#${body.turno_campagna_id}/tavolo`,
      tag: `turno-${body.turno_campagna_id}`,
    });
    return json({ push });
  }

  let c: Contenuto;
  let id: string;
  let soloUtenti: string[] | null = null;   // null = tutti gli iscritti con la preferenza attiva

  if (body.evento_id) {
    id = body.evento_id;
    const { data: e, error } = await prenota('eventi', id,
      'id, titolo, data, data_fine, ora_inizio, ora_fine, data_testo, durata, luogo, descrizione, immagine');
    if (error) return json({ error: error.message }, 500);
    if (!e) return json({ error: 'Evento inesistente o già notificato' }, 409);

    const quando = e.data_testo || [
      formatData(e.data) + (e.ora_inizio ? `, ${ora(e.ora_inizio)}` : ''),
      e.data_fine && e.data_fine !== e.data
        ? formatData(e.data_fine) + (e.ora_fine ? `, ${ora(e.ora_fine)}` : '')
        : (e.ora_fine ? ora(e.ora_fine) : ''),
    ].filter(Boolean).join(' → ');

    c = {
      tabella: 'eventi',
      preferenza: 'notifiche_email',
      argomento: 'eventi',
      pushTitolo: `📅 Nuovo evento: ${e.titolo}`,
      pushTesto: [quando, e.luogo].filter(Boolean).join(' · '),
      pushUrl: `dettaglio-evento.html#${e.id}`,
      subject: `Nuovo evento della Setta: ${e.titolo}`,
      etichetta: 'Calendario Sacro',
      titolo: e.titolo,
      intro: 'i Grandi Maestri hanno indetto un nuovo raduno.',
      righe: [`📅 ${quando}`, e.durata ? `⏱ ${e.durata}` : '', e.luogo ? `📍 ${e.luogo}` : ''].filter(Boolean),
      testo: e.descrizione || '',
      immagine: assoluta(e.immagine),
      link: SITE_URL ? `${SITE_URL}/e/${e.id}` : '',
      cta: "Vedi l'evento e candidati",
    };
  } else if (body.capitolo_id) {
    id = body.capitolo_id;
    const { data: k, error } = await prenota('dnd_capitoli', id,
      'id, titolo, sessione, data_gioco, contenuto, immagine, campagna_id, dnd_campagne(titolo)');
    if (error) return json({ error: error.message }, 500);
    if (!k) return json({ error: 'Capitolo inesistente o già notificato' }, 409);

    const campagna = (k as any).dnd_campagne?.titolo || 'la campagna';
    c = {
      tabella: 'dnd_capitoli',
      preferenza: 'notifiche_dnd',
      argomento: 'dnd',
      pushTitolo: `📜 ${campagna}: ${k.titolo}`,
      pushTesto: estratto(k.contenuto, 160) || 'Una nuova pagina della cronaca è stata scritta.',
      pushUrl: `dnd.html#${k.campagna_id}/cronaca/${k.id}`,
      subject: `Nuovo capitolo di ${campagna}: ${k.titolo}`,
      etichetta: `Le Cronache · ${campagna}`,
      titolo: k.titolo,
      intro: 'una nuova pagina della cronaca è stata scritta.',
      righe: [
        k.sessione != null ? `🎲 Sessione ${k.sessione}` : '',
        k.data_gioco ? `📅 Giocata il ${formatData(k.data_gioco)}` : '',
      ].filter(Boolean),
      testo: estratto(k.contenuto),
      immagine: assoluta(k.immagine),
      link: SITE_URL ? `${SITE_URL}/c/${k.id}` : '',
      cta: 'Leggi il capitolo',
    };
  } else if (body.promemoria_campagna_id) {
    id = body.promemoria_campagna_id;
    // Un promemoria per data di sessione: la prenotazione riesce solo se
    // per questa data non è ancora partito (e se la sessione è nel futuro)
    const { data: cur } = await db.from('dnd_campagne').select('prossima_sessione').eq('id', id).maybeSingle();
    if (!cur?.prossima_sessione || new Date(cur.prossima_sessione) <= new Date()) {
      return json({ error: 'Nessuna sessione futura in programma' }, 409);
    }
    const { data: s, error } = await db.from('dnd_campagne')
      .update({ promemoria_inviato_per: cur.prossima_sessione })
      .eq('id', id)
      .eq('prossima_sessione', cur.prossima_sessione)
      .or(`promemoria_inviato_per.is.null,promemoria_inviato_per.neq."${cur.prossima_sessione}"`)
      .select('id, titolo, immagine, master_id, prossima_sessione, sessione_luogo, sessione_note')
      .maybeSingle();
    if (error) return json({ error: error.message }, 500);
    if (!s) return json({ error: 'Promemoria già inviato per questa sessione' }, 409);

    // Destinatari: i giocatori collegati alle schede della campagna e il Master
    const { data: link } = await db.from('dnd_personaggio_utenti')
      .select('user_id, dnd_personaggi!inner(campagna_id)').eq('dnd_personaggi.campagna_id', id);
    soloUtenti = [...new Set([...(link || []).map((l: { user_id: string }) => l.user_id), s.master_id].filter(Boolean))];

    const d = new Date(s.prossima_sessione);
    const quando = d.toLocaleString('it-IT', {
      weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome',
    });
    c = {
      tabella: 'dnd_campagne',
      preferenza: 'notifiche_dnd',
      argomento: 'dnd',
      pushTitolo: `🎲 Si gioca: ${s.titolo}`,
      pushTesto: [quando, s.sessione_luogo].filter(Boolean).join(' · ') + ' — dì se ci sarai',
      pushUrl: `dnd.html#${s.id}`,
      subject: `Si gioca: ${s.titolo}, ${quando}`,
      etichetta: `Prossima sessione · ${s.titolo}`,
      titolo: s.titolo,
      intro: 'i dadi ti aspettano: ecco la prossima sessione.',
      righe: [`📅 ${quando}`, s.sessione_luogo ? `📍 ${s.sessione_luogo}` : ''].filter(Boolean),
      testo: s.sessione_note || '',
      immagine: assoluta(s.immagine),
      link: SITE_URL ? `${SITE_URL}/dnd.html#${s.id}` : '',
      cta: 'Dì se ci sarai',
    };
  } else {
    return json({ error: 'Serve evento_id, capitolo_id, promemoria_campagna_id, turno_campagna_id oppure prova_push' }, 400);
  }

  const libera = () => db.from(c.tabella)
    .update(c.tabella === 'dnd_campagne' ? { promemoria_inviato_per: null } : { notifica_inviata_at: null })
    .eq('id', id);

  const push = await inviaPush(c.argomento, soloUtenti, {
    titolo: c.pushTitolo, testo: c.pushTesto, url: c.pushUrl, tag: `${c.tabella}-${id}`, immagine: c.immagine,
  });

  // ── Email ─────────────────────────────────────────────────────
  if (!emailAttive) {
    if (push === 0) await libera();
    return json({ inviate: 0, push, email: 'non configurate' });
  }
  let query = db
    .from('profiles')
    .select('email, full_name, username')
    .eq(c.preferenza, true);
  if (soloUtenti) {
    if (!soloUtenti.length) return json({ inviate: 0, push });
    query = query.in('id', soloUtenti);
  }
  const { data: utenti, error: utentiError } = await query;
  if (utentiError) return json({ error: utentiError.message }, 500);

  const destinatari = (utenti || []).filter(u => u.email);
  if (destinatari.length === 0) return json({ inviate: 0, push });

  // ── Contenuto ─────────────────────────────────────────────────
  const html = (nome: string) => `
<div style="background:#080808;padding:32px 16px;font-family:Georgia,serif;color:#e4e0d4;">
  <div style="max-width:560px;margin:0 auto;background:#0f0f0f;border:1px solid #4a3a18;border-radius:6px;padding:32px;">
    <p style="font-family:'Courier New',monospace;font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#c9a84c;margin:0 0 8px;">${escapeHtml(c.etichetta)}</p>
    <h1 style="font-size:26px;margin:0 0 16px;color:#e4e0d4;">${escapeHtml(c.titolo)}</h1>
    <p style="margin:0 0 16px;color:#9a9488;">Salve ${escapeHtml(nome)}, ${escapeHtml(c.intro)}</p>
    ${c.immagine ? `<img src="${escapeHtml(c.immagine)}" alt="" style="width:100%;max-height:260px;object-fit:cover;border-radius:4px;margin-bottom:16px;">` : ''}
    ${c.righe.map(r => `<p style="margin:0 0 4px;">${escapeHtml(r)}</p>`).join('')}
    ${c.testo ? `<p style="margin:16px 0 0;line-height:1.6;color:#9a9488;">${escapeHtml(c.testo)}</p>` : ''}
    ${c.link ? `<p style="margin:24px 0 0;"><a href="${c.link}" style="display:inline-block;background:#c9a84c;color:#0a0a0a;text-decoration:none;padding:10px 20px;border-radius:4px;font-family:Arial,sans-serif;font-size:14px;">${escapeHtml(c.cta)}</a></p>` : ''}
    <p style="margin:32px 0 0;font-size:12px;color:#524e46;">
      Ricevi questa email perché sei registrato al sito della Setta del Semmen.
      ${SITE_URL ? `Puoi scegliere quali notifiche ricevere dalla pagina <a href="${SITE_URL}/account.html" style="color:#7a6228;">Account</a>.` : 'Puoi disattivarle dalla pagina Account del sito.'}
    </p>
  </div>
</div>`;

  const text = (nome: string) =>
    `Salve ${nome}, ${c.intro}\n\n${c.titolo}\n${c.righe.join('\n')}\n` +
    (c.testo ? `\n${c.testo}\n` : '') +
    (c.link ? `\n${c.cta}: ${c.link}\n` : '') +
    `\n—\nRicevi questa email perché sei registrato al sito della Setta del Semmen.` +
    (SITE_URL ? ` Scegli quali notifiche ricevere: ${SITE_URL}/account.html` : ' Puoi disattivarle dalla pagina Account.');

  // Per EmailJS: titolo, data e luogo stanno già nell'intestazione del modello
  const corpo = (nome: string) =>
    `Salve ${nome}, ${c.intro}\n` +
    (c.testo ? `\n${c.testo}\n` : '') +
    (c.link ? `\n${c.cta}: ${c.link}\n` : '') +
    `\n—\nRicevi questa email perché sei registrato al sito della Setta del Semmen.` +
    (SITE_URL ? ` Scegli quali notifiche ricevere: ${SITE_URL}/account.html` : ' Puoi disattivarle dalla pagina Account.');

  const messaggi = destinatari.map(u => {
    const nome = u.username || u.full_name || 'Fratello';
    return { to: u.email, subject: c.subject, html: html(nome), text: text(nome), corpo: corpo(nome) };
  });

  let inviate = 0;
  const errori: string[] = [];
  if (resendAttivo) {
    // Resend accetta al massimo 100 email per chiamata batch
    for (let i = 0; i < messaggi.length; i += 100) {
      const res = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(messaggi.slice(i, i + 100).map(m => ({ from: MAIL_FROM, to: [m.to], subject: m.subject, html: m.html, text: m.text }))),
      });
      if (res.ok) inviate += Math.min(100, messaggi.length - i);
      else errori.push(`${res.status}: ${await res.text()}`);
    }
  } else {
    // EmailJS: una email per chiamata, e al massimo circa una al secondo
    for (const [i, m] of messaggi.entries()) {
      if (i) await new Promise(r => setTimeout(r, 1100));
      const res = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          service_id: EMAILJS.service, template_id: EMAILJS.template,
          user_id: EMAILJS.pubblica, accessToken: EMAILJS.privata,
          // Campi del modello generico (modello-emailjs.html, accanto a questo file)
          template_params: {
            to_email: m.to, subject: m.subject,
            etichetta: c.etichetta, titolo: c.titolo, sottotitolo: c.righe.join(' · '),
            message: m.corpo, html: m.html,
          },
        }),
      });
      if (res.ok) inviate++;
      else {
        errori.push(`${res.status}: ${await res.text()}`);
        // Chiave sbagliata, API non abilitata o limite del piano: inutile continuare
        if ([400, 401, 403, 412, 426].includes(res.status)) break;
      }
    }
  }

  // Se non è partito niente (né email né push), si libera il contenuto
  // così si può riprovare
  if (inviate === 0 && push === 0) {
    await libera();
    return json({ error: `Invio non riuscito — ${errori.join(' | ')}` }, 502);
  }

  return json({ inviate, totale: messaggi.length, push, errori });
});
