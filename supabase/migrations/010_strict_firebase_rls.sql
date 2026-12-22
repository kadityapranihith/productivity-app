-- ============================================================
-- Migration 010: Strict Server-Side RLS with Firebase JWT Auth
-- ============================================================
-- IMPORTANT — DO NOT RUN UNTIL BOTH STEPS BELOW ARE DONE:
-- 1. In Supabase Dashboard: Authentication -> Sign In / Providers
--    -> Third-Party Auth -> Add Firebase (your Firebase Project ID).
-- 2. In Vercel / .env.local: set VITE_ENABLE_FIREBASE_SUPABASE_JWT=true
--    and redeploy the frontend so every request sends the Firebase ID token.
--
-- Running this BEFORE enabling Firebase Auth in Supabase will block all reads/writes.
-- ============================================================

-- Helper functions (SECURITY DEFINER to avoid RLS recursion)
CREATE OR REPLACE FUNCTION current_app_user_ids()
RETURNS SETOF UUID AS $$
  SELECT id
  FROM users
  WHERE lower(email) = lower(COALESCE(auth.jwt() ->> 'email', ''))
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION is_group_member(p_group_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM group_members
    WHERE group_id = p_group_id
      AND user_id IN (SELECT current_app_user_ids())
  )
  OR EXISTS (
    SELECT 1 FROM groups
    WHERE id = p_group_id
      AND created_by IN (SELECT current_app_user_ids())
  );
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION is_group_admin(p_group_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1 FROM groups
    WHERE id = p_group_id
      AND (
        created_by IN (SELECT current_app_user_ids())
        OR lower(COALESCE(creator_email, '')) = lower(COALESCE(auth.jwt() ->> 'email', ''))
      )
  );
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

CREATE OR REPLACE FUNCTION shares_group_with(p_other_user_id UUID)
RETURNS BOOLEAN AS $$
  SELECT EXISTS (
    SELECT 1
    FROM group_members gm1
    JOIN group_members gm2 ON gm1.group_id = gm2.group_id
    WHERE gm1.user_id IN (SELECT current_app_user_ids())
      AND gm2.user_id = p_other_user_id
  );
$$ LANGUAGE SQL SECURITY DEFINER STABLE;

-- Drop permissive policies from migrations 005 & 006
DROP POLICY IF EXISTS "users_select_all" ON users;
DROP POLICY IF EXISTS "users_insert_all" ON users;
DROP POLICY IF EXISTS "users_update_all" ON users;
DROP POLICY IF EXISTS "user_profiles_select_all" ON user_profiles;
DROP POLICY IF EXISTS "user_profiles_insert_all" ON user_profiles;
DROP POLICY IF EXISTS "user_profiles_update_all" ON user_profiles;
DROP POLICY IF EXISTS "tasks_all_access" ON tasks;
DROP POLICY IF EXISTS "task_completions_all_access" ON task_completions;
DROP POLICY IF EXISTS "additional_tasks_all_access" ON additional_tasks;
DROP POLICY IF EXISTS "goals_all_access" ON goals;
DROP POLICY IF EXISTS "journal_entries_all_access" ON journal_entries;
DROP POLICY IF EXISTS "notifications_all_access" ON notifications;
DROP POLICY IF EXISTS "user_achievements_all_access" ON user_achievements;
DROP POLICY IF EXISTS "groups_select_all" ON groups;
DROP POLICY IF EXISTS "groups_insert_all" ON groups;
DROP POLICY IF EXISTS "groups_update_all" ON groups;
DROP POLICY IF EXISTS "groups_delete_all" ON groups;
DROP POLICY IF EXISTS "group_members_select_all" ON group_members;
DROP POLICY IF EXISTS "group_members_insert_all" ON group_members;
DROP POLICY IF EXISTS "group_members_update_all" ON group_members;
DROP POLICY IF EXISTS "group_members_delete_all" ON group_members;
DROP POLICY IF EXISTS "announcements_select_all" ON announcements;
DROP POLICY IF EXISTS "announcements_insert_all" ON announcements;
DROP POLICY IF EXISTS "announcements_delete_all" ON announcements;

-- users (read own + fellow circle members; write own only)
CREATE POLICY "users_select_auth" ON users
  FOR SELECT USING (
    COALESCE(auth.jwt() ->> 'email', '') <> ''
    AND (lower(email) = lower(COALESCE(auth.jwt() ->> 'email', '')) OR shares_group_with(id))
  );
CREATE POLICY "users_insert_own" ON users
  FOR INSERT WITH CHECK (lower(email) = lower(COALESCE(auth.jwt() ->> 'email', '')));
CREATE POLICY "users_update_own" ON users
  FOR UPDATE USING (lower(email) = lower(COALESCE(auth.jwt() ->> 'email', '')));

-- user_profiles (read own + fellow circle members; write own only)
CREATE POLICY "user_profiles_select_auth" ON user_profiles
  FOR SELECT USING (
    COALESCE(auth.jwt() ->> 'email', '') <> ''
    AND (user_id IN (SELECT current_app_user_ids()) OR shares_group_with(user_id))
  );
CREATE POLICY "user_profiles_insert_own" ON user_profiles
  FOR INSERT WITH CHECK (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "user_profiles_update_own" ON user_profiles
  FOR UPDATE USING (user_id IN (SELECT current_app_user_ids()));

-- journal_entries (STRICTLY PRIVATE)
CREATE POLICY "journal_own_all" ON journal_entries
  FOR ALL
  USING (user_id IN (SELECT current_app_user_ids()))
  WITH CHECK (user_id IN (SELECT current_app_user_ids()));

-- notifications (STRICTLY PRIVATE)
CREATE POLICY "notifications_own_all" ON notifications
  FOR ALL
  USING (user_id IN (SELECT current_app_user_ids()))
  WITH CHECK (user_id IN (SELECT current_app_user_ids()));

-- goals (own full access; shared goals readable by circle members)
CREATE POLICY "goals_own_all" ON goals
  FOR ALL
  USING (user_id IN (SELECT current_app_user_ids()))
  WITH CHECK (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "goals_shared_select" ON goals
  FOR SELECT USING (is_shared = TRUE AND shares_group_with(user_id));

-- tasks (write own only; select own + circle members for active count)
CREATE POLICY "tasks_own_write" ON tasks
  FOR INSERT WITH CHECK (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "tasks_own_update" ON tasks
  FOR UPDATE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "tasks_own_delete" ON tasks
  FOR DELETE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "tasks_select_own_or_circle" ON tasks
  FOR SELECT USING (user_id IN (SELECT current_app_user_ids()) OR shares_group_with(user_id));

-- task_completions (write own only; select own + circle members for stats/heatmap)
CREATE POLICY "completions_own_write" ON task_completions
  FOR INSERT WITH CHECK (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "completions_own_update" ON task_completions
  FOR UPDATE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "completions_own_delete" ON task_completions
  FOR DELETE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "completions_select_own_or_circle" ON task_completions
  FOR SELECT USING (user_id IN (SELECT current_app_user_ids()) OR shares_group_with(user_id));

-- additional_tasks (write own only; select own + circle members for points)
CREATE POLICY "additional_own_write" ON additional_tasks
  FOR INSERT WITH CHECK (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "additional_own_update" ON additional_tasks
  FOR UPDATE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "additional_own_delete" ON additional_tasks
  FOR DELETE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "additional_select_own_or_circle" ON additional_tasks
  FOR SELECT USING (user_id IN (SELECT current_app_user_ids()) OR shares_group_with(user_id));

-- user_achievements (write own only; select own + circle members)
CREATE POLICY "user_achievements_own_write" ON user_achievements
  FOR INSERT WITH CHECK (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "user_achievements_own_update" ON user_achievements
  FOR UPDATE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "user_achievements_own_delete" ON user_achievements
  FOR DELETE USING (user_id IN (SELECT current_app_user_ids()));
CREATE POLICY "user_achievements_select_own_or_circle" ON user_achievements
  FOR SELECT USING (user_id IN (SELECT current_app_user_ids()) OR shares_group_with(user_id));

-- groups (admin-only update/delete; public + member + authenticated invite-code lookup)
CREATE POLICY "groups_select_auth" ON groups
  FOR SELECT USING (
    COALESCE(auth.jwt() ->> 'email', '') <> ''
    AND (visibility = 'public' OR is_group_member(id) OR invite_code IS NOT NULL)
  );
CREATE POLICY "groups_insert_own" ON groups
  FOR INSERT WITH CHECK (created_by IN (SELECT current_app_user_ids()));
CREATE POLICY "groups_update_admin" ON groups
  FOR UPDATE USING (is_group_admin(id));
CREATE POLICY "groups_delete_admin" ON groups
  FOR DELETE USING (is_group_admin(id));

-- group_members (self-join/leave; admin can kick)
CREATE POLICY "group_members_select_auth" ON group_members
  FOR SELECT USING (
    COALESCE(auth.jwt() ->> 'email', '') <> ''
    AND (user_id IN (SELECT current_app_user_ids()) OR is_group_member(group_id))
  );
CREATE POLICY "group_members_insert_self_or_admin" ON group_members
  FOR INSERT WITH CHECK (
    user_id IN (SELECT current_app_user_ids()) OR is_group_admin(group_id)
  );
CREATE POLICY "group_members_delete_self_or_admin" ON group_members
  FOR DELETE USING (
    user_id IN (SELECT current_app_user_ids()) OR is_group_admin(group_id)
  );

-- announcements (members read/post; owner or admin delete)
CREATE POLICY "announcements_select_member" ON announcements
  FOR SELECT USING (is_group_member(group_id));
CREATE POLICY "announcements_insert_member" ON announcements
  FOR INSERT WITH CHECK (
    user_id IN (SELECT current_app_user_ids()) AND is_group_member(group_id)
  );
CREATE POLICY "announcements_delete_owner_or_admin" ON announcements
  FOR DELETE USING (
    user_id IN (SELECT current_app_user_ids()) OR is_group_admin(group_id)
  );
