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

Le email partono dalla Edge Function `supabase/functions/semmen-notifica` tramite [Resend](https://resend.com), una per destinatario. Ogni contenuto viene notificato una sola volta. Dalla pagina Account ognuno sceglie cosa ricevere (eventi, capitoli D&D, entrambi o niente).

Setup una tantum:

1. Esegui le migrazioni `012` e `015` nel SQL Editor.
2. Crea un account Resend, verifica il dominio mittente e genera una API key.
3. Imposta i secrets e pubblica la funzione:

   ```sh
   supabase secrets set RESEND_API_KEY=re_xxx MAIL_FROM="La Setta del Semmen <eventi@tuodominio.it>" SITE_URL=https://tuo-sito.vercel.app
   supabase functions deploy semmen-notifica
   ```

Finché la funzione non è pubblicata, eventi e capitoli si salvano comunque e il sito avvisa che le email non sono partite.

## App installabile (PWA)

Il sito si installa sul telefono come un'app (`manifest.webmanifest`, `sw.js`, icone in `img/app/`). Su Android/Chrome compare un invito "Installa"; su iPhone le istruzioni per "Aggiungi a Home". Il service worker scarica sempre dalla rete pagine, CSS e JS (dopo un deploy si vede subito la versione nuova) e usa la cache solo offline (`offline.html`). Le chiamate a Supabase non passano mai dalla cache. Per svuotare le cache dei telefoni dopo cambi importanti, aumenta `VERSIONE` in `sw.js`.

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
