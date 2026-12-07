// ============================================================
// Prove del database: esegue supabase/schema.sql su un Postgres vero
// (PGlite, gira dentro Node senza Docker) e controlla permessi e
// funzioni come li vedrebbero i vari utenti del sito.
//
//   cd tests/db && npm ci && npm test
//
// Le ultime migrazioni vengono rieseguite per controllare che si
// possano lanciare due volte senza errori. Gira anche su GitHub prima
// di ogni deploy (.github/workflows/deploy.yml).
// ============================================================
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RIESEGUI = ['017_dnd_master_tavolo.sql', '018_push_e_iniziativa.sql', '019_service_role.sql'];
const db = new PGlite({ extensions: { pgcrypto } });

await db.exec(`
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated; grant all on storage.objects to authenticated;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select string_to_array(name, '/') $$;
  create publication supabase_realtime;
`);
const run = async (nome, sql) => {
  try { await db.exec(sql); console.log('OK  ', nome); }
  catch (e) { console.log('ERR ', nome, '→', e.message); process.exit(1); }
};
await run('schema.sql', fs.readFileSync(`${R}/supabase/schema.sql`, 'utf8'));
for (const m of RIESEGUI) await run(`${m} (di nuovo)`, fs.readFileSync(`${R}/supabase/migrations/${m}`, 'utf8'));

// Utenti: admin, editor, master (utente), giocatore (utente), estraneo (compagno)
const U = { A: '00000000-0000-0000-0000-00000000000a', E: '00000000-0000-0000-0000-00000000000e', M: '00000000-0000-0000-0000-00000000000b',
            P: '00000000-0000-0000-0000-00000000000c', O: '00000000-0000-0000-0000-00000000000d' };
for (const [k, id] of Object.entries(U)) {
  await db.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [id, `${k}@x.it`]);
  await db.query(`insert into semmen.profiles (id, email, username) values ($1, $2, $3) on conflict (id) do update set username = excluded.username`, [id, `${k}@x.it`, `gioc${k.toLowerCase()}`]);
}
await db.exec(`update semmen.profiles set role = (case username when 'gioca' then 'admin' when 'gioce' then 'editor' when 'giocd' then 'compagno' else 'utente' end)::semmen.user_role`);
const C = '11111111-1111-1111-1111-111111111111', PG = '22222222-2222-2222-2222-222222222222';
await db.query(`insert into semmen.dnd_campagne (id, titolo, master_id) values ($1, 'Prova', $2)`, [C, U.M]);
await db.query(`insert into semmen.dnd_personaggi (id, campagna_id, nome) values ($1, $2, 'Vladimir')`, [PG, C]);
await db.query(`insert into semmen.dnd_personaggio_utenti values ($1, $2)`, [PG, U.P]);

let fallite = 0;
async function come(chi, sql, params = []) {
  await db.exec(`reset role; select set_config('test.uid', '${U[chi] || ''}', false); set role ${chi ? 'authenticated' : 'anon'};`);
  try { return { rows: (await db.query(sql, params)).rows }; }
  catch (e) { return { error: e.message }; }
  finally { await db.exec('reset role'); }
}
function atteso(nome, ok, extra = '') { console.log(ok ? 'PASS' : 'FAIL', nome, ok ? '' : extra); if (!ok) fallite++; }

// 1) Master
let r = await come('M', `insert into semmen.dnd_capitoli (campagna_id, titolo) values ($1, 'Cap 1') returning id`, [C]);
atteso('il Master (grado utente) scrive un capitolo', !r.error, r.error);
r = await come('O', `insert into semmen.dnd_capitoli (campagna_id, titolo) values ($1, 'Nope') returning id`, [C]);
atteso('un estraneo non scrive capitoli', !!r.error);
r = await come('M', `update semmen.dnd_campagne set prossima_sessione = now() + interval '3 days' where id = $1 returning id`, [C]);
atteso('il Master fissa la sessione', r.rows?.length === 1, r.error);
r = await come('M', `delete from semmen.dnd_campagne where id = $1 returning id`, [C]);
atteso('il Master non elimina la campagna', !r.error && r.rows.length === 0, r.error);
await db.query(`insert into semmen.dnd_compendio (campagna_id, tipo, nome, nascosto) values ($1, 'nemico', 'Drago segreto', true)`, [C]);
for (const [chi, vede] of [['M', 1], ['A', 1], ['E', 0], ['P', 0], [null, 0]]) {
  r = await come(chi, `select id from semmen.dnd_compendio where campagna_id = $1`, [C]);
  atteso(`voce nascosta: ${chi || 'anonimo'} ${vede ? 'la vede' : 'non la vede'}`, r.rows?.length === vede, JSON.stringify(r));
}
r = await come('M', `select * from semmen.directory_utenti()`);
atteso('il Master ha l\'elenco utenti senza email', r.rows?.length === 5 && !r.rows.some(x => /@/.test(x.display_name)), JSON.stringify(r));
r = await come('P', `select * from semmen.directory_utenti()`);
atteso('un giocatore non ha l\'elenco utenti', !!r.error);
r = await come('M', `insert into semmen.dnd_personaggio_utenti values ($1, $2) returning *`, [PG, U.A]);
atteso('il Master collega un giocatore', !r.error, r.error);
r = await come('P', `update semmen.dnd_personaggi set campagna_id = gen_random_uuid(), pf_attuali = 5 where id = $1 returning campagna_id, pf_attuali`, [PG]);
atteso('il giocatore aggiorna i PF ma non sposta la scheda', r.rows?.[0]?.campagna_id === C && r.rows[0].pf_attuali === 5, JSON.stringify(r));

// 2) Tesoro
r = await come('P', `select mo from semmen.dnd_tesoro_movimento($1, 'mo', 10)`, [C]);
atteso('il giocatore incassa 10 mo', r.rows?.[0]?.mo === 10, JSON.stringify(r));
r = await come('P', `select mo from semmen.dnd_tesoro_movimento($1, 'mo', -15)`, [C]);
atteso('non si spende più di quanto c\'è', /abbastanza/.test(r.error || ''), JSON.stringify(r));
r = await come('P', `select mo from semmen.dnd_tesoro_movimento($1, 'mo; drop table x', 1)`, [C]);
atteso('moneta non valida rifiutata', /non valida/.test(r.error || ''), JSON.stringify(r));
r = await come('O', `select mo from semmen.dnd_tesoro_movimento($1, 'mo', 5)`, [C]);
atteso('un estraneo non tocca il tesoro', /Permesso/.test(r.error || ''), JSON.stringify(r));
r = await come('P', `update semmen.dnd_tesoro set mo = 9999 where campagna_id = $1 returning mo`, [C]);
atteso('niente scrittura diretta sulla borsa', !!r.error || r.rows.length === 0, JSON.stringify(r));
r = await come('M', `select mo, note from semmen.dnd_tesoro_correggi($1, 0, 0, 0, 25, 1, 'nota')`, [C]);
atteso('il Master corregge la borsa', r.rows?.[0]?.mo === 25, JSON.stringify(r));
r = await come('P', `insert into semmen.dnd_inventario (campagna_id, nome, portatore_id) values ($1, 'Spada +1', $2) returning id`, [C, PG]);
atteso('il giocatore aggiunge un oggetto', !r.error, r.error);
await come('P', `update semmen.dnd_inventario set portatore_id = null, quantita = 2 where nome = 'Spada +1'`);
r = await come(null, `select descrizione, user_id from semmen.dnd_tesoro_movimenti order by created_at`);
console.log('     storico:', r.rows?.map(x => x.descrizione).join(' | '));
atteso('storico completo (5 voci)', r.rows?.length === 5, JSON.stringify(r));
r = await come('P', `select semmen.dnd_compendio_abbattuto(id, 1) as n from semmen.dnd_compendio limit 1`);
atteso('abbattuto: il giocatore non vede la voce nascosta, quindi nessuna riga', !r.error && r.rows.length === 0, JSON.stringify(r));
const drago = (await db.query(`select id from semmen.dnd_compendio`)).rows[0].id;
r = await come('P', `select semmen.dnd_compendio_abbattuto($1, 1) as n`, [drago]);
atteso('abbattuto +1 dal giocatore', r.rows?.[0]?.n === 1, JSON.stringify(r));

// 3) Note private
r = await come('P', `insert into semmen.dnd_note_private (campagna_id, personaggio_id, visibilita, testo) values ($1, $2, 'giocatore', 'segreto mio') returning id`, [C, PG]);
atteso('il giocatore scrive la sua nota', !r.error, r.error);
r = await come('M', `insert into semmen.dnd_note_private (campagna_id, personaggio_id, visibilita, testo) values ($1, $2, 'master', 'trama') returning id`, [C, PG]);
atteso('il Master scrive l\'appunto sulla scheda', !r.error, r.error);
r = await come('M', `insert into semmen.dnd_note_private (campagna_id, visibilita, testo) values ($1, 'master', 'taccuino') returning id`, [C]);
atteso('il Master scrive il taccuino', !r.error, r.error);
r = await come('M', `insert into semmen.dnd_note_private (campagna_id, visibilita, testo) values ($1, 'master', 'doppio') returning id`, [C]);
atteso('un solo taccuino per campagna', !!r.error);
r = await come('M', `select visibilita from semmen.dnd_note_private order by visibilita`);
atteso('il Master non legge la nota del giocatore', r.rows?.every(x => x.visibilita === 'master') && r.rows.length === 2, JSON.stringify(r));
r = await come('P', `select visibilita from semmen.dnd_note_private`);
atteso('il giocatore legge solo la sua', r.rows?.length === 1 && r.rows[0].visibilita === 'giocatore', JSON.stringify(r));
r = await come('E', `select visibilita from semmen.dnd_note_private`);
atteso('un Editor non legge gli appunti di una campagna con Master', r.rows?.length === 0, JSON.stringify(r));
r = await come('P', `insert into semmen.dnd_note_private (campagna_id, personaggio_id, visibilita) values (gen_random_uuid(), $1, 'giocatore')`, [PG]);
atteso('nota con campagna sbagliata rifiutata', !!r.error);

// 4) Sessioni
r = await come(null, `select count(*)::int n from semmen.dnd_sessioni`);
atteso('sessione fissata nello storico', r.rows?.[0]?.n === 1, JSON.stringify(r));
await come('M', `update semmen.dnd_campagne set prossima_sessione = now() + interval '5 days' where id = $1`, [C]);
r = await come(null, `select count(*)::int n from semmen.dnd_sessioni`);
atteso('sessione spostata: la data vecchia sparisce', r.rows?.[0]?.n === 1, JSON.stringify(r));
await db.query(`update semmen.dnd_campagne set prossima_sessione = now() - interval '1 day' where id = $1`, [C]);
await come('M', `update semmen.dnd_campagne set prossima_sessione = now() + interval '7 days' where id = $1`, [C]);
r = await come(null, `select count(*)::int n from semmen.dnd_sessioni`);
atteso('sessione giocata resta nello storico', r.rows?.[0]?.n === 2, JSON.stringify(r));
r = await come('P', `insert into semmen.dnd_presenze (campagna_id, user_id, sessione, risposta) select id, $2, prossima_sessione, 'si' from semmen.dnd_campagne where id = $1 returning risposta`, [C, U.P]);
atteso('il giocatore "utente" risponde alla sessione', !r.error && r.rows.length === 1, JSON.stringify(r));

// 5) Tavolo
r = await come('P', `insert into semmen.dnd_tiri (campagna_id, etichetta, totale) values ($1, 'd20', 14) returning user_id`, [C]);
atteso('il giocatore registra un tiro', r.rows?.[0]?.user_id === U.P, JSON.stringify(r));
r = await come('O', `insert into semmen.dnd_tiri (campagna_id, etichetta, totale) values ($1, 'd20', 3)`, [C]);
atteso('un estraneo non registra tiri', !!r.error);
r = await come('M', `insert into semmen.dnd_tiri (campagna_id, etichetta, totale, segreto) values ($1, 'Percezione', 18, true)`, [C]);
r = await come('P', `select count(*)::int n from semmen.dnd_tiri`);
atteso('il tiro segreto del Master non si vede', r.rows?.[0]?.n === 1, JSON.stringify(r));
r = await come('M', `insert into semmen.dnd_iniziativa (campagna_id, attivo, voci) values ($1, true, '[{"id":"a","nome":"Goblin","valore":12}]') returning attivo`, [C]);
atteso('il Master avvia l\'iniziativa', !r.error, r.error);
r = await come('P', `update semmen.dnd_iniziativa set round = 9 returning round`);
atteso('il giocatore non modifica l\'iniziativa', !r.error && r.rows.length === 0, JSON.stringify(r));
await db.query(`insert into semmen.dnd_cronologia (campagna_id, titolo, ordine) values ($1, 'A', 10), ($1, 'B', 20)`, [C]);
const ids = (await db.query(`select id from semmen.dnd_cronologia order by ordine desc`)).rows.map(x => x.id);
r = await come('M', `select semmen.dnd_cronologia_riordina($1, $2::uuid[])`, [C, ids]);
r = await come(null, `select titolo from semmen.dnd_cronologia order by ordine`);
atteso('cronologia riordinata in un colpo', r.rows?.map(x => x.titolo).join('') === 'BA', JSON.stringify(r));
r = await come(null, `select tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1`);
atteso('tempo reale attivo su iniziativa e tiri', r.rows?.length === 2, JSON.stringify(r));


// 6) Iniziativa dalla scheda (018)
r = await come('P', `select semmen.dnd_iniziativa_tiro($1, 15)`, [PG]);
atteso('a combattimento iniziato il giocatore non entra da solo', /già iniziato/.test(r.error || ''), JSON.stringify(r));
await come('M', `update semmen.dnd_iniziativa set attivo = false where campagna_id = $1`, [C]);
r = await come('P', `select semmen.dnd_iniziativa_tiro($1, 15) as voci`, [PG]);
atteso('il giocatore aggiunge il suo tiro', r.rows?.[0]?.voci?.length === 2 && r.rows[0].voci[1].valore === 15, JSON.stringify(r));
r = await come('P', `select semmen.dnd_iniziativa_tiro($1, 7) as voci`, [PG]);
atteso('un secondo tiro aggiorna la stessa voce', r.rows?.[0]?.voci?.length === 2 && r.rows[0].voci[1].valore === 7, JSON.stringify(r));
r = await come('O', `select semmen.dnd_iniziativa_tiro($1, 20)`, [PG]);
atteso('un estraneo non tira per un personaggio altrui', /Non giochi/.test(r.error || ''), JSON.stringify(r));
r = await come('P', `select semmen.dnd_iniziativa_tiro($1, 999)`, [PG]);
atteso('valore assurdo rifiutato', /non valido/.test(r.error || ''), JSON.stringify(r));

// 7) Notifiche push (018)
const EP = 'https://push.example.com/abc';
r = await come('P', `select semmen.push_registra($1, 'chiave', 'segreto', true, false, 'Android')`, [EP]);
atteso('il giocatore registra il telefono', !r.error, r.error);
r = await come('P', `select dnd, dispositivo from semmen.push_iscrizioni`);
atteso('vede il proprio dispositivo', r.rows?.length === 1 && r.rows[0].dnd === false, JSON.stringify(r));
r = await come('M', `select * from semmen.push_iscrizioni`);
atteso('un altro utente non vede i dispositivi altrui', r.rows?.length === 0, JSON.stringify(r));
r = await come('M', `insert into semmen.push_iscrizioni (endpoint, user_id, p256dh, auth) values ('https://x', $1, 'a', 'b')`, [U.P]);
atteso('niente iscrizioni dirette a nome di altri', !!r.error);
r = await come('M', `select semmen.push_registra($1, 'chiave2', 'segreto2')`, [EP]);
r = await come(null, `select 1`);
r = (await db.query(`select user_id from semmen.push_iscrizioni where endpoint = $1`, [EP])).rows;
atteso('stesso browser, nuovo utente: il dispositivo passa a lui', r[0]?.user_id === U.M, JSON.stringify(r));
r = await come('M', `select semmen.push_registra('http://non-sicuro', 'a', 'b')`);
atteso('endpoint non https rifiutato', /non valida/.test(r.error || ''), JSON.stringify(r));
r = await come(null, `select semmen.push_registra('https://anonimo', 'a', 'b')`);
atteso('un visitatore anonimo non si iscrive', !!r.error);
r = await come('M', `select semmen.push_rimuovi($1)`, [EP]);
r = (await db.query(`select count(*)::int n from semmen.push_iscrizioni`)).rows;
atteso('dispositivo tolto', r[0].n === 0, JSON.stringify(r));

// 8) Edge Function: la chiave di servizio legge e scrive lo schema (019)
await db.exec('set role service_role');
try {
  const ruolo = (await db.query(`select role from semmen.profiles where id = $1`, [U.A])).rows[0]?.role;
  atteso('service_role legge i profili (la funzione riconosce l\'Admin)', ruolo === 'admin', ruolo);
  await db.query(`update semmen.eventi set notifica_inviata_at = now() where false`);
  atteso('service_role aggiorna le tabelle', true);
  const n = (await db.query(`select count(*)::int n from semmen.push_iscrizioni`)).rows[0].n;
  atteso('service_role legge i dispositivi push', n >= 0);
} catch (e) { atteso('service_role usa lo schema semmen', false, e.message); }
finally { await db.exec('reset role'); }

console.log(fallite ? `\n${fallite} PROVE FALLITE` : '\nTutte le prove passate');
process.exit(fallite ? 1 : 0);
