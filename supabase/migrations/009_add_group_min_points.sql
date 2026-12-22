-- ============================================================
-- Migration 009: Add minimum required points to join a circle
-- ============================================================
-- Run this migration in Supabase SQL Editor:
-- https://supabase.com/dashboard/project/tjpestjbnpaocmpmggjv/sql/new
-- ============================================================

ALTER TABLE groups
  ADD COLUMN IF NOT EXISTS min_points INTEGER NOT NULL DEFAULT 0 CHECK (min_points >= 0);
