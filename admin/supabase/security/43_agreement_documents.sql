-- =============================================================================
-- 43 · Agreement documents: the owner, driver and renter agreements, edited in the admin app
-- Run after 01–42 (needs 16_staff_roles.sql and 34_agreement_editors.sql). Safe to re-run.
-- Undo: rollback/43_rollback_agreement_documents.sql
-- IMPORTANT: 01_scoped_access.sql removes every rule when it is re-run — run 16, 34 and this file again after it.
--
-- Settings → Agreement documents. The Word file is uploaded once; its text becomes editable (HTML here),
-- and its cover page, letterhead and footer are pictures in the public vehicle-images bucket under
-- templates/documents/<kind>/. Every save is a NEW row (version); the highest version is the one in use.
-- Nothing is ever overwritten, so any version can be looked at or put back.
--
--   admin                          everything (also delete a version)
--   staff with "Edit agreements" → "Agreement documents (Word)" (canAgreementDocs)   read + save new versions
--   any other team member          read (to print an agreement)
--   owners / customers / website   nothing
-- =============================================================================

create table if not exists public.agreement_documents (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null check (kind in ('owner', 'driver', 'renter')),
  version      int  not null check (version > 0),
  title        text not null check (length(title) between 1 and 200),
  html         text not null check (length(html) <= 2000000),
  cover        text,                -- picture links (public bucket)
  header       text,
  footer       text,
  note         text check (length(note) <= 500),
  source_name  text,                -- the Word file it came from
  created_by   text,
  created_at   timestamptz not null default now(),
  unique (kind, version)
);
create index if not exists agreement_documents_kind_idx on public.agreement_documents (kind, version desc);

alter table public.agreement_documents enable row level security;
revoke all on public.agreement_documents from anon;
grant select, insert, delete on public.agreement_documents to authenticated;
revoke update on public.agreement_documents from authenticated;     -- versions are never changed, only added

drop policy if exists admin_all on public.agreement_documents;
create policy admin_all on public.agreement_documents for all to authenticated
  using (private.is_admin()) with check (private.is_admin());
drop policy if exists staff_select on public.agreement_documents;
create policy staff_select on public.agreement_documents for select to authenticated using (private.is_staff());
drop policy if exists staff_insert on public.agreement_documents;
create policy staff_insert on public.agreement_documents for insert to authenticated
  with check (private.staff_part('canEditAgreements', 'canAgreementDocs'));

-- who saved it comes from the login, not from the app
create or replace function private.stamp_agreement_document() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.created_by := coalesce(nullif(auth.jwt() -> 'app_metadata' ->> 'name', ''), new.created_by);
  new.created_at := now();
  return new;
end $$;
drop trigger if exists stamp_agreement_document on public.agreement_documents;
create trigger stamp_agreement_document before insert on public.agreement_documents
  for each row execute function private.stamp_agreement_document();

-- ── The pictures (cover, letterhead, footer, pictures in the text) ───────────
drop policy if exists staff_agreement_doc_images on storage.objects;
drop policy if exists staff_agreement_doc_images_update on storage.objects;
create policy staff_agreement_doc_images on storage.objects for insert to authenticated
  with check (bucket_id = 'vehicle-images' and name like 'templates/documents/%'
              and private.staff_part('canEditAgreements', 'canAgreementDocs'));
-- (no update rule: a picture's file name is its fingerprint, so the same picture is never uploaded twice)

-- Not on the Changes page on purpose: every save is already kept as its own version,
-- and copying a whole agreement (up to 2 MB) into change_log on each save would only bloat it.

notify pgrst, 'reload schema';

-- Check (as the admin, in the SQL editor):
--   select kind, version, title, length(html), created_by, created_at from public.agreement_documents order by kind, version desc;
--   select policyname from pg_policies where tablename = 'agreement_documents';   -- 3 rows
