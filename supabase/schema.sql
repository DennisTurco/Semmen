-- ============================================================
-- La Setta del Semmen — schema Supabase
-- ============================================================
-- Pensato per essere eseguito su un progetto Supabase CONDIVISO
-- con altri progetti: tutte le tabelle vivono nello schema
-- dedicato `semmen`, isolate dallo schema `public` già in uso.
--
-- Esegui questo file una volta sola nel SQL Editor del progetto
-- Supabase (Project → SQL Editor → New query → incolla → Run).
--
-- IMPORTANTE — passo manuale obbligatorio dopo aver eseguito questo
-- script: vai su Project Settings → Data API → "Exposed schemas" e
-- aggiungi `semmen` all'elenco (di default è esposto solo `public`).
-- Senza questo passaggio le chiamate da js/supabase-client.js
-- (che usano `.schema('semmen')`) falliranno con 406/404.
--
-- Questo file rappresenta lo stato FINALE dello schema (va bene per
-- un progetto Supabase mai inizializzato). Se lo hai già eseguito in
-- passato e devi solo applicare gli aggiornamenti successivi, usa
-- invece i file in supabase/migrations/ (in ordine numerico).
-- ============================================================

create extension if not exists "pgcrypto";

create schema if not exists semmen;

grant usage on schema semmen to anon, authenticated;

-- ============================================================
-- RUOLI UTENTE
-- ============================================================
-- admin    → gestione utenti/ruoli + gestione contenuti
-- editor   → gestione contenuti (eventi, discepoli), NON utenti
-- compagno → membro registrato (Adepto+), può candidarsi agli eventi
-- utente   → account base, nessun privilegio extra (default alla registrazione)

do $$ begin
  create type semmen.user_role as enum ('admin', 'editor', 'compagno', 'utente');
exception
  when duplicate_object then null;
end $$;

-- ============================================================
-- TABELLA PROFILES (estende auth.users con ruolo e dati pubblici)
-- ============================================================
create table if not exists semmen.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  username   text unique check (username is null or username ~ '^[a-zA-Z0-9_.]{3,24}$'),
  full_name  text,
  role       semmen.user_role not null default 'utente',
  grado_id   uuid,   -- FK verso semmen.gradi, aggiunta dopo (la tabella gradi è definita più sotto)
  created_at timestamptz not null default now()
);

alter table semmen.profiles enable row level security;

-- Funzioni helper (SECURITY DEFINER per evitare ricorsione RLS
-- quando una policy su `profiles` deve leggere `profiles` stessa)
create or replace function semmen.current_role()
returns semmen.user_role
language sql security definer stable set search_path = semmen, public as $$
  select role from semmen.profiles where id = auth.uid();
$$;

create or replace function semmen.is_admin()
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select coalesce((select role = 'admin' from semmen.profiles where id = auth.uid()), false);
$$;

create or replace function semmen.is_editor_or_admin()
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select coalesce((select role in ('admin', 'editor') from semmen.profiles where id = auth.uid()), false);
$$;

create or replace function semmen.is_compagno_or_above()
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select coalesce((select role in ('admin', 'editor', 'compagno') from semmen.profiles where id = auth.uid()), false);
$$;

-- Policy: ognuno vede il proprio profilo; l'admin vede tutti
drop policy if exists profiles_select_own on semmen.profiles;
create policy profiles_select_own on semmen.profiles
  for select using (auth.uid() = id or semmen.is_admin());

-- Un utente può aggiornare solo i propri dati non sensibili (non il ruolo,
-- protetto a livello di colonna con i GRANT più sotto)
drop policy if exists profiles_update_own on semmen.profiles;
create policy profiles_update_own on semmen.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Nessun insert/delete diretto dal client: il profilo nasce dal trigger
-- su auth.users e viene rimosso in cascata quando l'utente viene eliminato.

-- Diritti di colonna: gli utenti autenticati NON possono modificare il
-- proprio ruolo direttamente (solo full_name). Il cambio ruolo passa
-- esclusivamente dalla funzione admin_set_role() più sotto.
grant select, update on semmen.profiles to authenticated;
revoke update on semmen.profiles from authenticated;
grant update (full_name, username) on semmen.profiles to authenticated;

-- Funzione riservata agli admin per cambiare il ruolo di un utente
create or replace function semmen.admin_set_role(target_user_id uuid, new_role semmen.user_role)
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.is_admin() then
    raise exception 'Solo un Admin può modificare i ruoli utente';
  end if;
  update semmen.profiles set role = new_role where id = target_user_id;
end;
$$;

revoke all on function semmen.admin_set_role(uuid, semmen.user_role) from public;
grant execute on function semmen.admin_set_role(uuid, semmen.user_role) to authenticated;

-- ============================================================
-- TABELLA GRADI (fonte unica per wiki#gerarchia e Discepoli)
-- ============================================================
-- "Grado" è il rango narrativo dell'Ordine (Adepto, Arconte, ecc.),
-- distinto dal `role` di sistema (admin/editor/compagno/utente).
create table if not exists semmen.gradi (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null unique,
  simbolo     text,
  ordine      int not null default 0,   -- 0 = grado più alto
  descrizione text,
  privilegi   text,
  created_at  timestamptz not null default now()
);

alter table semmen.gradi enable row level security;
grant select, insert, update, delete on semmen.gradi to anon, authenticated;

drop policy if exists gradi_select_all on semmen.gradi;
create policy gradi_select_all on semmen.gradi
  for select using (true);

drop policy if exists gradi_write_editor on semmen.gradi;
create policy gradi_write_editor on semmen.gradi
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

insert into semmen.gradi (nome, simbolo, ordine, descrizione, privilegi) values
  ('Ahckmed, Creatore del Semmen', '✦✦✦✦✦', 0,
   'Colui che ha fondato la Setta. Grado I — Massimo. Uno solo per generazione.',
   'Può nominare e destituire senza preavviso, ha sempre ragione anche quando ha torto, può condividere meme di qualsiasi qualità.'),
  ('Grande Anziano', '✦✦✦✦', 1,
   'Membri fondatori o di lunghissima data. Custodiscono la memoria storica e intervengono nelle dispute teologiche più gravi. Grado II — Massimo 3.',
   'Possono richiamare all''ordine chiunque.'),
  ('Arconte del Semmen', '✦✦✦', 2,
   'Responsabile della qualità dei contenuti condivisi nei canali ufficiali. Ha il potere di ammonire i membri. Grado III — Nominato dal gruppo.',
   'Ha l''onore di custodire il sacro sapere. Deve prendere parte ai convivi del Semmen. E memare il più possibile.'),
  ('Custode del Semmen', '✦✦✦', 2,
   'Custode della memoria e dei segreti minori dell''Ordine. Grado III — Nominato dal gruppo.',
   'Veglia sugli archivi minori e assiste gli Arconti nei loro doveri.'),
  ('Menarca del Semmen', '✦✦✦', 2,
   'Colui che è almeno a livello Chiurpy. Dopo un grande periodo di astinenza cerca di arrivare allo stadio supremo, Brodo Primordiale. Grado III — Ruolo parallelo al Custode.',
   'È supportato nel suo intento da tutti i membri. Gli si perdona quasi tutto, a patto che Ahckmed intervenga.'),
  ('Controllore del Semmen', '✦✦', 3,
   'È un umile controllore. Grado IV — Nominato dal gruppo.',
   'Ha l''onore di attestare gli stadi altrui del Semmen.'),
  ('Apprendista del Semmen', '✦✦', 3,
   'È un semplice apprendista, ancora in fase di formazione. Grado IV — Nominato dal gruppo.',
   'È già tanto che è nel gruppo. Può prendere parte ai convivi del Semmen.'),
  ('Sacerdotessa del Semmen', '✦', 4,
   'Questa carica viene assegnata automaticamente alle levatrici dei membri del Semmen. Grado V — Meretrice del membro del Semmen. Ad esse va il massimo rispetto e la massima devozione, sono responsabili dell''estrazione del Semmen dei membri.',
   null),
  ('Adepto del Semmen', '✦', 5,
   'Colui che si è candidato alla Setta ed è stato accettato dai Grandi Maestri, ma non ha ancora svolto il Rito di Iniziazione Completo. È a tutti gli effetti un membro della Setta, ma non gode ancora di tutti i privilegi riservati agli iniziati. Grado V.',
   'Accesso ai canali riservati della Setta. Può candidarsi a partecipare agli eventi della Setta. Diritto di voto limitato.'),
  ('Candidato', '◯', 6,
   'Colui che ha presentato candidatura e attende il verdetto. Grado provvisorio. Se accettato, diventa Adepto del Semmen in attesa del Rito di Iniziazione Completo.',
   'Accesso limitato. Nessun diritto di voto. Nessuna colpa se rifiutato.')
on conflict (nome) do nothing;

-- Ora che semmen.gradi esiste, completa la FK su profiles.grado_id
do $$ begin
  alter table semmen.profiles
    add constraint profiles_grado_id_fkey foreign key (grado_id) references semmen.gradi (id);
exception
  when duplicate_object then null;
end $$;

-- Funzione riservata agli admin per assegnare il grado a un utente
create or replace function semmen.admin_set_grado(target_user_id uuid, new_grado_id uuid)
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.is_admin() then
    raise exception 'Solo un Admin può modificare il grado di un utente';
  end if;
  update semmen.profiles set grado_id = new_grado_id where id = target_user_id;
end;
$$;

revoke all on function semmen.admin_set_grado(uuid, uuid) from public;
grant execute on function semmen.admin_set_grado(uuid, uuid) to authenticated;

-- Auto-servizio: chi completa il form di candidatura (candidatura.html)
-- imposta da sé il proprio grado a "Candidato". Non è un varco per
-- auto-promuoversi ad altro: agisce solo sulla propria riga (auth.uid())
-- e solo verso il grado fisso "Candidato".
create or replace function semmen.candidarsi()
returns void
language plpgsql security definer set search_path = semmen, public as $$
declare
  candidato_id uuid;
begin
  select id into candidato_id from semmen.gradi where nome = 'Candidato';
  if candidato_id is null then
    raise exception 'Grado "Candidato" non trovato';
  end if;

  update semmen.profiles
  set grado_id = candidato_id
  where id = auth.uid() and role = 'utente';
end;
$$;

revoke all on function semmen.candidarsi() from public;
grant execute on function semmen.candidarsi() to authenticated;

-- Vista comoda per l'admin: elenco utenti con email, ruolo e grado
-- (si appoggia alle policy di profiles, essendo SECURITY INVOKER di default)
drop view if exists semmen.admin_users;
create view semmen.admin_users as
  select id, email, username, full_name, role, grado_id, created_at from semmen.profiles;

grant select on semmen.admin_users to authenticated;

-- Auto-crea il profilo alla registrazione di un nuovo utente
create or replace function semmen.handle_new_user()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
begin
  insert into semmen.profiles (id, email, full_name, username, role)
  values (
    new.id, new.email,
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'username',
    'utente'
  );
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure semmen.handle_new_user();

-- Elenco minimale degli utenti (id + nome da mostrare), leggibile da
-- Editor e Admin per poter collegare un Discepolo a un account reale
-- senza dover esporre l'intera tabella profiles (che resta admin-only).
create or replace function semmen.directory_utenti()
returns table (id uuid, display_name text)
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.is_editor_or_admin() then
    raise exception 'Permesso negato';
  end if;
  return query
    select p.id, coalesce(p.username, p.full_name, p.email)
    from semmen.profiles p
    order by 2;
end;
$$;

revoke all on function semmen.directory_utenti() from public;
grant execute on function semmen.directory_utenti() to authenticated;

-- ============================================================
-- TABELLA EVENTI
-- ============================================================
create table if not exists semmen.eventi (
  id               uuid primary key default gen_random_uuid(),
  titolo           text not null,
  data             date,
  data_fine        date,           -- ultimo giorno (incluso); null = un giorno solo
  ora_inizio       time,           -- null = evento "tutto il giorno"
  ora_fine         time,
  data_testo       text,
  durata           text,
  luogo            text,
  descrizione      text,
  immagine         text,
  credito_immagine text,
  stato            text not null default 'In programma'
                     check (stato in ('In programma', 'Imminente', 'Passato')),
  organizzatore_id uuid references semmen.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint eventi_data_fine_check
    check (data_fine is null or (data is not null and data_fine >= data)),
  constraint eventi_ora_fine_check
    check (ora_fine is null or ora_inizio is not null)
);

alter table semmen.eventi enable row level security;
grant select, insert, update, delete on semmen.eventi to anon, authenticated;

drop policy if exists eventi_select_all on semmen.eventi;
create policy eventi_select_all on semmen.eventi
  for select using (true);

drop policy if exists eventi_write_editor on semmen.eventi;
create policy eventi_write_editor on semmen.eventi
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ============================================================
-- TABELLA DISCEPOLI (roster pubblico dei membri, per grado)
-- ============================================================
-- `user_id` è nullable: non tutti i discepoli hanno (ancora) un
-- account registrato. Quando è valorizzato, il nome da mostrare va
-- letto dinamicamente dal profilo collegato (username/full_name)
-- invece della colonna statica `nome`, che resta come fallback.
create table if not exists semmen.discepoli (
  id         uuid primary key default gen_random_uuid(),
  grado_id   uuid not null references semmen.gradi (id),
  user_id    uuid references semmen.profiles (id) on delete set null,
  nome       text not null,   -- fallback quando user_id è null
  nota       text,
  created_at timestamptz not null default now()
);

alter table semmen.discepoli enable row level security;
grant select, insert, update, delete on semmen.discepoli to authenticated;

-- Elenco visibile solo a Compagno/Editor/Admin (pagina discepoli.html
-- riservata, non più pubblica).
drop policy if exists discepoli_select_all on semmen.discepoli;
create policy discepoli_select_all on semmen.discepoli
  for select using (semmen.is_compagno_or_above());

drop policy if exists discepoli_write_editor on semmen.discepoli;
create policy discepoli_write_editor on semmen.discepoli
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ============================================================
-- TABELLA PARTECIPAZIONI EVENTI (sostituisce l'invio email)
-- ============================================================
create table if not exists semmen.event_partecipazioni (
  id         uuid primary key default gen_random_uuid(),
  evento_id  uuid not null references semmen.eventi (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  note       text,
  created_at timestamptz not null default now(),
  unique (evento_id, user_id)
);

alter table semmen.event_partecipazioni enable row level security;
grant select, insert, delete on semmen.event_partecipazioni to authenticated;

-- Un Compagno+ vede le proprie partecipazioni; Editor/Admin le vedono tutte
drop policy if exists partecipazioni_select on semmen.event_partecipazioni;
create policy partecipazioni_select on semmen.event_partecipazioni
  for select using (auth.uid() = user_id or semmen.is_editor_or_admin());

-- Solo Compagno+ (compagno/editor/admin) può candidarsi; utente semplice no
drop policy if exists partecipazioni_insert on semmen.event_partecipazioni;
create policy partecipazioni_insert on semmen.event_partecipazioni
  for insert with check (auth.uid() = user_id and semmen.is_compagno_or_above());

-- Un utente può ritirare la propria candidatura; Editor/Admin possono gestirle tutte
drop policy if exists partecipazioni_delete on semmen.event_partecipazioni;
create policy partecipazioni_delete on semmen.event_partecipazioni
  for delete using (auth.uid() = user_id or semmen.is_editor_or_admin());

-- Elenco partecipanti di un evento (nome visualizzato + grado), leggibile
-- da Compagno/Editor/Admin nella pagina di dettaglio evento, senza
-- esporre l'intera tabella profiles (RLS di profiles resta "solo proprio
-- profilo o admin"). SECURITY DEFINER sul modello di directory_utenti().
create or replace function semmen.evento_partecipanti(p_evento_id uuid)
returns table (
  id             uuid,
  user_id        uuid,
  display_name   text,
  grado_nome     text,
  grado_simbolo  text,
  note           text,
  created_at     timestamptz
)
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.is_compagno_or_above() then
    raise exception 'Permesso negato';
  end if;

  return query
    select
      ep.id,
      ep.user_id,
      coalesce(p.username, p.full_name, p.email),
      g.nome,
      g.simbolo,
      ep.note,
      ep.created_at
    from semmen.event_partecipazioni ep
    left join semmen.profiles p on p.id = ep.user_id
    left join semmen.gradi g on g.id = p.grado_id
    where ep.evento_id = p_evento_id
    order by ep.created_at asc;
end;
$$;

revoke all on function semmen.evento_partecipanti(uuid) from public;
grant execute on function semmen.evento_partecipanti(uuid) to authenticated;

-- Directory utenti leggibile da Compagno+ (non solo Editor/Admin): solo
-- id + nome visualizzato, mai email/ruolo. Usata per risolvere il nome
-- dell'organizzatore evento e per l'assegnazione delle Attività.
create or replace function semmen.utenti_assegnabili()
returns table (id uuid, display_name text)
language plpgsql security definer stable set search_path = semmen, public as $$
begin
  if not semmen.is_compagno_or_above() then
    raise exception 'Permesso negato';
  end if;
  return query
    select p.id, coalesce(p.username, p.full_name, p.email)
    from semmen.profiles p
    order by 2;
end;
$$;

revoke all on function semmen.utenti_assegnabili() from public;
grant execute on function semmen.utenti_assegnabili() to authenticated;

-- ============================================================
-- TABELLA ATTIVITA (bacheca kanban semplificata Compagno+)
-- ============================================================
create table if not exists semmen.attivita (
  id          uuid primary key default gen_random_uuid(),
  titolo      text not null,
  descrizione text,
  stato       text not null default 'da_fare'
                check (stato in ('da_fare', 'in_corso', 'completato')),
  assegnato_a uuid references semmen.profiles (id) on delete set null,
  creato_da   uuid references semmen.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table semmen.attivita enable row level security;
grant select, insert, update, delete on semmen.attivita to authenticated;

drop policy if exists attivita_select on semmen.attivita;
create policy attivita_select on semmen.attivita
  for select using (semmen.is_compagno_or_above());

drop policy if exists attivita_insert on semmen.attivita;
create policy attivita_insert on semmen.attivita
  for insert with check (semmen.is_compagno_or_above() and creato_da = auth.uid());

drop policy if exists attivita_update on semmen.attivita;
create policy attivita_update on semmen.attivita
  for update using (semmen.is_compagno_or_above()) with check (semmen.is_compagno_or_above());

drop policy if exists attivita_delete on semmen.attivita;
create policy attivita_delete on semmen.attivita
  for delete using (creato_da = auth.uid() or semmen.is_editor_or_admin());

-- ============================================================
-- STORAGE: bucket pubblico per le immagini di copertina eventi
-- ============================================================
insert into storage.buckets (id, name, public)
values ('eventi-immagini', 'eventi-immagini', true)
on conflict (id) do nothing;

drop policy if exists "eventi_immagini_select" on storage.objects;
create policy "eventi_immagini_select" on storage.objects
  for select using (bucket_id = 'eventi-immagini');

drop policy if exists "eventi_immagini_insert" on storage.objects;
create policy "eventi_immagini_insert" on storage.objects
  for insert with check (bucket_id = 'eventi-immagini' and semmen.is_editor_or_admin());

drop policy if exists "eventi_immagini_update" on storage.objects;
create policy "eventi_immagini_update" on storage.objects
  for update using (bucket_id = 'eventi-immagini' and semmen.is_editor_or_admin());

drop policy if exists "eventi_immagini_delete" on storage.objects;
create policy "eventi_immagini_delete" on storage.objects
  for delete using (bucket_id = 'eventi-immagini' and semmen.is_editor_or_admin());

-- ============================================================
-- Controllo disponibilità username (usato in tempo reale nel form
-- di registrazione, prima ancora di creare l'account)
-- ============================================================
create or replace function semmen.username_disponibile(check_username text)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select not exists (
    select 1 from semmen.profiles where lower(username) = lower(check_username)
  );
$$;

revoke all on function semmen.username_disponibile(text) from public;
grant execute on function semmen.username_disponibile(text) to anon, authenticated;

-- ============================================================
-- TABELLA WIKI_PAGINE (contenuti dell'Archivio, wiki.html)
-- ============================================================
-- Fonte unica delle pagine dell'Archivio, modificabili da Editor/Admin
-- con l'editor in wiki.html. Il controllo sulle pagine riservate è
-- qui (RLS): il contenuto di una pagina `protetta` non arriva proprio
-- al browser di chi non è almeno Compagno.
create table if not exists semmen.wiki_pagine (
  slug        text primary key check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  titolo      text not null,
  gruppo      text not null default 'Varie',   -- sezione della sidebar
  ordine      int  not null default 0,          -- ordine nella sidebar (anche dei gruppi)
  protetta    boolean not null default false,   -- true = solo Compagno+
  badge       text,
  contenuto   text not null default '',         -- Markdown con frontmatter facoltativo
  updated_by  uuid references semmen.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table semmen.wiki_pagine enable row level security;
grant select on semmen.wiki_pagine to anon, authenticated;
grant insert, update, delete on semmen.wiki_pagine to authenticated;

drop policy if exists wiki_pagine_select on semmen.wiki_pagine;
create policy wiki_pagine_select on semmen.wiki_pagine
  for select using (not protetta or semmen.is_compagno_or_above());

drop policy if exists wiki_pagine_write_editor on semmen.wiki_pagine;
create policy wiki_pagine_write_editor on semmen.wiki_pagine
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- Autore e data dell'ultima modifica li imposta il database, non il client
create or replace function semmen.wiki_pagine_set_autore()
returns trigger
language plpgsql set search_path = semmen, public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists wiki_pagine_set_autore on semmen.wiki_pagine;
create trigger wiki_pagine_set_autore
  before insert or update on semmen.wiki_pagine
  for each row execute function semmen.wiki_pagine_set_autore();

-- Indice della sidebar: titoli di TUTTE le pagine (anche riservate, che
-- compaiono col lucchetto) ma mai il contenuto.
create or replace function semmen.wiki_indice()
returns table (slug text, titolo text, gruppo text, ordine int, protetta boolean, badge text)
language sql security definer stable set search_path = semmen, public as $$
  select p.slug, p.titolo, p.gruppo, p.ordine, p.protetta, p.badge
  from semmen.wiki_pagine p
  order by p.ordine, p.titolo;
$$;

revoke all on function semmen.wiki_indice() from public;
grant execute on function semmen.wiki_indice() to anon, authenticated;

-- ── Cronologia: la versione precedente viene salvata a ogni modifica
-- del testo e quando una pagina viene eliminata (niente FK sullo slug,
-- così la cronologia di una pagina eliminata resta recuperabile).
create table if not exists semmen.wiki_revisioni (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null,
  titolo      text not null,
  contenuto   text not null,
  autore_id   uuid references semmen.profiles (id) on delete set null,  -- chi aveva scritto quella versione
  salvata_il  timestamptz not null,                                      -- quando era stata scritta
  archiviata_il timestamptz not null default now()
);

create index if not exists wiki_revisioni_slug_idx on semmen.wiki_revisioni (slug, salvata_il desc);

alter table semmen.wiki_revisioni enable row level security;
grant select on semmen.wiki_revisioni to authenticated;

-- Nessuna policy di scrittura: le righe le inserisce solo il trigger
drop policy if exists wiki_revisioni_select_editor on semmen.wiki_revisioni;
create policy wiki_revisioni_select_editor on semmen.wiki_revisioni
  for select using (semmen.is_editor_or_admin());

create or replace function semmen.wiki_pagine_archivia()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
begin
  if tg_op = 'DELETE'
     or old.contenuto is distinct from new.contenuto
     or old.titolo is distinct from new.titolo then
    insert into semmen.wiki_revisioni (slug, titolo, contenuto, autore_id, salvata_il)
    values (old.slug, old.titolo, old.contenuto, old.updated_by, old.updated_at);
  end if;
  return null;
end;
$$;

drop trigger if exists wiki_pagine_archivia on semmen.wiki_pagine;
create trigger wiki_pagine_archivia
  after update or delete on semmen.wiki_pagine
  for each row execute function semmen.wiki_pagine_archivia();

-- I contenuti iniziali delle pagine sono in migrations/008_wiki_pagine.sql:
-- su un progetto nuovo eseguilo dopo questo file (crea solo ciò che manca).

-- ============================================================
-- TABELLA PRODOTTI (catalogo dello Shop, shop.html)
-- ============================================================
-- Gestita da Editor/Admin dalla tab Prodotti del Pannello. Le
-- richieste di acquisto continuano a passare da EmailJS, non da qui.
create table if not exists semmen.prodotti (
  id          uuid primary key default gen_random_uuid(),
  nome        text not null,
  descrizione text,
  prezzo      text,                              -- testo libero: "4€", "TBD"...
  immagine    text,                              -- URL o percorso (img/shop/...)
  icona       text,                              -- emoji mostrata se manca l'immagine
  disponibile boolean not null default true,     -- false = "Non disponibile"
  ordine      int not null default 0,            -- ordine nel catalogo
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table semmen.prodotti enable row level security;
grant select on semmen.prodotti to anon, authenticated;
grant insert, update, delete on semmen.prodotti to authenticated;

drop policy if exists prodotti_select_all on semmen.prodotti;
create policy prodotti_select_all on semmen.prodotti
  for select using (true);

drop policy if exists prodotti_write_editor on semmen.prodotti;
create policy prodotti_write_editor on semmen.prodotti
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ── Bucket pubblico per le immagini dei prodotti ────────────────
insert into storage.buckets (id, name, public)
values ('prodotti-immagini', 'prodotti-immagini', true)
on conflict (id) do nothing;

drop policy if exists "prodotti_immagini_select" on storage.objects;
create policy "prodotti_immagini_select" on storage.objects
  for select using (bucket_id = 'prodotti-immagini');

drop policy if exists "prodotti_immagini_insert" on storage.objects;
create policy "prodotti_immagini_insert" on storage.objects
  for insert with check (bucket_id = 'prodotti-immagini' and semmen.is_editor_or_admin());

drop policy if exists "prodotti_immagini_update" on storage.objects;
create policy "prodotti_immagini_update" on storage.objects
  for update using (bucket_id = 'prodotti-immagini' and semmen.is_editor_or_admin());

drop policy if exists "prodotti_immagini_delete" on storage.objects;
create policy "prodotti_immagini_delete" on storage.objects
  for delete using (bucket_id = 'prodotti-immagini' and semmen.is_editor_or_admin());

-- I prodotti iniziali sono in migrations/009_prodotti_shop.sql.

-- ============================================================
-- INVITI, GALLERIA, SONDAGGI, PUNTI, PRODOTTI RISERVATI (da migrazione 010)
-- ============================================================
-- Sostituisce handle_new_user, la vista admin_users e la policy di
-- lettura dei prodotti definite più sopra.

-- ============================================================
-- 1) INVITI
-- ============================================================
alter table semmen.profiles
  add column if not exists invitato_da uuid references semmen.profiles (id) on delete set null;

-- Alla registrazione: il campo `invitato_da` dei metadati contiene lo
-- username di chi ha mandato il link (vedi registrati.html).
create or replace function semmen.handle_new_user()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
begin
  insert into semmen.profiles (id, email, full_name, username, role, invitato_da)
  values (
    new.id, new.email,
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'username',
    'utente',
    (select p.id from semmen.profiles p
      where lower(p.username) = lower(new.raw_user_meta_data ->> 'invitato_da'))
  );
  return new;
end;
$$;

drop view if exists semmen.admin_users;
create view semmen.admin_users as
  select id, email, username, full_name, role, grado_id, invitato_da, created_at from semmen.profiles;

grant select on semmen.admin_users to authenticated;

-- Correzione manuale dal Pannello (tab Utenti)
create or replace function semmen.admin_set_invitante(target_user_id uuid, invitante_id uuid)
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.is_admin() then
    raise exception 'Solo un Admin può modificare chi ha invitato un utente';
  end if;
  if target_user_id = invitante_id then
    raise exception 'Un utente non può essersi invitato da solo';
  end if;
  update semmen.profiles set invitato_da = invitante_id where id = target_user_id;
end;
$$;

revoke all on function semmen.admin_set_invitante(uuid, uuid) from public;
grant execute on function semmen.admin_set_invitante(uuid, uuid) to authenticated;

-- Le persone invitate da chi chiama (pagina Account)
create or replace function semmen.miei_invitati()
returns table (display_name text, membro boolean, created_at timestamptz)
language sql security definer stable set search_path = semmen, public as $$
  select coalesce(p.username, p.full_name, 'Membro'), p.role <> 'utente', p.created_at
  from semmen.profiles p
  where p.invitato_da = auth.uid()
  order by p.created_at desc;
$$;

revoke all on function semmen.miei_invitati() from public;
grant execute on function semmen.miei_invitati() to authenticated;

-- ============================================================
-- 2) GALLERIA FOTO DEGLI EVENTI
-- ============================================================
-- I file stanno nel bucket privato `eventi-foto` con percorso
-- {evento_id}/{user_id}/{nome}.jpg: la seconda cartella dice di chi è
-- il file e serve alle policy di Storage.
create table if not exists semmen.evento_foto (
  id         uuid primary key default gen_random_uuid(),
  evento_id  uuid not null references semmen.eventi (id) on delete cascade,
  user_id    uuid references semmen.profiles (id) on delete set null default auth.uid(),
  path       text not null unique,
  didascalia text,
  created_at timestamptz not null default now()
);

create index if not exists evento_foto_evento_idx on semmen.evento_foto (evento_id, created_at);

alter table semmen.evento_foto enable row level security;
grant select, insert, delete on semmen.evento_foto to authenticated;

drop policy if exists evento_foto_select on semmen.evento_foto;
create policy evento_foto_select on semmen.evento_foto
  for select using (semmen.is_compagno_or_above());

drop policy if exists evento_foto_insert on semmen.evento_foto;
create policy evento_foto_insert on semmen.evento_foto
  for insert with check (semmen.is_compagno_or_above() and user_id = auth.uid());

drop policy if exists evento_foto_delete on semmen.evento_foto;
create policy evento_foto_delete on semmen.evento_foto
  for delete using (user_id = auth.uid() or semmen.is_editor_or_admin());

insert into storage.buckets (id, name, public)
values ('eventi-foto', 'eventi-foto', false)
on conflict (id) do nothing;

drop policy if exists "eventi_foto_select" on storage.objects;
create policy "eventi_foto_select" on storage.objects
  for select using (bucket_id = 'eventi-foto' and semmen.is_compagno_or_above());

drop policy if exists "eventi_foto_insert" on storage.objects;
create policy "eventi_foto_insert" on storage.objects
  for insert with check (
    bucket_id = 'eventi-foto' and semmen.is_compagno_or_above()
    and (storage.foldername(name))[2] = auth.uid()::text
  );

drop policy if exists "eventi_foto_delete" on storage.objects;
create policy "eventi_foto_delete" on storage.objects
  for delete using (
    bucket_id = 'eventi-foto'
    and ((storage.foldername(name))[2] = auth.uid()::text or semmen.is_editor_or_admin())
  );

-- ============================================================
-- 3) SONDAGGI (es. Meme dell'anno)
-- ============================================================
create table if not exists semmen.sondaggi (
  id          uuid primary key default gen_random_uuid(),
  titolo      text not null,
  descrizione text,
  chiude_il   timestamptz not null,
  creato_da   uuid references semmen.profiles (id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

create table if not exists semmen.sondaggio_opzioni (
  id           uuid primary key default gen_random_uuid(),
  sondaggio_id uuid not null references semmen.sondaggi (id) on delete cascade,
  testo        text not null,
  ordine       int not null default 0
);

-- Un voto per persona per sondaggio (chiave primaria), non modificabile
create table if not exists semmen.sondaggio_voti (
  sondaggio_id uuid not null references semmen.sondaggi (id) on delete cascade,
  opzione_id   uuid not null references semmen.sondaggio_opzioni (id) on delete cascade,
  user_id      uuid not null references semmen.profiles (id) on delete cascade,
  created_at   timestamptz not null default now(),
  primary key (sondaggio_id, user_id)
);

alter table semmen.sondaggi enable row level security;
alter table semmen.sondaggio_opzioni enable row level security;
alter table semmen.sondaggio_voti enable row level security;
grant select, insert, update, delete on semmen.sondaggi, semmen.sondaggio_opzioni to authenticated;
grant select on semmen.sondaggio_voti to authenticated;

drop policy if exists sondaggi_select on semmen.sondaggi;
create policy sondaggi_select on semmen.sondaggi
  for select using (semmen.is_compagno_or_above());

drop policy if exists sondaggi_write_editor on semmen.sondaggi;
create policy sondaggi_write_editor on semmen.sondaggi
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

drop policy if exists sondaggio_opzioni_select on semmen.sondaggio_opzioni;
create policy sondaggio_opzioni_select on semmen.sondaggio_opzioni
  for select using (semmen.is_compagno_or_above());

drop policy if exists sondaggio_opzioni_write_editor on semmen.sondaggio_opzioni;
create policy sondaggio_opzioni_write_editor on semmen.sondaggio_opzioni
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- Ognuno vede solo il proprio voto (per sapere se ha già votato e cosa);
-- i conteggi passano da sondaggio_risultati()
drop policy if exists sondaggio_voti_select_own on semmen.sondaggio_voti;
create policy sondaggio_voti_select_own on semmen.sondaggio_voti
  for select using (user_id = auth.uid());

-- Il voto passa da qui (nessun grant di insert sulla tabella): controlla
-- grado, sondaggio aperto e che l'opzione appartenga al sondaggio.
create or replace function semmen.vota(p_opzione_id uuid)
returns void
language plpgsql security definer set search_path = semmen, public as $$
declare
  s semmen.sondaggi;
begin
  if not semmen.is_compagno_or_above() then
    raise exception 'Solo i Compagni possono votare';
  end if;

  select so.* into s
  from semmen.sondaggio_opzioni o join semmen.sondaggi so on so.id = o.sondaggio_id
  where o.id = p_opzione_id;

  if s.id is null then raise exception 'Opzione non trovata'; end if;
  if s.chiude_il <= now() then raise exception 'Il sondaggio è chiuso'; end if;

  insert into semmen.sondaggio_voti (sondaggio_id, opzione_id, user_id)
  values (s.id, p_opzione_id, auth.uid());
exception
  when unique_violation then raise exception 'Hai già votato in questo sondaggio';
end;
$$;

revoke all on function semmen.vota(uuid) from public;
grant execute on function semmen.vota(uuid) to authenticated;

-- Numero di votanti sempre; conteggi per opzione solo a sondaggio chiuso
-- (o per Editor/Admin), per non influenzare chi deve ancora votare.
create or replace function semmen.sondaggio_risultati(p_sondaggio_id uuid)
returns jsonb
language plpgsql security definer stable set search_path = semmen, public as $$
declare
  s semmen.sondaggi;
  visibili boolean;
begin
  if not semmen.is_compagno_or_above() then
    raise exception 'Permesso negato';
  end if;

  select * into s from semmen.sondaggi where id = p_sondaggio_id;
  if s.id is null then raise exception 'Sondaggio non trovato'; end if;
  visibili := s.chiude_il <= now() or semmen.is_editor_or_admin();

  return jsonb_build_object(
    'votanti', (select count(*) from semmen.sondaggio_voti where sondaggio_id = s.id),
    'visibili', visibili,
    'risultati', case when visibili then (
      select coalesce(jsonb_agg(jsonb_build_object('opzione_id', o.id, 'voti',
        (select count(*) from semmen.sondaggio_voti v where v.opzione_id = o.id))), '[]'::jsonb)
      from semmen.sondaggio_opzioni o where o.sondaggio_id = s.id
    ) end
  );
end;
$$;

revoke all on function semmen.sondaggio_risultati(uuid) from public;
grant execute on function semmen.sondaggio_risultati(uuid) to authenticated;

-- ============================================================
-- 4) PUNTI E GRADI GUADAGNATI
-- ============================================================
-- punti_minimi null = grado che NON si guadagna coi punti (Fondatore,
-- Grandi Anziani, Sacerdotesse, Adepto, Candidato...): resta manuale.
alter table semmen.gradi add column if not exists punti_minimi int check (punti_minimi is null or punti_minimi >= 0);

-- Valori iniziali della scala, modificabili dal Pannello (tab Gradi).
-- Solo dove non sono già stati impostati.
update semmen.gradi set punti_minimi = v.punti
from (values
  ('Apprendista del Semmen', 30),
  ('Controllore del Semmen', 80),
  ('Custode del Semmen', 200),
  ('Arconte del Semmen', 400)
) as v (nome, punti)
where gradi.nome = v.nome and gradi.punti_minimi is null;

-- Calcolo dei punti di ogni membro (Compagno+). Per cambiare quanto vale
-- un'azione basta modificare i numeri qui sotto e rieseguire la funzione.
--   evento frequentato (adesione a un evento già passato)  10
--   pagina dell'Archivio scritta o modificata             15 (una volta per pagina)
--   attività completata (assegnata a te)                   10
--   persona invitata diventata Compagno+                   20
--   foto caricata in una galleria                           2 (max 5 per evento)
--   voto in un sondaggio                                    5
create or replace function semmen.calcola_punti()
returns table (
  user_id uuid, display_name text, grado_id uuid,
  eventi int, pagine int, attivita int, inviti int, foto int, voti int, punti int
)
language sql security definer stable set search_path = semmen, public as $$
  with membri as (
    select p.id, coalesce(p.username, p.full_name, 'Membro') as display_name, p.grado_id
    from semmen.profiles p
    where p.role in ('admin', 'editor', 'compagno')
  ),
  conteggi as (
    select m.*,
      (select count(*) from semmen.event_partecipazioni ep join semmen.eventi e on e.id = ep.evento_id
        where ep.user_id = m.id and e.data < current_date)::int as eventi,
      (select count(distinct slug) from (
          select slug from semmen.wiki_pagine where updated_by = m.id
          union select slug from semmen.wiki_revisioni where autore_id = m.id
        ) x)::int as pagine,
      (select count(*) from semmen.attivita a
        where a.assegnato_a = m.id and a.stato = 'completato')::int as attivita,
      (select count(*) from semmen.profiles i
        where i.invitato_da = m.id and i.role <> 'utente')::int as inviti,
      (select coalesce(sum(least(n, 5)), 0) from (
          select count(*) as n from semmen.evento_foto f where f.user_id = m.id group by f.evento_id
        ) y)::int as foto,
      (select count(*) from semmen.sondaggio_voti v where v.user_id = m.id)::int as voti
    from membri m
  )
  select id, display_name, grado_id, eventi, pagine, attivita, inviti, foto, voti,
         eventi * 10 + pagine * 15 + attivita * 10 + inviti * 20 + foto * 2 + voti * 5
  from conteggi;
$$;

-- Non chiamabile direttamente: la leggono solo le funzioni qui sotto
revoke all on function semmen.calcola_punti() from public, anon, authenticated;

-- Classifica (pagine Discepoli e Account), visibile ai Compagni+
create or replace function semmen.classifica()
returns table (
  user_id uuid, display_name text, grado_nome text, grado_simbolo text,
  eventi int, pagine int, attivita int, inviti int, foto int, voti int, punti int
)
language plpgsql security definer stable set search_path = semmen, public as $$
begin
  if not semmen.is_compagno_or_above() then
    raise exception 'Permesso negato';
  end if;
  return query
    select c.user_id, c.display_name, g.nome, g.simbolo,
           c.eventi, c.pagine, c.attivita, c.inviti, c.foto, c.voti, c.punti
    from semmen.calcola_punti() c
    left join semmen.gradi g on g.id = c.grado_id
    order by c.punti desc, c.display_name;
end;
$$;

revoke all on function semmen.classifica() from public;
grant execute on function semmen.classifica() to authenticated;

-- Promozioni da proporre all'Admin: il grado guadagnabile più alto
-- raggiunto coi punti, solo se è davvero un passo avanti rispetto al
-- grado attuale. Non propone mai retrocessioni, e non tocca chi ha un
-- grado manuale pari o superiore (es. Menarca, Grande Anziano).
create or replace function semmen.promozioni_proposte()
returns table (
  user_id uuid, display_name text, punti int,
  grado_attuale text, grado_proposto_id uuid, grado_proposto text
)
language plpgsql security definer stable set search_path = semmen, public as $$
begin
  if not semmen.is_admin() then
    raise exception 'Permesso negato';
  end if;
  return query
    select c.user_id, c.display_name, c.punti,
           coalesce(ga.simbolo || ' ', '') || ga.nome,
           gp.id, coalesce(gp.simbolo || ' ', '') || gp.nome
    from semmen.calcola_punti() c
    left join semmen.gradi ga on ga.id = c.grado_id
    cross join lateral (
      select g.* from semmen.gradi g
      where g.punti_minimi is not null and g.punti_minimi <= c.punti
      order by g.punti_minimi desc
      limit 1
    ) gp
    where ga.id is null
       or (ga.punti_minimi is not null and ga.punti_minimi < gp.punti_minimi)
       or (ga.punti_minimi is null and ga.ordine > gp.ordine)
    order by c.punti desc;
end;
$$;

revoke all on function semmen.promozioni_proposte() from public;
grant execute on function semmen.promozioni_proposte() to authenticated;

-- Conferma della promozione: aggiorna il grado del profilo e quello
-- della riga Discepoli collegata, così le due pagine restano allineate.
create or replace function semmen.admin_promuovi(target_user_id uuid, new_grado_id uuid)
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.is_admin() then
    raise exception 'Solo un Admin può promuovere un utente';
  end if;
  update semmen.profiles set grado_id = new_grado_id where id = target_user_id;
  update semmen.discepoli set grado_id = new_grado_id where user_id = target_user_id;
end;
$$;

revoke all on function semmen.admin_promuovi(uuid, uuid) from public;
grant execute on function semmen.admin_promuovi(uuid, uuid) to authenticated;

-- ============================================================
-- 5) PRODOTTI RISERVATI ALLA SETTA
-- ============================================================
-- Un prodotto `riservato` resta nel catalogo pubblico come riquadro
-- censurato: nome, descrizione, prezzo e immagine arrivano solo ai
-- Compagni+ (RLS), gli altri ricevono da catalogo_shop() solo la sua
-- posizione.
alter table semmen.prodotti add column if not exists riservato boolean not null default false;

drop policy if exists prodotti_select_all on semmen.prodotti;
create policy prodotti_select_all on semmen.prodotti
  for select using (not riservato or semmen.is_compagno_or_above());

create or replace function semmen.catalogo_shop()
returns table (id uuid, ordine int, riservato boolean)
language sql security definer stable set search_path = semmen, public as $$
  select p.id, p.ordine, p.riservato from semmen.prodotti p order by p.ordine, p.nome;
$$;

revoke all on function semmen.catalogo_shop() from public;
grant execute on function semmen.catalogo_shop() to anon, authenticated;

-- ============================================================
-- NOTIFICHE EMAIL SUI NUOVI EVENTI (Edge Function semmen-notifica-evento)
-- ============================================================
alter table semmen.profiles
  add column if not exists notifiche_email boolean not null default true;

-- Ogni utente può accendere/spegnere le proprie notifiche
grant update (notifiche_email) on semmen.profiles to authenticated;

-- Quando è partita la notifica (null = mai): blocca i doppi invii
alter table semmen.eventi
  add column if not exists notifica_inviata_at timestamptz;

-- ============================================================
-- D&D (dnd.html, dnd-scheda.html)
-- ============================================================

-- ── Campagne ────────────────────────────────────────────────
create table if not exists semmen.dnd_campagne (
  id          uuid primary key default gen_random_uuid(),
  titolo      text not null,
  sottotitolo text,
  descrizione text,                               -- markdown
  immagine    text,                               -- copertina
  master_id   uuid references semmen.profiles (id) on delete set null,
  master_nome text,                               -- se il Master non ha un account
  conclusa    boolean not null default false,
  ordine      int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ── Personaggi (schede) ─────────────────────────────────────
create table if not exists semmen.dnd_personaggi (
  id              uuid primary key default gen_random_uuid(),
  campagna_id     uuid not null references semmen.dnd_campagne (id) on delete cascade,
  nome            text not null,
  ritratto        text,
  razza           text,
  classe          text,                           -- es. "Paladino (Giuramento di Vendetta)"
  livello         int not null default 1 check (livello between 1 and 30),
  background      text,
  allineamento    text,
  esperienza      int,
  png             boolean not null default false, -- personaggio non giocante
  stato           text not null default 'attivo' check (stato in ('attivo', 'caduto', 'ritirato', 'disperso')),

  -- Caratteristiche
  forza           int not null default 10 check (forza between 1 and 30),
  destrezza       int not null default 10 check (destrezza between 1 and 30),
  costituzione    int not null default 10 check (costituzione between 1 and 30),
  intelligenza    int not null default 10 check (intelligenza between 1 and 30),
  saggezza        int not null default 10 check (saggezza between 1 and 30),
  carisma         int not null default 10 check (carisma between 1 and 30),

  -- Combattimento
  classe_armatura int,
  pf_attuali      int,
  pf_massimi      int,
  velocita        text,                           -- es. "9 m"
  iniziativa      int,                            -- vuoto = modificatore di Destrezza
  bonus_competenza int,                           -- vuoto = calcolato dal livello

  tiri_salvezza   text[] not null default '{}',   -- es. {forza,costituzione}
  abilita         text[] not null default '{}',   -- es. {atletica,intimidire}

  -- Testi liberi (markdown)
  attacchi        text,
  incantesimi     text,
  equipaggiamento text,
  privilegi       text,                           -- privilegi di classe, talenti, tratti razziali
  personalita     text,                           -- tratti, ideali, legami, difetti
  storia          text,
  note            text,

  ordine          int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists dnd_personaggi_campagna_idx on semmen.dnd_personaggi (campagna_id);

-- ── Giocatori collegati a una scheda (0, 1 o più utenti) ────
create table if not exists semmen.dnd_personaggio_utenti (
  personaggio_id uuid not null references semmen.dnd_personaggi (id) on delete cascade,
  user_id        uuid not null references semmen.profiles (id) on delete cascade,
  primary key (personaggio_id, user_id)
);

-- ── Cronaca: capitoli dell'avventura ────────────────────────
create table if not exists semmen.dnd_capitoli (
  id          uuid primary key default gen_random_uuid(),
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  titolo      text not null,
  sessione    int,                                -- numero della sessione di gioco
  data_gioco  date,                               -- quando si è giocato
  immagine    text,                               -- copertina del capitolo
  contenuto   text,                               -- markdown (può contenere immagini)
  ordine      int not null default 0,
  autore_id   uuid references semmen.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists dnd_capitoli_campagna_idx on semmen.dnd_capitoli (campagna_id);

-- Galleria di immagini che raccontano le gesta di un capitolo
create table if not exists semmen.dnd_capitolo_immagini (
  id          uuid primary key default gen_random_uuid(),
  capitolo_id uuid not null references semmen.dnd_capitoli (id) on delete cascade,
  url         text not null,
  didascalia  text,
  ordine      int not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists dnd_capitolo_immagini_capitolo_idx on semmen.dnd_capitolo_immagini (capitolo_id);

-- ── Permessi ────────────────────────────────────────────────
-- Lettura pubblica; scrittura a Editor/Admin. In più, chi è collegato
-- a una scheda può aggiornarla (PF, equipaggiamento, note...), ma non
-- spostarla di campagna né cambiarne i giocatori.
create or replace function semmen.dnd_gioca(p_personaggio_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select exists (
    select 1 from semmen.dnd_personaggio_utenti
    where personaggio_id = p_personaggio_id and user_id = auth.uid()
  );
$$;

revoke all on function semmen.dnd_gioca(uuid) from public;
grant execute on function semmen.dnd_gioca(uuid) to anon, authenticated;

alter table semmen.dnd_campagne          enable row level security;
alter table semmen.dnd_personaggi        enable row level security;
alter table semmen.dnd_personaggio_utenti enable row level security;
alter table semmen.dnd_capitoli          enable row level security;
alter table semmen.dnd_capitolo_immagini enable row level security;

grant select on semmen.dnd_campagne, semmen.dnd_personaggi, semmen.dnd_personaggio_utenti,
                semmen.dnd_capitoli, semmen.dnd_capitolo_immagini to anon, authenticated;
grant insert, update, delete on semmen.dnd_campagne, semmen.dnd_personaggi, semmen.dnd_personaggio_utenti,
                semmen.dnd_capitoli, semmen.dnd_capitolo_immagini to authenticated;

drop policy if exists dnd_campagne_select on semmen.dnd_campagne;
create policy dnd_campagne_select on semmen.dnd_campagne for select using (true);
drop policy if exists dnd_campagne_write on semmen.dnd_campagne;
create policy dnd_campagne_write on semmen.dnd_campagne
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

drop policy if exists dnd_personaggi_select on semmen.dnd_personaggi;
create policy dnd_personaggi_select on semmen.dnd_personaggi for select using (true);
drop policy if exists dnd_personaggi_write on semmen.dnd_personaggi;
create policy dnd_personaggi_write on semmen.dnd_personaggi
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());
drop policy if exists dnd_personaggi_update_giocatore on semmen.dnd_personaggi;
create policy dnd_personaggi_update_giocatore on semmen.dnd_personaggi
  for update using (semmen.dnd_gioca(id)) with check (semmen.dnd_gioca(id));

-- Un giocatore non può spostare la propria scheda in un'altra campagna
create or replace function semmen.dnd_personaggi_proteggi()
returns trigger
language plpgsql set search_path = semmen, public as $$
begin
  if not semmen.is_editor_or_admin() then
    new.campagna_id := old.campagna_id;
    new.ordine      := old.ordine;
    new.png         := old.png;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists dnd_personaggi_proteggi on semmen.dnd_personaggi;
create trigger dnd_personaggi_proteggi
  before update on semmen.dnd_personaggi
  for each row execute function semmen.dnd_personaggi_proteggi();

drop policy if exists dnd_personaggio_utenti_select on semmen.dnd_personaggio_utenti;
create policy dnd_personaggio_utenti_select on semmen.dnd_personaggio_utenti for select using (true);
drop policy if exists dnd_personaggio_utenti_write on semmen.dnd_personaggio_utenti;
create policy dnd_personaggio_utenti_write on semmen.dnd_personaggio_utenti
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

drop policy if exists dnd_capitoli_select on semmen.dnd_capitoli;
create policy dnd_capitoli_select on semmen.dnd_capitoli for select using (true);
drop policy if exists dnd_capitoli_write on semmen.dnd_capitoli;
create policy dnd_capitoli_write on semmen.dnd_capitoli
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

drop policy if exists dnd_capitolo_immagini_select on semmen.dnd_capitolo_immagini;
create policy dnd_capitolo_immagini_select on semmen.dnd_capitolo_immagini for select using (true);
drop policy if exists dnd_capitolo_immagini_write on semmen.dnd_capitolo_immagini;
create policy dnd_capitolo_immagini_write on semmen.dnd_capitolo_immagini
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- Chi ha scritto il capitolo (non falsificabile dal client)
create or replace function semmen.dnd_capitoli_set_autore()
returns trigger
language plpgsql set search_path = semmen, public as $$
begin
  if tg_op = 'INSERT' then
    new.autore_id := auth.uid();
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists dnd_capitoli_set_autore on semmen.dnd_capitoli;
create trigger dnd_capitoli_set_autore
  before insert or update on semmen.dnd_capitoli
  for each row execute function semmen.dnd_capitoli_set_autore();

-- Nomi dei giocatori/Master da mostrare in pagina, leggibili da tutti
-- (solo id + nome, nessun dato personale).
create or replace function semmen.dnd_nomi_utenti()
returns table (id uuid, display_name text)
language sql security definer stable set search_path = semmen, public as $$
  select p.id, coalesce(p.username, p.full_name, 'Avventuriero')
  from semmen.profiles p
  where p.id in (select user_id from semmen.dnd_personaggio_utenti)
     or p.id in (select master_id from semmen.dnd_campagne where master_id is not null);
$$;

revoke all on function semmen.dnd_nomi_utenti() from public;
grant execute on function semmen.dnd_nomi_utenti() to anon, authenticated;

-- ── Bucket pubblico per ritratti, copertine e immagini della cronaca ──
insert into storage.buckets (id, name, public)
values ('dnd-immagini', 'dnd-immagini', true)
on conflict (id) do nothing;

drop policy if exists "dnd_immagini_select" on storage.objects;
create policy "dnd_immagini_select" on storage.objects
  for select using (bucket_id = 'dnd-immagini');

-- Editor/Admin caricano tutto; i giocatori possono caricare il ritratto
-- del proprio personaggio (solo Compagni+ per evitare abusi)
drop policy if exists "dnd_immagini_insert" on storage.objects;
create policy "dnd_immagini_insert" on storage.objects
  for insert with check (bucket_id = 'dnd-immagini' and semmen.is_compagno_or_above());

drop policy if exists "dnd_immagini_update" on storage.objects;
create policy "dnd_immagini_update" on storage.objects
  for update using (bucket_id = 'dnd-immagini' and semmen.is_editor_or_admin());

drop policy if exists "dnd_immagini_delete" on storage.objects;
create policy "dnd_immagini_delete" on storage.objects
  for delete using (bucket_id = 'dnd-immagini' and semmen.is_editor_or_admin());

-- ============================================================
-- D&D — MAPPE INTERATTIVE
-- ============================================================
create table if not exists semmen.dnd_mappe (
  id          uuid primary key default gen_random_uuid(),
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  titolo      text not null,
  immagine    text not null,
  ordine      int not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists dnd_mappe_campagna_idx on semmen.dnd_mappe (campagna_id);

create table if not exists semmen.dnd_mappa_punti (
  id          uuid primary key default gen_random_uuid(),
  mappa_id    uuid not null references semmen.dnd_mappe (id) on delete cascade,
  x           numeric(6,3) not null check (x between 0 and 100),   -- % da sinistra
  y           numeric(6,3) not null check (y between 0 and 100),   -- % dall'alto
  titolo      text not null,
  descrizione text,                                                 -- markdown
  tipo        text not null default 'luogo'
              check (tipo in ('luogo', 'citta', 'dungeon', 'pericolo', 'tesoro', 'compagnia')),
  capitolo_id uuid references semmen.dnd_capitoli (id) on delete set null,
  nascosto    boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists dnd_mappa_punti_mappa_idx on semmen.dnd_mappa_punti (mappa_id);

-- ============================================================
-- D&D — COMPENDIO: personaggi incontrati e bestiario
-- ============================================================
create table if not exists semmen.dnd_compendio (
  id           uuid primary key default gen_random_uuid(),
  campagna_id  uuid not null references semmen.dnd_campagne (id) on delete cascade,
  tipo         text not null check (tipo in ('personaggio', 'nemico')),
  nome         text not null,
  immagine     text,
  sottotitolo  text,             -- personaggio: ruolo ("Oste del Corvo Ubriaco"); nemico: tipo di creatura ("Non morto medio")
  descrizione  text,             -- markdown
  luogo        text,             -- dove è stato incontrato
  capitolo_id  uuid references semmen.dnd_capitoli (id) on delete set null,  -- prima apparizione
  atteggiamento text not null default 'neutrale'
               check (atteggiamento in ('alleato', 'neutrale', 'ostile', 'sconosciuto')),
  stato        text not null default 'vivo'
               check (stato in ('vivo', 'morto', 'sconfitto', 'scomparso', 'sconosciuto')),

  -- Blocco statistiche (soprattutto per i nemici; tutti facoltativi)
  grado_sfida  text,             -- "1/4", "5"...
  classe_armatura int,
  punti_ferita text,             -- "45 (6d10+12)"
  velocita     text,
  forza        int check (forza between 1 and 30),
  destrezza    int check (destrezza between 1 and 30),
  costituzione int check (costituzione between 1 and 30),
  intelligenza int check (intelligenza between 1 and 30),
  saggezza     int check (saggezza between 1 and 30),
  carisma      int check (carisma between 1 and 30),
  azioni       text,             -- markdown: attacchi, capacità speciali
  debolezze    text,             -- markdown: ciò che il gruppo ha scoperto
  sconfitti    int not null default 0,  -- quanti ne ha abbattuti la compagnia

  nascosto     boolean not null default false,
  ordine       int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists dnd_compendio_campagna_idx on semmen.dnd_compendio (campagna_id, tipo);

-- ============================================================
-- D&D — PERMESSI MAPPE E COMPENDIO
-- ============================================================
alter table semmen.dnd_mappe        enable row level security;
alter table semmen.dnd_mappa_punti  enable row level security;
alter table semmen.dnd_compendio    enable row level security;

grant select on semmen.dnd_mappe, semmen.dnd_mappa_punti, semmen.dnd_compendio to anon, authenticated;
grant insert, update, delete on semmen.dnd_mappe, semmen.dnd_mappa_punti, semmen.dnd_compendio to authenticated;

drop policy if exists dnd_mappe_select on semmen.dnd_mappe;
create policy dnd_mappe_select on semmen.dnd_mappe for select using (true);
drop policy if exists dnd_mappe_write on semmen.dnd_mappe;
create policy dnd_mappe_write on semmen.dnd_mappe
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

drop policy if exists dnd_mappa_punti_select on semmen.dnd_mappa_punti;
create policy dnd_mappa_punti_select on semmen.dnd_mappa_punti
  for select using (not nascosto or semmen.is_editor_or_admin());
drop policy if exists dnd_mappa_punti_write on semmen.dnd_mappa_punti;
create policy dnd_mappa_punti_write on semmen.dnd_mappa_punti
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

drop policy if exists dnd_compendio_select on semmen.dnd_compendio;
create policy dnd_compendio_select on semmen.dnd_compendio
  for select using (not nascosto or semmen.is_editor_or_admin());
drop policy if exists dnd_compendio_write on semmen.dnd_compendio;
create policy dnd_compendio_write on semmen.dnd_compendio
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ============================================================
-- D&D — MAPPA A GRAFO (luoghi con icona, percorsi con distanza)
-- ============================================================
alter table semmen.dnd_mappe alter column immagine drop not null;

alter table semmen.dnd_mappa_punti
  add column if not exists icona    text not null default 'location-dot',  -- nome icona Font Awesome (senza "fa-")
  add column if not exists colore   text not null default 'rosso',
  add column if not exists immagine text;

create table if not exists semmen.dnd_mappa_percorsi (
  id          uuid primary key default gen_random_uuid(),
  mappa_id    uuid not null references semmen.dnd_mappe (id) on delete cascade,
  da_id       uuid not null references semmen.dnd_mappa_punti (id) on delete cascade,
  a_id        uuid not null references semmen.dnd_mappa_punti (id) on delete cascade,
  distanza    text,                       -- testo libero: "12 km", "2 giorni a cavallo"
  tipo        text not null default 'strada'
              check (tipo in ('strada', 'sentiero', 'fiume', 'mare', 'segreto')),
  descrizione text,                       -- markdown
  nascosto    boolean not null default false,
  created_at  timestamptz not null default now(),
  check (da_id <> a_id)
);

create index if not exists dnd_mappa_percorsi_mappa_idx on semmen.dnd_mappa_percorsi (mappa_id);

alter table semmen.dnd_mappa_percorsi enable row level security;
grant select on semmen.dnd_mappa_percorsi to anon, authenticated;
grant insert, update, delete on semmen.dnd_mappa_percorsi to authenticated;

drop policy if exists dnd_mappa_percorsi_select on semmen.dnd_mappa_percorsi;
create policy dnd_mappa_percorsi_select on semmen.dnd_mappa_percorsi
  for select using (not nascosto or semmen.is_editor_or_admin());
drop policy if exists dnd_mappa_percorsi_write on semmen.dnd_mappa_percorsi;
create policy dnd_mappa_percorsi_write on semmen.dnd_mappa_percorsi
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ============================================================
-- NOTIFICHE EMAIL SUI NUOVI CAPITOLI D&D
-- ============================================================
-- Preferenza separata da quella degli eventi: chi non gioca può
-- tenere le email degli eventi e spegnere quelle della cronaca.
alter table semmen.profiles
  add column if not exists notifiche_dnd boolean not null default true;
grant update (notifiche_dnd) on semmen.profiles to authenticated;

alter table semmen.dnd_capitoli
  add column if not exists notifica_inviata_at timestamptz;

-- ============================================================
-- PROFILO PUBBLICO (profilo.html?id=...)
-- ============================================================
-- Solo dati non sensibili: niente email. Le partecipazioni agli
-- eventi le vedono solo i Compagni+ (come l'elenco partecipanti).
create or replace function semmen.profilo_pubblico(p_id uuid)
returns jsonb
language plpgsql security definer stable set search_path = semmen, public as $$
declare
  p semmen.profiles;
  risultato jsonb;
begin
  select * into p from semmen.profiles where id = p_id;
  if not found then return null; end if;

  select jsonb_build_object(
    'id', p.id,
    'nome', coalesce(p.username, p.full_name, 'Membro'),
    'username', p.username,
    'ruolo', p.role,
    'membro_dal', p.created_at,
    'grado', (select jsonb_build_object('nome', g.nome, 'simbolo', g.simbolo, 'descrizione', g.descrizione)
              from semmen.gradi g where g.id = p.grado_id),
    'invitato_da', (select jsonb_build_object('id', i.id, 'nome', coalesce(i.username, i.full_name, 'Membro'))
                    from semmen.profiles i where i.id = p.invitato_da),
    'invitati', (select count(*) from semmen.profiles i where i.invitato_da = p.id and i.role <> 'utente'),
    'punti', (select c.punti from semmen.calcola_punti() c where c.user_id = p.id),
    'personaggi', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pg.id, 'nome', pg.nome, 'ritratto', pg.ritratto, 'classe', pg.classe,
        'razza', pg.razza, 'livello', pg.livello, 'stato', pg.stato, 'campagna', c.titolo
      ) order by c.ordine, pg.nome)
      from semmen.dnd_personaggio_utenti pu
      join semmen.dnd_personaggi pg on pg.id = pu.personaggio_id
      join semmen.dnd_campagne c on c.id = pg.campagna_id
      where pu.user_id = p.id), '[]'::jsonb),
    'master_di', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'titolo', c.titolo) order by c.ordine)
      from semmen.dnd_campagne c where c.master_id = p.id), '[]'::jsonb),
    'eventi', case when semmen.is_compagno_or_above() then coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'titolo', e.titolo, 'data', e.data, 'immagine', e.immagine)
                       order by e.data desc nulls last)
      from semmen.event_partecipazioni ep
      join semmen.eventi e on e.id = ep.evento_id
      where ep.user_id = p.id), '[]'::jsonb) else null end
  ) into risultato;

  return risultato;
end;
$$;

revoke all on function semmen.profilo_pubblico(uuid) from public;
grant execute on function semmen.profilo_pubblico(uuid) to anon, authenticated;

-- ============================================================
-- D&D — PROSSIMA SESSIONE E PRESENZE
-- ============================================================
alter table semmen.dnd_campagne
  add column if not exists prossima_sessione timestamptz,
  add column if not exists sessione_luogo    text,
  add column if not exists sessione_note     text;

-- Una risposta per utente e per data: se la sessione viene spostata
-- le vecchie risposte non contano più (sono legate alla data vecchia).
create table if not exists semmen.dnd_presenze (
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  user_id     uuid not null references semmen.profiles (id) on delete cascade,
  sessione    timestamptz not null,
  risposta    text not null check (risposta in ('si', 'forse', 'no')),
  updated_at  timestamptz not null default now(),
  primary key (campagna_id, user_id, sessione)
);

alter table semmen.dnd_presenze enable row level security;
grant select on semmen.dnd_presenze to anon, authenticated;
grant insert, update, delete on semmen.dnd_presenze to authenticated;

drop policy if exists dnd_presenze_select on semmen.dnd_presenze;
create policy dnd_presenze_select on semmen.dnd_presenze for select using (true);
drop policy if exists dnd_presenze_write_own on semmen.dnd_presenze;
create policy dnd_presenze_write_own on semmen.dnd_presenze
  for all using (user_id = auth.uid() and semmen.is_compagno_or_above())
  with check (user_id = auth.uid() and semmen.is_compagno_or_above());

-- I nomi mostrati in pagina includono ora anche chi risponde alle presenze
create or replace function semmen.dnd_nomi_utenti()
returns table (id uuid, display_name text)
language sql security definer stable set search_path = semmen, public as $$
  select p.id, coalesce(p.username, p.full_name, 'Avventuriero')
  from semmen.profiles p
  where p.id in (select user_id from semmen.dnd_personaggio_utenti)
     or p.id in (select master_id from semmen.dnd_campagne where master_id is not null)
     or p.id in (select user_id from semmen.dnd_presenze);
$$;

-- ============================================================
-- D&D — TESORO E INVENTARIO DELLA COMPAGNIA
-- ============================================================
-- Chi gioca nella campagna (ha almeno un personaggio collegato) può
-- aggiornare il tesoro comune, oltre a Editor/Admin.
create or replace function semmen.dnd_gioca_campagna(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select exists (
    select 1 from semmen.dnd_personaggio_utenti pu
    join semmen.dnd_personaggi pg on pg.id = pu.personaggio_id
    where pg.campagna_id = p_campagna_id and pu.user_id = auth.uid()
  ) or exists (
    select 1 from semmen.dnd_campagne c where c.id = p_campagna_id and c.master_id = auth.uid()
  );
$$;

revoke all on function semmen.dnd_gioca_campagna(uuid) from public;
grant execute on function semmen.dnd_gioca_campagna(uuid) to anon, authenticated;

create table if not exists semmen.dnd_tesoro (
  campagna_id uuid primary key references semmen.dnd_campagne (id) on delete cascade,
  mr int not null default 0 check (mr >= 0),   -- monete di rame
  ma int not null default 0 check (ma >= 0),   -- argento
  me int not null default 0 check (me >= 0),   -- electrum
  mo int not null default 0 check (mo >= 0),   -- oro
  mp int not null default 0 check (mp >= 0),   -- platino
  note text,
  updated_at timestamptz not null default now()
);

create table if not exists semmen.dnd_inventario (
  id           uuid primary key default gen_random_uuid(),
  campagna_id  uuid not null references semmen.dnd_campagne (id) on delete cascade,
  nome         text not null,
  descrizione  text,                          -- markdown
  immagine     text,
  quantita     int not null default 1 check (quantita >= 0),
  magico       boolean not null default false,
  rarita       text check (rarita is null or rarita in ('comune', 'non comune', 'raro', 'molto raro', 'leggendario', 'artefatto')),
  sintonia     boolean not null default false,
  valore       text,                          -- "50 mo"
  portatore_id uuid references semmen.dnd_personaggi (id) on delete set null,  -- null = bottino comune
  ordine       int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists dnd_inventario_campagna_idx on semmen.dnd_inventario (campagna_id);

alter table semmen.dnd_tesoro     enable row level security;
alter table semmen.dnd_inventario enable row level security;
grant select on semmen.dnd_tesoro, semmen.dnd_inventario to anon, authenticated;
grant insert, update, delete on semmen.dnd_tesoro, semmen.dnd_inventario to authenticated;

drop policy if exists dnd_tesoro_select on semmen.dnd_tesoro;
create policy dnd_tesoro_select on semmen.dnd_tesoro for select using (true);
drop policy if exists dnd_tesoro_write on semmen.dnd_tesoro;
create policy dnd_tesoro_write on semmen.dnd_tesoro
  for all using (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id))
  with check (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id));

drop policy if exists dnd_inventario_select on semmen.dnd_inventario;
create policy dnd_inventario_select on semmen.dnd_inventario for select using (true);
drop policy if exists dnd_inventario_write on semmen.dnd_inventario;
create policy dnd_inventario_write on semmen.dnd_inventario
  for all using (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id))
  with check (semmen.is_editor_or_admin() or semmen.dnd_gioca_campagna(campagna_id));

-- ============================================================
-- D&D — CRONOLOGIA (linea del tempo del mondo di gioco)
-- ============================================================
create table if not exists semmen.dnd_cronologia (
  id          uuid primary key default gen_random_uuid(),
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  titolo      text not null,
  data_mondo  text,                     -- data nel mondo di gioco, testo libero: "3° giorno del Raccolto, 1492 DR"
  epoca       text,                     -- raggruppamento facoltativo: "Prima della compagnia", "Atto I"...
  descrizione text,                     -- markdown
  icona       text not null default 'star',
  immagine    text,
  capitolo_id uuid references semmen.dnd_capitoli (id) on delete set null,
  ordine      int not null default 0,   -- l'ordine cronologico lo decide chi scrive
  nascosto    boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists dnd_cronologia_campagna_idx on semmen.dnd_cronologia (campagna_id);

alter table semmen.dnd_cronologia enable row level security;
grant select on semmen.dnd_cronologia to anon, authenticated;
grant insert, update, delete on semmen.dnd_cronologia to authenticated;

drop policy if exists dnd_cronologia_select on semmen.dnd_cronologia;
create policy dnd_cronologia_select on semmen.dnd_cronologia
  for select using (not nascosto or semmen.is_editor_or_admin());
drop policy if exists dnd_cronologia_write on semmen.dnd_cronologia;
create policy dnd_cronologia_write on semmen.dnd_cronologia
  for all using (semmen.is_editor_or_admin()) with check (semmen.is_editor_or_admin());

-- ============================================================
-- Chi gioca una scheda può caricarne il ritratto anche se è
--    ancora un semplice "utente" (prima serviva il grado Compagno)
-- ============================================================
drop policy if exists "dnd_immagini_insert" on storage.objects;
create policy "dnd_immagini_insert" on storage.objects
  for insert with check (
    bucket_id = 'dnd-immagini' and (
      semmen.is_compagno_or_above()
      or exists (select 1 from semmen.dnd_personaggio_utenti where user_id = auth.uid())
    )
  );

-- ============================================================
-- D&D — SCHEDA PERSONAGGIO: incantesimi, monete, dadi vita, linguaggi
-- ============================================================
alter table semmen.dnd_personaggi
  add column if not exists trucchetti      text,                        -- markdown
  add column if not exists caratteristica_incantatore text
    check (caratteristica_incantatore is null or caratteristica_incantatore in
      ('forza', 'destrezza', 'costituzione', 'intelligenza', 'saggezza', 'carisma')),
  add column if not exists slot_incantesimi int[] not null default '{}', -- slot massimi per livello 1..9
  add column if not exists dadi_vita       text,                        -- "5d10"
  add column if not exists competenze_linguaggi text,                   -- markdown
  add column if not exists mr int not null default 0 check (mr >= 0),
  add column if not exists ma int not null default 0 check (ma >= 0),
  add column if not exists me int not null default 0 check (me >= 0),
  add column if not exists mo int not null default 0 check (mo >= 0),
  add column if not exists mp int not null default 0 check (mp >= 0);

-- ============================================================
-- D&D — SCHEDA PERSONAGGIO: come quella cartacea
-- ============================================================
alter table semmen.dnd_personaggi
  add column if not exists ispirazione       boolean not null default false,
  add column if not exists pf_temporanei     int check (pf_temporanei is null or pf_temporanei >= 0),
  add column if not exists dadi_vita_rimasti int check (dadi_vita_rimasti is null or dadi_vita_rimasti >= 0), -- vuoto = tutti
  add column if not exists armi              jsonb not null default '[]'::jsonb   -- [{nome, bonus, danni}]
    check (jsonb_typeof(armi) = 'array'),
  add column if not exists tratti            text,                                -- markdown
  add column if not exists ideali            text,
  add column if not exists legami            text,
  add column if not exists difetti           text,
  -- Incantesimi divisi per livello, come sul retro della scheda cartacea:
  -- [{nome, livello 0..9 (0 = trucchetto), preparato}]
  add column if not exists incantesimi_lista jsonb not null default '[]'::jsonb
    check (jsonb_typeof(incantesimi_lista) = 'array'),
  add column if not exists slot_spesi        int[] not null default '{}';  -- slot spesi per livello 1..9

-- ============================================================
-- D&D — MASTER, TESORO SICURO, NOTE PRIVATE, SESSIONI, TAVOLO
-- (migrazione 017_dnd_master_tavolo.sql)
-- ============================================================
-- 1) MASTER
-- ============================================================
-- Chi può gestire la campagna: Editor/Admin oppure il suo Master
create or replace function semmen.dnd_gestisce(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select semmen.is_editor_or_admin() or exists (
    select 1 from semmen.dnd_campagne c where c.id = p_campagna_id and c.master_id = auth.uid()
  );
$$;

-- Chi vede i contenuti nascosti: il Master, gli Admin, e gli Editor
-- solo se la campagna non ha un Master con account
create or replace function semmen.dnd_vede_segreti(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select semmen.is_admin() or exists (
    select 1 from semmen.dnd_campagne c
    where c.id = p_campagna_id
      and (c.master_id = auth.uid() or (c.master_id is null and semmen.is_editor_or_admin()))
  );
$$;

revoke all on function semmen.dnd_gestisce(uuid) from public;
revoke all on function semmen.dnd_vede_segreti(uuid) from public;
grant execute on function semmen.dnd_gestisce(uuid) to anon, authenticated;
grant execute on function semmen.dnd_vede_segreti(uuid) to anon, authenticated;

-- Campagne: le crea e le elimina un Editor; il Master può modificarle
drop policy if exists dnd_campagne_write on semmen.dnd_campagne;
drop policy if exists dnd_campagne_insert on semmen.dnd_campagne;
drop policy if exists dnd_campagne_update on semmen.dnd_campagne;
drop policy if exists dnd_campagne_delete on semmen.dnd_campagne;
create policy dnd_campagne_insert on semmen.dnd_campagne
  for insert with check (semmen.is_editor_or_admin());
create policy dnd_campagne_update on semmen.dnd_campagne
  for update using (semmen.dnd_gestisce(id)) with check (semmen.dnd_gestisce(id));
create policy dnd_campagne_delete on semmen.dnd_campagne
  for delete using (semmen.is_editor_or_admin());

-- Schede
drop policy if exists dnd_personaggi_write on semmen.dnd_personaggi;
create policy dnd_personaggi_write on semmen.dnd_personaggi
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

create or replace function semmen.dnd_personaggi_proteggi()
returns trigger
language plpgsql set search_path = semmen, public as $$
begin
  -- Un giocatore non può spostare la scheda, riordinarla o renderla PNG;
  -- il Master può farlo solo verso un'altra campagna che gestisce
  if not semmen.dnd_gestisce(old.campagna_id) or not semmen.dnd_gestisce(new.campagna_id) then
    new.campagna_id := old.campagna_id;
    new.ordine      := old.ordine;
    new.png         := old.png;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop policy if exists dnd_personaggio_utenti_write on semmen.dnd_personaggio_utenti;
create policy dnd_personaggio_utenti_write on semmen.dnd_personaggio_utenti
  for all using (exists (select 1 from semmen.dnd_personaggi p
                         where p.id = personaggio_id and semmen.dnd_gestisce(p.campagna_id)))
  with check (exists (select 1 from semmen.dnd_personaggi p
                      where p.id = personaggio_id and semmen.dnd_gestisce(p.campagna_id)));

-- Cronaca
drop policy if exists dnd_capitoli_write on semmen.dnd_capitoli;
create policy dnd_capitoli_write on semmen.dnd_capitoli
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

drop policy if exists dnd_capitolo_immagini_write on semmen.dnd_capitolo_immagini;
create policy dnd_capitolo_immagini_write on semmen.dnd_capitolo_immagini
  for all using (exists (select 1 from semmen.dnd_capitoli k
                         where k.id = capitolo_id and semmen.dnd_gestisce(k.campagna_id)))
  with check (exists (select 1 from semmen.dnd_capitoli k
                      where k.id = capitolo_id and semmen.dnd_gestisce(k.campagna_id)));

-- Mappe, luoghi e percorsi. Dove ci sono contenuti nascosti la scrittura
-- è divisa in insert/update/delete: una policy "for all" varrebbe anche
-- per la lettura, e chi gestisce (un Editor) vedrebbe i segreti del Master.
drop policy if exists dnd_mappe_write on semmen.dnd_mappe;
create policy dnd_mappe_write on semmen.dnd_mappe
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

drop policy if exists dnd_mappa_punti_select on semmen.dnd_mappa_punti;
create policy dnd_mappa_punti_select on semmen.dnd_mappa_punti
  for select using (not nascosto or exists (select 1 from semmen.dnd_mappe m
                                            where m.id = mappa_id and semmen.dnd_vede_segreti(m.campagna_id)));
drop policy if exists dnd_mappa_punti_write on semmen.dnd_mappa_punti;
drop policy if exists dnd_mappa_punti_insert on semmen.dnd_mappa_punti;
drop policy if exists dnd_mappa_punti_update on semmen.dnd_mappa_punti;
drop policy if exists dnd_mappa_punti_delete on semmen.dnd_mappa_punti;
create policy dnd_mappa_punti_insert on semmen.dnd_mappa_punti for insert with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_punti_update on semmen.dnd_mappa_punti for update using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id))) with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_punti_delete on semmen.dnd_mappa_punti for delete using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));

drop policy if exists dnd_mappa_percorsi_select on semmen.dnd_mappa_percorsi;
create policy dnd_mappa_percorsi_select on semmen.dnd_mappa_percorsi
  for select using (not nascosto or exists (select 1 from semmen.dnd_mappe m
                                            where m.id = mappa_id and semmen.dnd_vede_segreti(m.campagna_id)));
drop policy if exists dnd_mappa_percorsi_write on semmen.dnd_mappa_percorsi;
drop policy if exists dnd_mappa_percorsi_insert on semmen.dnd_mappa_percorsi;
drop policy if exists dnd_mappa_percorsi_update on semmen.dnd_mappa_percorsi;
drop policy if exists dnd_mappa_percorsi_delete on semmen.dnd_mappa_percorsi;
create policy dnd_mappa_percorsi_insert on semmen.dnd_mappa_percorsi for insert with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_percorsi_update on semmen.dnd_mappa_percorsi for update using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id))) with check (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));
create policy dnd_mappa_percorsi_delete on semmen.dnd_mappa_percorsi for delete using (exists (select 1 from semmen.dnd_mappe m where m.id = mappa_id and semmen.dnd_gestisce(m.campagna_id)));

-- Compendio (personaggi incontrati e bestiario)
drop policy if exists dnd_compendio_select on semmen.dnd_compendio;
create policy dnd_compendio_select on semmen.dnd_compendio
  for select using (not nascosto or semmen.dnd_vede_segreti(campagna_id));
drop policy if exists dnd_compendio_write on semmen.dnd_compendio;
drop policy if exists dnd_compendio_insert on semmen.dnd_compendio;
drop policy if exists dnd_compendio_update on semmen.dnd_compendio;
drop policy if exists dnd_compendio_delete on semmen.dnd_compendio;
create policy dnd_compendio_insert on semmen.dnd_compendio for insert with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_compendio_update on semmen.dnd_compendio for update using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_compendio_delete on semmen.dnd_compendio for delete using (semmen.dnd_gestisce(campagna_id));

-- Cronologia
drop policy if exists dnd_cronologia_select on semmen.dnd_cronologia;
create policy dnd_cronologia_select on semmen.dnd_cronologia
  for select using (not nascosto or semmen.dnd_vede_segreti(campagna_id));
drop policy if exists dnd_cronologia_write on semmen.dnd_cronologia;
drop policy if exists dnd_cronologia_insert on semmen.dnd_cronologia;
drop policy if exists dnd_cronologia_update on semmen.dnd_cronologia;
drop policy if exists dnd_cronologia_delete on semmen.dnd_cronologia;
create policy dnd_cronologia_insert on semmen.dnd_cronologia for insert with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_cronologia_update on semmen.dnd_cronologia for update using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));
create policy dnd_cronologia_delete on semmen.dnd_cronologia for delete using (semmen.dnd_gestisce(campagna_id));

-- Riordino della cronologia in un colpo solo (prima: un update per riga)
create or replace function semmen.dnd_cronologia_riordina(p_campagna_id uuid, p_ids uuid[])
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if not semmen.dnd_gestisce(p_campagna_id) then raise exception 'Permesso negato'; end if;
  update semmen.dnd_cronologia c
     set ordine = x.pos * 10
    from unnest(p_ids) with ordinality as x(id, pos)
   where c.id = x.id and c.campagna_id = p_campagna_id;
end;
$$;
revoke all on function semmen.dnd_cronologia_riordina(uuid, uuid[]) from public;
grant execute on function semmen.dnd_cronologia_riordina(uuid, uuid[]) to authenticated;

-- Il Master sceglie i giocatori da collegare alle schede: elenco utenti
-- anche per lui (senza email, solo nomi)
create or replace function semmen.directory_utenti()
returns table (id uuid, display_name text)
language plpgsql security definer set search_path = semmen, public as $$
begin
  if semmen.is_editor_or_admin() then
    return query
      select p.id, coalesce(p.username, p.full_name, p.email)
      from semmen.profiles p order by 2;
  elsif exists (select 1 from semmen.dnd_campagne where master_id = auth.uid()) then
    return query
      select p.id, coalesce(p.username, p.full_name, 'Utente senza nome')
      from semmen.profiles p order by 2;
  else
    raise exception 'Permesso negato';
  end if;
end;
$$;

-- Immagini: anche un Master può sostituirle ed eliminarle (pulizia)
drop policy if exists "dnd_immagini_update" on storage.objects;
create policy "dnd_immagini_update" on storage.objects
  for update using (bucket_id = 'dnd-immagini' and (
    semmen.is_editor_or_admin()
    or exists (select 1 from semmen.dnd_campagne where master_id = auth.uid())));
drop policy if exists "dnd_immagini_delete" on storage.objects;
create policy "dnd_immagini_delete" on storage.objects
  for delete using (bucket_id = 'dnd-immagini' and (
    semmen.is_editor_or_admin()
    or exists (select 1 from semmen.dnd_campagne where master_id = auth.uid())));

-- ============================================================
-- 2) TESORO SICURO E STORICO
-- ============================================================
create table if not exists semmen.dnd_tesoro_movimenti (
  id          uuid primary key default gen_random_uuid(),
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  user_id     uuid references semmen.profiles (id) on delete set null,
  moneta      text check (moneta is null or moneta in ('mr', 'ma', 'me', 'mo', 'mp')),
  delta       int,                 -- monete: + incassate, − spese
  descrizione text not null,       -- "Spesi 20 mo", "Spada +1 passa a Vladimir"
  created_at  timestamptz not null default now()
);
create index if not exists dnd_tesoro_movimenti_idx on semmen.dnd_tesoro_movimenti (campagna_id, created_at desc);

alter table semmen.dnd_tesoro_movimenti enable row level security;
grant select on semmen.dnd_tesoro_movimenti to anon, authenticated;
drop policy if exists dnd_tesoro_movimenti_select on semmen.dnd_tesoro_movimenti;
create policy dnd_tesoro_movimenti_select on semmen.dnd_tesoro_movimenti for select using (true);
-- Nessuna scrittura diretta: le righe le scrivono solo le funzioni qui sotto

create or replace function semmen.dnd_puo_tesoro(p_campagna_id uuid)
returns boolean
language sql security definer stable set search_path = semmen, public as $$
  select semmen.dnd_gestisce(p_campagna_id) or semmen.dnd_gioca_campagna(p_campagna_id);
$$;
revoke all on function semmen.dnd_puo_tesoro(uuid) from public;
grant execute on function semmen.dnd_puo_tesoro(uuid) to anon, authenticated;

-- Incassa (delta > 0) o spende (delta < 0) in un'unica istruzione:
-- due spese contemporanee si sommano invece di sovrascriversi
create or replace function semmen.dnd_tesoro_movimento(p_campagna_id uuid, p_moneta text, p_delta int)
returns semmen.dnd_tesoro
language plpgsql security definer set search_path = semmen, public as $$
declare
  riga semmen.dnd_tesoro;
begin
  if not semmen.dnd_puo_tesoro(p_campagna_id) then raise exception 'Permesso negato'; end if;
  if p_moneta is null or p_moneta not in ('mr', 'ma', 'me', 'mo', 'mp') then raise exception 'Moneta non valida'; end if;
  if coalesce(p_delta, 0) = 0 then raise exception 'Quantità non valida'; end if;

  insert into semmen.dnd_tesoro (campagna_id) values (p_campagna_id) on conflict (campagna_id) do nothing;
  execute format(
    'update semmen.dnd_tesoro set %1$I = %1$I + $1, updated_at = now()
      where campagna_id = $2 and %1$I + $1 >= 0 returning *', p_moneta)
    into riga using p_delta, p_campagna_id;
  if riga is null then raise exception 'Non ci sono abbastanza monete'; end if;

  insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, moneta, delta, descrizione)
  values (p_campagna_id, auth.uid(), p_moneta, p_delta,
          case when p_delta > 0 then format('Incassati %s %s', p_delta, p_moneta)
               else format('Spesi %s %s', -p_delta, p_moneta) end);
  return riga;
end;
$$;
revoke all on function semmen.dnd_tesoro_movimento(uuid, text, int) from public;
grant execute on function semmen.dnd_tesoro_movimento(uuid, text, int) to authenticated;

-- Correzione manuale della borsa (valori assoluti + note), registrata nello storico
create or replace function semmen.dnd_tesoro_correggi(
  p_campagna_id uuid, p_mr int, p_ma int, p_me int, p_mo int, p_mp int, p_note text)
returns semmen.dnd_tesoro
language plpgsql security definer set search_path = semmen, public as $$
declare
  prima semmen.dnd_tesoro;
  riga  semmen.dnd_tesoro;
  diff  text;
begin
  if not semmen.dnd_puo_tesoro(p_campagna_id) then raise exception 'Permesso negato'; end if;
  insert into semmen.dnd_tesoro (campagna_id) values (p_campagna_id) on conflict (campagna_id) do nothing;
  select * into prima from semmen.dnd_tesoro where campagna_id = p_campagna_id for update;
  update semmen.dnd_tesoro
     set mr = greatest(p_mr, 0), ma = greatest(p_ma, 0), me = greatest(p_me, 0),
         mo = greatest(p_mo, 0), mp = greatest(p_mp, 0), note = nullif(trim(p_note), ''), updated_at = now()
   where campagna_id = p_campagna_id
  returning * into riga;
  diff := concat_ws(', ',
    case when riga.mp <> prima.mp then format('mp %s→%s', prima.mp, riga.mp) end,
    case when riga.mo <> prima.mo then format('mo %s→%s', prima.mo, riga.mo) end,
    case when riga.me <> prima.me then format('me %s→%s', prima.me, riga.me) end,
    case when riga.ma <> prima.ma then format('ma %s→%s', prima.ma, riga.ma) end,
    case when riga.mr <> prima.mr then format('mr %s→%s', prima.mr, riga.mr) end);
  if diff <> '' then
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (p_campagna_id, auth.uid(), 'Borsa corretta: ' || diff);
  end if;
  return riga;
end;
$$;
revoke all on function semmen.dnd_tesoro_correggi(uuid, int, int, int, int, int, text) from public;
grant execute on function semmen.dnd_tesoro_correggi(uuid, int, int, int, int, int, text) to authenticated;

-- Da ora la borsa si modifica solo con le due funzioni (che registrano lo storico)
drop policy if exists dnd_tesoro_write on semmen.dnd_tesoro;
revoke insert, update, delete on semmen.dnd_tesoro from authenticated;

-- Inventario: gestito anche dal Master; ogni cambio finisce nello storico
drop policy if exists dnd_inventario_write on semmen.dnd_inventario;
create policy dnd_inventario_write on semmen.dnd_inventario
  for all using (semmen.dnd_puo_tesoro(campagna_id)) with check (semmen.dnd_puo_tesoro(campagna_id));

create or replace function semmen.dnd_inventario_registra()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
declare
  chi text;
  testo text;
  nome_pg text;
begin
  if tg_op = 'INSERT' then
    select nome into nome_pg from semmen.dnd_personaggi where id = new.portatore_id;
    testo := format('Nuovo oggetto: %s%s%s', new.nome,
                    case when new.quantita <> 1 then format(' ×%s', new.quantita) else '' end,
                    case when nome_pg is not null then ' (a ' || nome_pg || ')' else '' end);
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione) values (new.campagna_id, auth.uid(), testo);
    return new;
  elsif tg_op = 'DELETE' then
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (old.campagna_id, auth.uid(), format('Oggetto tolto: %s', old.nome));
    return old;
  end if;
  -- UPDATE: solo i cambi che contano (chi lo porta, quantità)
  if new.portatore_id is distinct from old.portatore_id then
    select nome into chi from semmen.dnd_personaggi where id = new.portatore_id;
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (new.campagna_id, auth.uid(), format('%s passa a %s', new.nome, coalesce(chi, 'bottino comune')));
  end if;
  if new.quantita <> old.quantita then
    insert into semmen.dnd_tesoro_movimenti (campagna_id, user_id, descrizione)
    values (new.campagna_id, auth.uid(), format('%s: quantità %s→%s', new.nome, old.quantita, new.quantita));
  end if;
  return new;
end;
$$;

drop trigger if exists dnd_inventario_registra on semmen.dnd_inventario;
create trigger dnd_inventario_registra
  after insert or update or delete on semmen.dnd_inventario
  for each row execute function semmen.dnd_inventario_registra();

-- "+1 abbattuto" (o −1 per correggere) senza perdere i clic contemporanei
create or replace function semmen.dnd_compendio_abbattuto(p_id uuid, p_delta int default 1)
returns int
language plpgsql security definer set search_path = semmen, public as $$
declare
  camp uuid;
  n int;
begin
  select campagna_id into camp from semmen.dnd_compendio where id = p_id;
  if camp is null then raise exception 'Voce inesistente'; end if;
  if not semmen.dnd_puo_tesoro(camp) then raise exception 'Permesso negato'; end if;
  update semmen.dnd_compendio
     set sconfitti = greatest(0, sconfitti + coalesce(p_delta, 1)), updated_at = now()
   where id = p_id
  returning sconfitti into n;
  return n;
end;
$$;
revoke all on function semmen.dnd_compendio_abbattuto(uuid, int) from public;
grant execute on function semmen.dnd_compendio_abbattuto(uuid, int) to authenticated;

-- ============================================================
-- 3) NOTE PRIVATE
-- ============================================================
-- visibilita = 'master'    → appunti del Master (su una scheda, o sulla
--                            campagna se personaggio_id è vuoto)
-- visibilita = 'giocatore' → note private dei giocatori collegati alla scheda
create table if not exists semmen.dnd_note_private (
  id             uuid primary key default gen_random_uuid(),
  campagna_id    uuid not null references semmen.dnd_campagne (id) on delete cascade,
  personaggio_id uuid references semmen.dnd_personaggi (id) on delete cascade,
  visibilita     text not null check (visibilita in ('master', 'giocatore')),
  testo          text,
  updated_at     timestamptz not null default now(),
  check (visibilita = 'master' or personaggio_id is not null)
);
create unique index if not exists dnd_note_private_unica
  on semmen.dnd_note_private (campagna_id, coalesce(personaggio_id, '00000000-0000-0000-0000-000000000000'::uuid), visibilita);

alter table semmen.dnd_note_private enable row level security;
grant select, insert, update, delete on semmen.dnd_note_private to authenticated;
drop policy if exists dnd_note_private_accesso on semmen.dnd_note_private;
create policy dnd_note_private_accesso on semmen.dnd_note_private
  for all using (
    case when visibilita = 'master' then semmen.dnd_vede_segreti(campagna_id)
         else semmen.dnd_gioca(personaggio_id) end)
  with check (
    case when visibilita = 'master' then semmen.dnd_vede_segreti(campagna_id)
         else semmen.dnd_gioca(personaggio_id)
              and campagna_id = (select p.campagna_id from semmen.dnd_personaggi p where p.id = personaggio_id) end);

-- ============================================================
-- 4) SESSIONI: storico, promemoria, presenze
-- ============================================================
create table if not exists semmen.dnd_sessioni (
  campagna_id uuid not null references semmen.dnd_campagne (id) on delete cascade,
  data        timestamptz not null,
  luogo       text,
  note        text,
  primary key (campagna_id, data)
);
alter table semmen.dnd_sessioni enable row level security;
grant select on semmen.dnd_sessioni to anon, authenticated;
drop policy if exists dnd_sessioni_select on semmen.dnd_sessioni;
create policy dnd_sessioni_select on semmen.dnd_sessioni for select using (true);

-- Ogni sessione fissata finisce nello storico; se viene spostata prima
-- di essere giocata, la data vecchia si toglie (non è mai stata giocata)
create or replace function semmen.dnd_sessioni_registra()
returns trigger
language plpgsql security definer set search_path = semmen, public as $$
begin
  if tg_op = 'UPDATE' and old.prossima_sessione is not null
     and old.prossima_sessione is distinct from new.prossima_sessione
     and old.prossima_sessione > now() then
    delete from semmen.dnd_sessioni where campagna_id = old.id and data = old.prossima_sessione;
  end if;
  if new.prossima_sessione is not null then
    insert into semmen.dnd_sessioni (campagna_id, data, luogo, note)
    values (new.id, new.prossima_sessione, new.sessione_luogo, new.sessione_note)
    on conflict (campagna_id, data) do update set luogo = excluded.luogo, note = excluded.note;
  end if;
  return new;
end;
$$;

drop trigger if exists dnd_sessioni_registra on semmen.dnd_campagne;
create trigger dnd_sessioni_registra
  after insert or update of prossima_sessione, sessione_luogo, sessione_note on semmen.dnd_campagne
  for each row execute function semmen.dnd_sessioni_registra();

-- Recupero delle sessioni già fissate prima di questa migrazione
insert into semmen.dnd_sessioni (campagna_id, data, luogo, note)
select id, prossima_sessione, sessione_luogo, sessione_note from semmen.dnd_campagne where prossima_sessione is not null
on conflict do nothing;
insert into semmen.dnd_sessioni (campagna_id, data)
select distinct campagna_id, sessione from semmen.dnd_presenze where sessione < now()
on conflict do nothing;

-- Promemoria email: al massimo uno per data di sessione
alter table semmen.dnd_campagne
  add column if not exists promemoria_inviato_per timestamptz;

-- Presenze: possono rispondere anche i giocatori collegati a una scheda
drop policy if exists dnd_presenze_write_own on semmen.dnd_presenze;
create policy dnd_presenze_write_own on semmen.dnd_presenze
  for all using (user_id = auth.uid() and (semmen.is_compagno_or_above() or semmen.dnd_gioca_campagna(campagna_id)))
  with check (user_id = auth.uid() and (semmen.is_compagno_or_above() or semmen.dnd_gioca_campagna(campagna_id)));

-- ============================================================
-- 5) STRUMENTI DA TAVOLO
-- ============================================================
-- Condizioni (avvelenato, prono...) e livello di indebolimento
alter table semmen.dnd_personaggi
  add column if not exists condizioni text[] not null default '{}',
  add column if not exists indebolimento int not null default 0 check (indebolimento between 0 and 6);

-- Tracker dell'iniziativa: uno per campagna, lo gestisce il Master
create table if not exists semmen.dnd_iniziativa (
  campagna_id uuid primary key references semmen.dnd_campagne (id) on delete cascade,
  attivo      boolean not null default false,
  round       int not null default 1 check (round >= 1),
  turno       int not null default 0 check (turno >= 0),   -- indice nella lista ordinata
  voci        jsonb not null default '[]'::jsonb           -- [{id, nome, valore, tipo: pg|nemico|alleato, personaggio_id?, pf?, pf_max?, note?}]
              check (jsonb_typeof(voci) = 'array'),
  updated_at  timestamptz not null default now()
);
alter table semmen.dnd_iniziativa enable row level security;
grant select on semmen.dnd_iniziativa to anon, authenticated;
grant insert, update, delete on semmen.dnd_iniziativa to authenticated;
drop policy if exists dnd_iniziativa_select on semmen.dnd_iniziativa;
create policy dnd_iniziativa_select on semmen.dnd_iniziativa for select using (true);
drop policy if exists dnd_iniziativa_write on semmen.dnd_iniziativa;
create policy dnd_iniziativa_write on semmen.dnd_iniziativa
  for all using (semmen.dnd_gestisce(campagna_id)) with check (semmen.dnd_gestisce(campagna_id));

-- Storico dei tiri di dado della campagna
create table if not exists semmen.dnd_tiri (
  id             uuid primary key default gen_random_uuid(),
  campagna_id    uuid not null references semmen.dnd_campagne (id) on delete cascade,
  user_id        uuid references semmen.profiles (id) on delete set null default auth.uid(),
  personaggio_id uuid references semmen.dnd_personaggi (id) on delete set null,
  chi            text,          -- nome mostrato (personaggio o giocatore)
  etichetta      text not null, -- "Atletica", "Danni Spada lunga", "d20"
  dettaglio      text,          -- "[14] +5"
  totale         int not null,
  esito          text check (esito is null or esito in ('critico', 'fallimento')),
  segreto        boolean not null default false,  -- tiro nascosto del Master
  created_at     timestamptz not null default now()
);
create index if not exists dnd_tiri_campagna_idx on semmen.dnd_tiri (campagna_id, created_at desc);

alter table semmen.dnd_tiri enable row level security;
grant select, insert, delete on semmen.dnd_tiri to authenticated;
grant select on semmen.dnd_tiri to anon;
drop policy if exists dnd_tiri_select on semmen.dnd_tiri;
create policy dnd_tiri_select on semmen.dnd_tiri
  for select using (not segreto or user_id = auth.uid() or semmen.dnd_vede_segreti(campagna_id));
drop policy if exists dnd_tiri_insert on semmen.dnd_tiri;
create policy dnd_tiri_insert on semmen.dnd_tiri
  for insert with check (user_id = auth.uid() and semmen.dnd_puo_tesoro(campagna_id));
drop policy if exists dnd_tiri_delete on semmen.dnd_tiri;
create policy dnd_tiri_delete on semmen.dnd_tiri
  for delete using (semmen.dnd_gestisce(campagna_id));

-- Aggiornamenti in tempo reale (Supabase Realtime) per iniziativa e tiri
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table semmen.dnd_iniziativa;
    exception when duplicate_object then null;
    end;
    begin
      alter publication supabase_realtime add table semmen.dnd_tiri;
    exception when duplicate_object then null;
    end;
  end if;
end;
$$;

-- ============================================================
-- Migrazione 018 — Notifiche sul telefono (Web Push) e
--                  iniziativa tirata dalla scheda
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 017_dnd_master_tavolo.sql.
-- Si può rieseguire senza danni.
--
--  1) push_iscrizioni: un dispositivo (telefono, PC) per riga, con gli
--     argomenti che vuole ricevere. Le notifiche le manda la Edge
--     Function semmen-notifica, che legge questa tabella con la chiave
--     di servizio. Ogni utente vede e cancella solo i propri dispositivi.
--  2) dnd_iniziativa_tiro: un giocatore tira l'iniziativa dalla propria
--     scheda e il valore entra nel tracker del Tavolo (solo prima che il
--     Master faccia partire il combattimento).
-- ============================================================

-- ============================================================
-- 1) NOTIFICHE PUSH
-- ============================================================
create table if not exists semmen.push_iscrizioni (
  endpoint   text primary key,           -- indirizzo del servizio push del browser
  user_id    uuid not null references semmen.profiles (id) on delete cascade default auth.uid(),
  p256dh     text not null,              -- chiavi del browser per cifrare il messaggio
  auth       text not null,
  eventi     boolean not null default true,   -- nuovi eventi della Setta
  dnd        boolean not null default true,   -- capitoli, promemoria sessione, "tocca a te"
  dispositivo text,                      -- descrizione leggibile ("Android · Chrome")
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists push_iscrizioni_user_idx on semmen.push_iscrizioni (user_id);

alter table semmen.push_iscrizioni enable row level security;
grant select, delete on semmen.push_iscrizioni to authenticated;

drop policy if exists push_iscrizioni_select on semmen.push_iscrizioni;
create policy push_iscrizioni_select on semmen.push_iscrizioni
  for select using (user_id = auth.uid());

drop policy if exists push_iscrizioni_delete on semmen.push_iscrizioni;
create policy push_iscrizioni_delete on semmen.push_iscrizioni
  for delete using (user_id = auth.uid());

-- Registra (o aggiorna) il dispositivo di chi chiama. Se sullo stesso
-- browser prima era entrato un altro utente, il dispositivo passa a chi
-- è entrato adesso: chi ha in mano il browser è chi riceve le notifiche.
create or replace function semmen.push_registra(
  p_endpoint text, p_p256dh text, p_auth text,
  p_eventi boolean default true, p_dnd boolean default true, p_dispositivo text default null
)
returns void
language plpgsql security definer set search_path = semmen, public as $$
begin
  if auth.uid() is null then
    raise exception 'Accesso richiesto' using errcode = '42501';
  end if;
  if p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 1 and 200
     or coalesce(length(p_auth), 0) not between 1 and 100 then
    raise exception 'Iscrizione non valida' using errcode = '22023';
  end if;
  insert into semmen.push_iscrizioni (endpoint, user_id, p256dh, auth, eventi, dnd, dispositivo)
  values (p_endpoint, auth.uid(), p_p256dh, p_auth, coalesce(p_eventi, true), coalesce(p_dnd, true), left(p_dispositivo, 80))
  on conflict (endpoint) do update set
    user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    eventi = excluded.eventi, dnd = excluded.dnd, dispositivo = excluded.dispositivo,
    updated_at = now();
end;
$$;

-- Toglie un dispositivo. Basta conoscerne l'endpoint, che sta solo nel
-- browser stesso: serve anche quando sul browser è entrato un altro utente.
create or replace function semmen.push_rimuovi(p_endpoint text)
returns void
language sql security definer set search_path = semmen, public as $$
  delete from semmen.push_iscrizioni where endpoint = p_endpoint and auth.uid() is not null;
$$;

revoke all on function semmen.push_registra(text, text, text, boolean, boolean, text) from public;
revoke all on function semmen.push_rimuovi(text) from public;
grant execute on function semmen.push_registra(text, text, text, boolean, boolean, text) to authenticated;
grant execute on function semmen.push_rimuovi(text) to authenticated;

-- ============================================================
-- 2) INIZIATIVA DALLA SCHEDA
-- ============================================================
-- Chi gioca il personaggio (o chi gestisce la campagna) scrive il proprio
-- tiro nel tracker: aggiorna la voce del personaggio o la aggiunge.
-- A combattimento iniziato l'ordine lo tiene il Master: si rifiuta, così
-- un'aggiunta non sposta il turno di chi sta giocando.
create or replace function semmen.dnd_iniziativa_tiro(p_personaggio_id uuid, p_valore int)
returns jsonb
language plpgsql security definer set search_path = semmen, public as $$
declare
  v_pg   semmen.dnd_personaggi;
  v_ini  semmen.dnd_iniziativa;
  v_voci jsonb;
begin
  select * into v_pg from semmen.dnd_personaggi where id = p_personaggio_id;
  if not found then
    raise exception 'Personaggio inesistente' using errcode = 'P0002';
  end if;
  if not (semmen.dnd_gioca(p_personaggio_id) or semmen.dnd_gestisce(v_pg.campagna_id)) then
    raise exception 'Non giochi questo personaggio' using errcode = '42501';
  end if;
  if p_valore is null or p_valore not between -10 and 60 then
    raise exception 'Valore di iniziativa non valido' using errcode = '22023';
  end if;

  select * into v_ini from semmen.dnd_iniziativa where campagna_id = v_pg.campagna_id for update;
  if found and v_ini.attivo then
    raise exception 'Il combattimento è già iniziato: chiedi al Master' using errcode = '55000';
  end if;

  v_voci := coalesce(v_ini.voci, '[]'::jsonb);
  if exists (select 1 from jsonb_array_elements(v_voci) v where v->>'personaggio_id' = p_personaggio_id::text) then
    select jsonb_agg(case when v->>'personaggio_id' = p_personaggio_id::text
                          then jsonb_set(v, '{valore}', to_jsonb(p_valore)) else v end order by n)
      into v_voci
      from jsonb_array_elements(v_voci) with ordinality as t(v, n);
  else
    v_voci := v_voci || jsonb_build_array(jsonb_build_object(
      'id', gen_random_uuid(), 'nome', v_pg.nome, 'tipo', 'pg',
      'personaggio_id', p_personaggio_id, 'valore', p_valore));
  end if;

  insert into semmen.dnd_iniziativa (campagna_id, voci, updated_at)
  values (v_pg.campagna_id, v_voci, now())
  on conflict (campagna_id) do update set voci = excluded.voci, updated_at = now();
  return v_voci;
end;
$$;

revoke all on function semmen.dnd_iniziativa_tiro(uuid, int) from public;
grant execute on function semmen.dnd_iniziativa_tiro(uuid, int) to authenticated;

-- ============================================================
-- Migrazione 019 — Permessi per le Edge Function (service_role)
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor. Si può rieseguire senza danni.
--
-- La Edge Function semmen-notifica legge il database con la chiave di
-- servizio (ruolo service_role). Lo schema "semmen" dava i permessi solo
-- ad anon e authenticated, quindi la funzione non leggeva nemmeno il
-- profilo di chi la chiama e rispondeva "Permesso negato".
-- service_role ignora le policy RLS (è il ruolo dei server fidati), ma
-- servono comunque i permessi su schema, tabelle e funzioni.
-- ============================================================

grant usage on schema semmen to service_role;
grant all on all tables    in schema semmen to service_role;
grant all on all sequences in schema semmen to service_role;
grant execute on all functions in schema semmen to service_role;

-- Anche per le tabelle e funzioni create in futuro
alter default privileges in schema semmen grant all on tables    to service_role;
alter default privileges in schema semmen grant all on sequences to service_role;
alter default privileges in schema semmen grant execute on functions to service_role;

-- ============================================================
-- PRIMO ADMIN
-- ============================================================
-- Dopo la registrazione del tuo primo utente dal sito, promuovilo
-- ad Admin eseguendo (sostituisci l'email):
--
--   update semmen.profiles set role = 'admin' where email = 'dennisturco@gmail.com';
--
-- Da quel momento in poi, ogni altro cambio di ruolo va fatto dal
-- Pannello admin (che usa la funzione admin_set_role) e non serve
-- più toccare l'SQL Editor.

-- ============================================================
-- NOTA — Heartbeat
-- ============================================================
-- Non è stata creata una tabella heartbeat: il progetto Supabase
-- condiviso ne ha già una propria per evitare l'auto-pausa. Se in
-- futuro questo sito dovesse girare su un progetto Supabase tutto
-- suo, andrà ricreata (vedi cronologia del progetto per lo schema).
