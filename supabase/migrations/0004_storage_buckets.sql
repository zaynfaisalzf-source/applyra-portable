-- ============================================================================
-- Applyra — Migration 0004: private storage bucket `student-documents`
-- Supabase project: applyra (ref yruoqrkmnibaqmpfuyiw)
-- Authored only — NOT applied. Apply with `supabase db push` (see README.md).
--
-- Bucket is PRIVATE (public = false). Downloads are signed-URL-only,
-- generated server-side with a short expiry. Object paths are
--   <student-id>/<document-id>/<filename>
-- (see server/src/routes/vault.ts — the first segment is students.id,
-- NOT the Supabase Auth uid).
--
-- FIX (4 Dec 2026): the previous policies compared the first path segment
-- to auth.uid() directly, which can never match because students.id is a
-- server-generated uuid, not an auth.users id. The policies below instead
-- check that the first segment belongs to a student row whose
-- auth_user_id = auth.uid(). All access in the app still goes through the
-- server (service-role + ownership check in code, signed URLs, 300 s);
-- these policies are defence-in-depth for any direct storage access.
-- ============================================================================

-- Create the bucket (idempotent).
insert into storage.buckets (id, name, public)
values ('student-documents', 'student-documents', false)
on conflict (id) do update set public = false;

-- SELECT: a linked Auth user can read only objects in their own folder.
drop policy if exists "storage_documents_select_own" on storage.objects;
create policy "storage_documents_select_own"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'student-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(name))[1]
        and s.auth_user_id = auth.uid()
    )
  );

-- INSERT: a linked Auth user can upload only into their own folder.
drop policy if exists "storage_documents_insert_own" on storage.objects;
create policy "storage_documents_insert_own"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'student-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(name))[1]
        and s.auth_user_id = auth.uid()
    )
  );

-- UPDATE: only objects in their own folder.
drop policy if exists "storage_documents_update_own" on storage.objects;
create policy "storage_documents_update_own"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'student-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(name))[1]
        and s.auth_user_id = auth.uid()
    )
  )
  with check (
    bucket_id = 'student-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(name))[1]
        and s.auth_user_id = auth.uid()
    )
  );

-- DELETE: only objects in their own folder.
drop policy if exists "storage_documents_delete_own" on storage.objects;
create policy "storage_documents_delete_own"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'student-documents'
    and exists (
      select 1 from public.students s
      where s.id::text = (storage.foldername(name))[1]
        and s.auth_user_id = auth.uid()
    )
  );

-- NOTE on signed URLs: downloads in the app must use signed URLs created
-- server-side (service-role client, short expiry), never a public URL and
-- never a direct storage path handed to the browser. Signed URLs created
-- with the service-role key bypass storage RLS by design; the server route
-- generating them must still verify the requesting user owns the document
-- row (documents.student_id = session student id) before signing.
