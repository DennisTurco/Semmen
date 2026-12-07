# Semmen

## Sviluppo locale

1. Copia `.env.local` (già gitignored) e compila i valori (Supabase, EmailJS).

2. Genera `js/config.js` dal template:

   ```sh
   node scripts/build-config.js
   ```

3. Avvia un server statico locale:

   ```sh
   npx serve .
   ```

`js/config.js` è generato e non è tracciato da git — va rilanciato lo script ogni volta che cambi `.env.local` o `js/config.template.js`.

## Deploy

Il sito lo pubblica **solo GitHub Actions** (`.github/workflows/deploy.yml`): genera `js/config.js` dai secrets, fa le prove e poi carica tutto su Vercel. I deploy automatici di Vercel da git sono spenti (`"git": { "deploymentEnabled": false }` in `vercel.json`): partirebbero dal repository, dove `js/config.js` non c'è, e il sito online non si collegherebbe più a Supabase. Se GitHub Actions è fermo, il sito resta all'ultima versione buona; per ripubblicare a mano: Actions → "Deploy to Vercel" → Run workflow.

## Supabase Auth — URL di redirect

I link nelle email (conferma registrazione, reset password) puntano all'URL da cui l'utente ha fatto la richiesta (`location.origin`), ma Supabase li accetta solo se sono nella sua lista; altrimenti ripiega sulla **Site URL**. In Supabase → Authentication → URL Configuration:

- **Site URL**: l'URL di produzione (es. `https://<utente>.github.io/Semmen/`), non `http://localhost:3000`.
- **Redirect URLs**: aggiungi `https://<dominio-produzione>/**` e, per lo sviluppo, `http://localhost:3000/**`.

## Ruoli utente

Il `role` (tabella `semmen.profiles`) determina i **permessi**. È diverso dal **Grado** (Adepto, Arconte, ecc.), che è solo narrativo/di visualizzazione e non dà accesso a nulla — lo assegna l'Admin dal Pannello ed è usato solo per la pagina wiki "Gerarchia Interna" e per i Discepoli.

### `utente` (default alla registrazione)

- Può: navigare il sito, modificare il proprio profilo (nome, username, password), presentare la candidatura alla Setta (una volta inviata, passa automaticamente a grado "Candidato", visibile all'Admin).
- Non può: vedere le pagine wiki riservate, candidarsi a partecipare agli eventi, accedere al Pannello.

### `compagno`

- Può: tutto quello che può un `utente`, più: vedere le pagine wiki riservate (storia, meme, gerarchia interna), candidarsi agli eventi (`event_partecipazioni`) e ritirare la propria candidatura.
- Non può: accedere al Pannello, modificare contenuti (eventi, discepoli, gradi) o gestire altri utenti.

### `editor`

- Può: tutto quello che può un `compagno`, più: accedere al Pannello e gestire i **contenuti** — creare/modificare/eliminare Eventi, Discepoli e Gradi; scrivere, creare ed eliminare le pagine dell'Archivio direttamente da `wiki.html` (pulsanti **Modifica** / **Nuova pagina**, con cronologia delle versioni); vedere quanti si sono candidati a ogni evento; collegare un Discepolo a un account tramite un elenco minimale di utenti (solo id + nome mostrato, non l'intero profilo).
- Non può: vedere la tab Utenti del Pannello, cambiare ruolo o grado di un utente (bloccato anche lato database, non solo nella UI).

### `admin`

- Può: tutto quello che può un `editor`, più: vedere tutti gli utenti registrati (email, username, data di registrazione) e cambiarne **ruolo** e **grado** dalla tab Utenti del Pannello. È l'unico ruolo che può promuovere altri utenti (incluso a `admin`).
- Il primo Admin va impostato manualmente via SQL Editor (vedi `supabase/schema.sql`); da lì in poi tutti i cambi di ruolo/grado si fanno dal Pannello.

## Notifiche email (Edge Function)

Il sito manda una email a tutti gli utenti registrati quando:

- un Editor/Admin crea un **evento** dal Pannello (casella "Avvisa via email", attiva di default);
- esce un nuovo **capitolo** delle Cronache di D&D (stessa casella nel modulo del capitolo).

Le email partono dalla Edge Function `supabase/functions/semmen-notifica` con **EmailJS** (lo stesso account di candidature e shop), una per destinatario e circa una al secondo. In alternativa si può usare [Resend](https://resend.com) (`RESEND_API_KEY` + `MAIL_FROM`), che ha limiti più alti ma richiede un dominio verificato. Ogni contenuto viene notificato una volta sola; ognuno sceglie cosa ricevere dalla pagina Account.

Setup una tantum (EmailJS):

1. Esegui le migrazioni `012` e `015` nel SQL Editor.
2. Su EmailJS:
   - Account → Security: attiva **"Allow EmailJS API for non-browser applications"** (la funzione gira sul server di Supabase);
   - nel modello: **To Email** = `{{to_email}}`, **Subject** = `{{subject}}`, contenuto `{{message}}` (testo semplice). Lo stesso modello va bene per candidature e shop, che passano già questi campi;
   - Account → API keys: copia la chiave pubblica e la **chiave privata**.
3. Imposta i secrets (la chiave privata solo qui, mai nel sito) e pubblica la funzione:

   ```sh
   npx supabase login
   npx supabase secrets set --project-ref <ref> EMAILJS_SERVICE_ID=service_xxx EMAILJS_TEMPLATE_ID=template_xxx EMAILJS_PUBLIC_KEY=xxx EMAILJS_PRIVATE_KEY=xxx SITE_URL=https://tuo-sito.vercel.app
   npx supabase functions deploy semmen-notifica --project-ref <ref>
   ```

Dopo il primo deploy a mano, le funzioni si ripubblicano da sole: `.github/workflows/supabase-functions.yml` le pubblica a ogni push su `master` che tocca `supabase/functions/` (o a mano da Actions → "Deploy Supabase Edge Functions" → Run workflow). Serve una volta sola, su GitHub in Settings → Secrets and variables → Actions:

- secret `SUPABASE_ACCESS_TOKEN`: un token personale da <https://supabase.com/dashboard/account/tokens>;
- variabile `SUPABASE_PROJECT_REF`: il ref del progetto (quello nell'indirizzo `https://<ref>.supabase.co`).

I secrets delle funzioni (EmailJS, VAPID…) restano su Supabase e il deploy automatico non li tocca.

Attenzione al limite mensile del piano gratuito di EmailJS: ogni notifica consuma un'email per iscritto. Le notifiche sul telefono non hanno limiti.

Finché la funzione non è pubblicata, eventi e capitoli si salvano comunque e il sito avvisa che le email non sono partite.

## Notifiche sul telefono (Web Push)

Oltre alle email, la stessa funzione `semmen-notifica` manda una notifica ai dispositivi iscritti: nuovo evento, nuovo capitolo, promemoria della sessione D&D e "Tocca a te!" quando il Master passa il turno nel tracker dell'iniziativa. Ognuno si iscrive dalla pagina **Account → Notifiche → Sul telefono**, un dispositivo alla volta, e sceglie gli argomenti (eventi / D&D). Su iPhone funziona solo dall'app installata nella schermata Home (iOS 16.4 o successivo).

Setup una tantum:

1. Esegui la migrazione `018` nel SQL Editor.
2. Genera le chiavi VAPID (una volta sola, non cambiarle: invaliderebbero le iscrizioni):

   ```sh
   npx web-push generate-vapid-keys
   ```

3. La chiave **privata** va solo nei secrets della funzione; poi ripubblicala:

   ```sh
   supabase secrets set VAPID_PUBLIC_KEY=... VAPID_PRIVATE_KEY=... VAPID_SUBJECT=mailto:tuo@indirizzo.it
   supabase functions deploy semmen-notifica
   ```

4. La chiave **pubblica** va anche al sito: su GitHub, Settings → Secrets and variables → Actions → **Variables**, crea `VAPID_PUBLIC_KEY` (in locale: `VAPID_PUBLIC_KEY=...` in `.env.local`).

Basta una delle due parti: senza Resend partono solo le notifiche, senza VAPID solo le email. Dalla pagina Account c'è il pulsante "Manda una prova".

## Calendario

- Ogni evento e ogni sessione D&D ha due pulsanti: **Calendar** (Google Calendar) e **iCal** (file `.ics` per iPhone, Outlook e gli altri calendari).
- **Iscriviti al calendario** (pagina Eventi) aggiunge un calendario che si aggiorna da solo con eventi e sessioni: `https://<sito>/calendario.ics`, generato da `api/calendario.js`. Con `?campagna=<id>` (pulsante "Iscriviti" nella sessione D&D) contiene solo le sessioni di quella campagna. Contiene solo ciò che vede un visitatore non registrato.

## Prove automatiche

Prima di ogni deploy GitHub Actions controlla la sintassi del JavaScript e prova il database: `tests/db` esegue `supabase/schema.sql` su un Postgres vero dentro Node ([PGlite](https://pglite.dev)) e verifica permessi e funzioni come li vedono Admin, Editor, Master, giocatore, estraneo e visitatore. Se una prova fallisce il sito online resta com'era. Le prove girano anche su ogni pull request. In locale:

```sh
cd tests/db && npm ci && npm test
```

Quando aggiungi una migrazione, appendila anche a `supabase/schema.sql` e aggiungi il file a `RIESEGUI` in `tests/db/db.test.mjs` (controlla che si possa rieseguire).

## Sicurezza del browser (CSP)

`vercel.json` manda a ogni pagina una Content-Security-Policy: il browser esegue solo gli script del sito e quelli dei CDN usati (jsDelivr, cdnjs) e si collega solo a Supabase, EmailJS e ai CDN. Così un testo malevolo finito per errore nell'HTML non può far girare codice. Conseguenze pratiche:

- niente `<script>` scritti dentro le pagine né `onclick="..."`: il codice va in un file `.js` (quelli delle singole pagine stanno in `js/pagine/`);
- una nuova libreria da un altro CDN, o un Supabase su dominio personalizzato (non `*.supabase.co`), va aggiunta alla policy in `vercel.json`.

## App installabile (PWA)

Il sito si installa sul telefono come un'app (`manifest.webmanifest`, `sw.js`, icone in `img/app/`). A ogni deploy la versione del service worker diventa quella del commit, così le app installate buttano da sole la cache vecchia. Su Android/Chrome compare un invito "Installa"; su iPhone le istruzioni per "Aggiungi a Home". Il service worker scarica sempre dalla rete pagine, CSS e JS (dopo un deploy si vede subito la versione nuova) e usa la cache solo offline (`offline.html`). Le chiamate a Supabase non passano mai dalla cache. Per svuotare le cache dei telefoni dopo cambi importanti, aumenta `VERSIONE` in `sw.js`.

## Anteprime dei link su WhatsApp

Tutte le pagine hanno i tag Open Graph con la copertina `img/app/og-cover.jpg`. Eventi, capitoli, schede e profili si condividono con link brevi che mostrano titolo, descrizione e immagine propri:

| Link | Contenuto |
|---|---|
| `/e/<id>` | evento |
| `/c/<id>` | capitolo della cronaca |
| `/s/<id>` | scheda personaggio |
| `/p/<id>` | profilo di un membro |

Li gestisce la funzione Vercel `api/anteprima.js` (rewrite in `vercel.json`), che legge Supabase con la chiave pubblica e poi rimanda alla pagina vera. Per funzionare in produzione:

1. Aggiungi la variabile del repository **`SITE_URL`** (GitHub → Settings → Secrets and variables → Actions → Variables), es. `https://semmen.vercel.app`. Serve a rendere assolute le immagini delle anteprime.
2. Nient'altro: `scripts/build-config.js` scrive `api/_config.js` con URL e chiave pubblica di Supabase durante il deploy.

In locale (`npx serve .`) i link brevi non esistono: i pulsanti "Condividi" usano il link normale alla pagina.

## Profilo pubblico

`profilo.html?id=<utente>` mostra grado, punti, data di ingresso, chi lo ha invitato, personaggi D&D e (solo ai Compagni+) gli eventi a cui ha partecipato. Niente email né dati privati. Ci si arriva dal menu account (voce "Profilo"), dai nomi in Discepoli, classifica, partecipanti agli eventi e schede D&D.

## D&D

`dnd.html` raccoglie le campagne di D&D. Sotto la copertina c'è il riquadro della **prossima sessione** (data, luogo, conto alla rovescia, presenze "Ci sono / Forse / Non ci sono", Google Calendar e condivisione su WhatsApp). Poi le sezioni, ognuna con un link diretto `dnd.html#<campagna>/<sezione>`:

- **Compagnia**: le schede dei giocatori (`dnd-scheda.html#<id>`), con caratteristiche, abilità, combattimento, incantesimi (trucchetti, slot, CD e bonus calcolati), monete e testi. Clic su caratteristiche, tiri salvezza e abilità = tiro di d20. **Stampa scheda** produce una versione A4 su due pagine con caselle ampie e righe vuote per scrivere a penna durante la partita.
- **Cronaca**: il racconto a capitoli, con immagini nel testo (a destra, a sinistra, a tutta larghezza, con didascalia) e una galleria per capitolo.
- **Cronologia**: la linea del tempo del mondo di gioco, divisa per epoche.
- **Mappa**: grafo visto dall'alto con luoghi (icona, colore, immagine, descrizione) e percorsi con la distanza.
- **Personaggi**: i personaggi secondari incontrati.
- **Bestiario**: i nemici, con blocco statistiche in stile 5e.
- **Tesoro**: la borsa comune (monete, incassa/spendi) e l'inventario con chi porta cosa.

**Collegamenti:** in qualunque testo, `[[Nome]]` (o `[[Nome|testo]]`) diventa un link alla voce con quel nome: scheda, personaggio incontrato, creatura, luogo, capitolo o avvenimento. L'editor dei capitoli ha il menu "Collega a…". Ogni capitolo mostra "In questo capitolo" (chi e cosa vi compare), e personaggi, creature, luoghi e schede mostrano "Compare nella cronaca".

**Permessi:** tutti possono leggere. Editor e Admin modificano tutto dalla pagina. I giocatori collegati a una scheda possono aggiornarla da soli (anche se hanno ancora il ruolo "utente"), e chi gioca nella campagna può aggiornare il tesoro comune. Luoghi, percorsi, personaggi, creature e avvenimenti si possono segnare come **nascosti**: li vedono solo Editor e Admin finché il Master non li rivela.

Tabelle `semmen.dnd_*` e bucket `dnd-immagini`: migrazioni da `012` a `015` in `supabase/migrations/`.
