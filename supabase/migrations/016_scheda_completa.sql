-- ============================================================
-- Migrazione 016 — Scheda personaggio come quella cartacea
-- ============================================================
-- Da eseguire UNA VOLTA nel SQL Editor, DOPO 015_profilo_sessioni_tesoro.sql.
-- Si può rieseguire senza danni.
--
-- Aggiunge ciò che la scheda cartacea ha e quella del sito no:
-- ispirazione, punti ferita temporanei, dadi vita rimasti, tabella
-- delle armi (nome · bonus · danni) e i quattro riquadri della
-- personalità separati, incantesimi divisi per livello con il
-- pallino "preparato" e slot spesi. Il vecchio campo "personalita"
-- viene spostato in "tratti" e i vecchi trucchetti nelle note sugli
-- incantesimi (e svuotati), così nessun testo va perso.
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

update semmen.dnd_personaggi
   set tratti = personalita, personalita = null
 where personalita is not null and tratti is null;

-- I vecchi trucchetti scritti a testo finiscono nelle note sugli
-- incantesimi (campo "incantesimi"): da lì si ricopiano nell'elenco.
update semmen.dnd_personaggi
   set incantesimi = '**Trucchetti:** ' || trucchetti || coalesce(E'\n\n' || incantesimi, ''),
       trucchetti  = null
 where trucchetti is not null;
