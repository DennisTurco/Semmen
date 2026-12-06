-- ============================================================
-- Migrazione 013 — D&D: mappe interattive, personaggi incontrati, bestiario
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 012_notifiche_e_dnd.sql.
-- Si può rieseguire senza danni.
--
--  1) Mappe: una o più immagini per campagna, con segnaposti
--     (posizione in % sull'immagine) cliccabili.
--  2) Compendio: i personaggi secondari incontrati e i nemici
--     (bestiario). Le voci "nascoste" le vedono solo Editor/Admin,
--     così il Master può prepararle prima che i giocatori le scoprano.
-- Tutto modificabile da Editor/Admin direttamente da dnd.html.
-- ============================================================

-- ============================================================
-- 1) MAPPE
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
-- 2) COMPENDIO: personaggi incontrati e bestiario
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
-- PERMESSI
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
