-- ============================================================================
-- Applyra — Migration 0004: private storage bucket `student-documents`
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
--
-- Bucket is PRIVATE (public = false). Downloads are signed-URL-only,
-- generated server-side with a short expiry. Object paths are
--   <auth-uid>/<document-id>/<filename>
-- and storage policies scope every operation to the caller's own folder.
-- ============================================================================

-- Create the bucket (idempotent).
insert into storage.buckets (id, name, public)
values ('student-documents', 'student-documents', false)
on conflict (id) do update set public = false;

-- Storage RLS is enabled by default on storage.objects in Supabase.
-- Policies below are scoped to this bucket AND to the student's own folder:
-- (storage.foldername(name))[1] is the first path segment = the auth uid.

-- SELECT: a student can read (download / list) only objects in their own folder.
drop policy if exists "storage_documents_select_own" on storage.objects;
create policy "storage_documents_select_own"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- INSERT: a student can upload only into their own folder.
drop policy if exists "storage_documents_insert_own" on storage.objects;
create policy "storage_documents_insert_own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- UPDATE: only objects in their own folder.
drop policy if exists "storage_documents_update_own" on storage.objects;
create policy "storage_documents_update_own"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- DELETE: only objects in their own folder.
drop policy if exists "storage_documents_delete_own" on storage.objects;
create policy "storage_documents_delete_own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-documents'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- NOTE on signed URLs: downloads in the app must use signed URLs created
-- server-side (service-role client, short expiry), never a public URL and
-- never a direct storage path handed to the browser. Signed URLs created
-- with the service-role key bypass storage RLS by design; the server route
-- generating them must still verify the requesting user owns the document
-- row (student_documents.student_id = auth.uid()) before signing.
