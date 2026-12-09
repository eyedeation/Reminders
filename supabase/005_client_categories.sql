-- ============================================================================
--  Reminders (web) - update 5: client categories
--
--  Run once after 004_appointments.sql: SQL Editor > New query > paste > Run.
--  Safe to run again.
--
--  * rm_clients.category   the client's category, e.g. "Private patient" ('' = none)
--  * the practice's list of categories is kept in settings.clientCategories
--    (Settings > Client categories), e.g. ["NHS patient", "Private patient"]
--  * rm_rename_category()  renames (or, with an empty new name, clears) a category
--    on every client of the practice at once - practice admins only
-- ============================================================================

alter table public.rm_clients add column if not exists category text not null default '';
create index if not exists ix_rm_clients_category on public.rm_clients(practice_id, category);

create or replace function public.rm_rename_category(p_practice uuid, p_old text, p_new text) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
    if not public.rm_is_admin(p_practice) then raise exception 'Only the practice admin can do that'; end if;
    if coalesce(trim(p_old), '') = '' then return 0; end if;
    update rm_clients set category = coalesce(trim(p_new), '')
     where practice_id = p_practice and lower(category) = lower(trim(p_old));
    get diagnostics n = row_count;
    return n;
end $$;

revoke execute on function public.rm_rename_category(uuid, text, text) from public, anon;
grant execute on function public.rm_rename_category(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
select 'Reminders update 5 done.' as result;
