ALTER TABLE public.tickets
ADD COLUMN IF NOT EXISTS photo_url text;

INSERT INTO storage.buckets (id, name, public)
VALUES ('ticket-photos', 'ticket-photos', true)
ON CONFLICT (id)
DO UPDATE SET public = EXCLUDED.public;
