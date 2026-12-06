-- ============================================================
-- Migrazione 012 — Notifiche email eventi + sezione D&D
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 011_eventi_data_fine.sql.
-- Si può rieseguire senza danni.
--
--  1) Notifiche: email a tutti gli utenti alla creazione di un evento
--     (Edge Function semmen-notifica-evento), con possibilità per ogni
--     utente di disattivarle dalla pagina Account.
--  2) D&D (dnd.html, dnd-scheda.html): campagne, schede personaggio
--     collegabili a zero, uno o più utenti, e la cronaca dell'avventura
--     a capitoli con immagini. Tutto modificabile dal sito da Editor/
--     Admin; i giocatori collegati a una scheda possono aggiornarla.
-- ============================================================

-- ============================================================
-- 1) NOTIFICHE EMAIL SUI NUOVI EVENTI
-- ============================================================
alter table semmen.profiles
  add column if not exists notifiche_email boolean not null default true;

-- Ogni utente può accendere/spegnere le proprie notifiche
grant update (notifiche_email) on semmen.profiles to authenticated;

-- Quando è partita la notifica (null = mai): blocca i doppi invii
alter table semmen.eventi
  add column if not exists notifica_inviata_at timestamptz;

-- ============================================================
-- 2) D&D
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
