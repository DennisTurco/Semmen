-- ============================================================
-- Migrazione 014 — D&D: mappa a grafo (luoghi collegati da percorsi)
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 013_dnd_mappe_compendio.sql.
-- Si può rieseguire senza danni.
--
-- La mappa diventa un grafo visto dall'alto: ogni luogo è un pallino
-- con icona e colore a scelta (più un'immagine facoltativa), e i
-- luoghi sono uniti da percorsi con la loro distanza. L'immagine di
-- sfondo della mappa diventa facoltativa (senza: pergamena).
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
