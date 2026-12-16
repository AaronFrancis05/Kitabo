-- B19 · the opt-in SEC-48 needs before B24 sends any template (plan D6).
-- Alone in its own migration: a new enum value can't be used in the transaction that adds it.
alter type public.consent_kind add value if not exists 'wa_templates';
