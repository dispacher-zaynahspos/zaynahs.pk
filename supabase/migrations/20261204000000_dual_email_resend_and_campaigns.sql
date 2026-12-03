-- Dual Email Delivery (Gmail SMTP + Resend API) + Bulk Offer Campaigns System
-- Safe additive migration across all stores.

ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS email_provider TEXT DEFAULT 'gmail',
  ADD COLUMN IF NOT EXISTS resend_api_key TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS resend_from_email TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS resend_from_name TEXT DEFAULT '';

-- Recreate store_settings_public view excluding secret columns (including resend_api_key)
DO $$
DECLARE cols text;
BEGIN
  SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'store_settings'
    AND column_name NOT IN ('smtp_app_password','postex_api_token','content_keys','vision_keys','ai_model_credentials','resend_api_key');
  EXECUTE format('CREATE OR REPLACE VIEW public.store_settings_public AS SELECT %s FROM public.store_settings', cols);
END $$;
GRANT SELECT ON public.store_settings_public TO anon, authenticated, service_role;

REVOKE SELECT (resend_api_key) ON public.store_settings FROM anon, authenticated;

-- Bulk Offers & Email Campaigns table
CREATE TABLE IF NOT EXISTS public.email_campaigns (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  subject TEXT NOT NULL,
  headline TEXT DEFAULT '',
  promo_badge TEXT DEFAULT '',
  coupon_code TEXT DEFAULT '',
  message_body TEXT DEFAULT '',
  cta_label TEXT DEFAULT 'Shop Offer Now',
  cta_url TEXT DEFAULT '',
  product_ids UUID[] DEFAULT ARRAY[]::UUID[],
  audience_sources TEXT[] DEFAULT ARRAY[]::TEXT[],
  audience_filter JSONB DEFAULT '{}'::jsonb,
  provider_mode TEXT DEFAULT 'auto',
  status TEXT DEFAULT 'draft',
  total_count INTEGER DEFAULT 0,
  sent_count INTEGER DEFAULT 0,
  failed_count INTEGER DEFAULT 0,
  pending_count INTEGER DEFAULT 0,
  last_error TEXT DEFAULT NULL,
  started_at TIMESTAMPTZ DEFAULT NULL,
  completed_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.email_campaign_recipients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id UUID NOT NULL REFERENCES public.email_campaigns(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  name TEXT DEFAULT '',
  source_type TEXT DEFAULT 'manual',
  source_ref_id TEXT DEFAULT NULL,
  context_meta JSONB DEFAULT '{}'::jsonb,
  status TEXT DEFAULT 'pending',
  provider_used TEXT DEFAULT NULL,
  message_id TEXT DEFAULT NULL,
  error_message TEXT DEFAULT NULL,
  sent_at TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (campaign_id, email)
);

CREATE INDEX IF NOT EXISTS idx_email_campaigns_created_at
  ON public.email_campaigns (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_campaign_recipients_campaign_status
  ON public.email_campaign_recipients (campaign_id, status);

CREATE INDEX IF NOT EXISTS idx_email_campaign_recipients_sent_at
  ON public.email_campaign_recipients (sent_at DESC);

-- RLS & Public Data Lock (SEC1-SEC3)
ALTER TABLE public.email_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_campaign_recipients ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.email_campaigns FROM anon, authenticated;
REVOKE ALL ON public.email_campaign_recipients FROM anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_campaigns TO authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_campaign_recipients TO authenticated, service_role;

DROP POLICY IF EXISTS "Admin all email_campaigns" ON public.email_campaigns;
CREATE POLICY "Admin all email_campaigns"
  ON public.email_campaigns FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "Admin all email_campaign_recipients" ON public.email_campaign_recipients;
CREATE POLICY "Admin all email_campaign_recipients"
  ON public.email_campaign_recipients FOR ALL
  TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());
