-- Migration: Add notes and status_logs columns to abandoned_carts
-- Enables full timeline comments, activity logs, and inline admin notes matching orders

ALTER TABLE public.abandoned_carts
  ADD COLUMN IF NOT EXISTS notes TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS status_logs JSONB DEFAULT '[]'::jsonb;
