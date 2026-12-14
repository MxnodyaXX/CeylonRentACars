-- Undo 43_agreement_documents.sql. The saved agreements are KEPT unless you also run the last line.
drop policy if exists staff_agreement_doc_images on storage.objects;
drop policy if exists staff_agreement_doc_images_update on storage.objects;
drop trigger if exists stamp_agreement_document on public.agreement_documents;
drop function if exists private.stamp_agreement_document();
drop policy if exists staff_insert on public.agreement_documents;
drop policy if exists staff_select on public.agreement_documents;
-- every version of every agreement is deleted by this — only if you are sure:
--   drop table if exists public.agreement_documents;
notify pgrst, 'reload schema';
