// ============================================================
// Edge Function — semmen-notifica
// ============================================================
// Manda una email a tutti gli utenti registrati quando:
//   - viene creato un nuovo evento   → body { "evento_id": "..." }   (Pannello)
//   - esce un nuovo capitolo D&D     → body { "capitolo_id": "..." } (dnd.html)
// La chiama il sito subito dopo il salvataggio, con il token
// dell'Editor/Admin che ha creato il contenuto.
//
// Le email partono una per destinatario (nessuno vede gli indirizzi
// degli altri) tramite Resend (https://resend.com). Ogni contenuto
// viene notificato UNA volta sola (colonna notifica_inviata_at).
// Ogni utente sceglie dalla pagina Account cosa ricevere:
//   profiles.notifiche_email (eventi), profiles.notifiche_dnd (cronaca D&D).
//
// Secrets da impostare (Supabase → Edge Functions → Secrets, oppure
// `supabase secrets set NOME=valore`):
//   RESEND_API_KEY  chiave API di Resend
//   MAIL_FROM       mittente verificato su Resend, es. "La Setta del Semmen <eventi@tuodominio.it>"
//   SITE_URL        URL pubblico del sito, es. "https://semmen.vercel.app"
// SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY sono già forniti da Supabase.
//
// Deploy:  supabase functions deploy semmen-notifica
// ============================================================

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4';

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

type Contenuto = {
  tabella: 'eventi' | 'dnd_capitoli';
  preferenza: 'notifiche_email' | 'notifiche_dnd';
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
  if (!RESEND_API_KEY || !MAIL_FROM) {
    return json({ error: 'Invio email non configurato (RESEND_API_KEY / MAIL_FROM mancanti)' }, 500);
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

  const { data: caller } = await db.from('profiles').select('role').eq('id', userData.user.id).single();
  if (!caller || !['admin', 'editor'].includes(caller.role)) {
    return json({ error: 'Permesso negato' }, 403);
  }

  let body: { evento_id?: string; capitolo_id?: string } = {};
  try { body = await req.json(); } catch { /* corpo non valido */ }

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

  let c: Contenuto;
  let id: string;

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
  } else {
    return json({ error: 'Serve evento_id oppure capitolo_id' }, 400);
  }

  // ── Destinatari ───────────────────────────────────────────────
  const { data: utenti, error: utentiError } = await db
    .from('profiles')
    .select('email, full_name, username')
    .eq(c.preferenza, true);
  if (utentiError) return json({ error: utentiError.message }, 500);

  const destinatari = (utenti || []).filter(u => u.email);
  if (destinatari.length === 0) return json({ inviate: 0 });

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
    (c.link ? `\n${c.cta}: ${c.link}\n` : '');

  const messaggi = destinatari.map(u => {
    const nome = u.username || u.full_name || 'Fratello';
    return { from: MAIL_FROM, to: [u.email], subject: c.subject, html: html(nome), text: text(nome) };
  });

  // Resend accetta al massimo 100 email per chiamata batch
  let inviate = 0;
  const errori: string[] = [];
  for (let i = 0; i < messaggi.length; i += 100) {
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(messaggi.slice(i, i + 100)),
    });
    if (res.ok) inviate += Math.min(100, messaggi.length - i);
    else errori.push(`${res.status}: ${await res.text()}`);
  }

  // Se non è partito niente, si libera il contenuto così si può riprovare
  if (inviate === 0) {
    await db.from(c.tabella).update({ notifica_inviata_at: null }).eq('id', id);
    return json({ error: `Invio non riuscito — ${errori.join(' | ')}` }, 502);
  }

  return json({ inviate, totale: messaggi.length, errori });
});
