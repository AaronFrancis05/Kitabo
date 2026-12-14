-- B04 · migration 4: covering indexes for 3 foreign keys flagged by the hosted performance advisor
-- (lint 0001_unindexed_foreign_keys, after the first B04 push). Empty tables; no data change.
create index sources_created_by on public.sources (created_by) where created_by is not null;
create index categorization_rules_created_by on public.categorization_rules (created_by) where created_by is not null;
create index transaction_sources_business_transaction on public.transaction_sources (business_id, transaction_id);
