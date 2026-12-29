-- About a year of a busy platform: 500 workspaces, 1,000 people, 3.5 million rows. For an empty test database only.
-- Workspace 1 is much larger than the others, because one large customer finds the slow queries first.
\set ON_ERROR_STOP on
DO $$ BEGIN IF EXISTS (SELECT 1 FROM users) THEN RAISE EXCEPTION 'only for an empty database'; END IF; END $$;
SET synchronous_commit = off;
CREATE FUNCTION pg_temp.k(t text, i bigint) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT overlay(overlay(md5(t || i) PLACING '4' FROM 13) PLACING '8' FROM 17)::uuid $$;
CREATE FUNCTION pg_temp.org(seed double precision) RETURNS int LANGUAGE sql IMMUTABLE AS $$ SELECT 1 + floor(500 * power(seed, 3))::int $$;
CREATE FUNCTION pg_temp.ago() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT now() - random() * interval '365 days' $$;

INSERT INTO users (id, email, name, password_hash, email_verified_at, platform_role, created_at) SELECT pg_temp.k('u', i), 'load' || i || '@example.lk', 'Person ' || i, 'x', now(), CASE WHEN i = 1 THEN 'ADMIN' ELSE 'USER' END::"PlatformRole", pg_temp.ago() FROM generate_series(1, 1000) i;
INSERT INTO sessions (user_id, token_hash, expires_at) SELECT pg_temp.k('u', i), encode(sha256(convert_to('load-session-' || i, 'UTF8')), 'hex'), now() + interval '30 days' FROM generate_series(1, 1000) i;
INSERT INTO organizations (id, name, created_at) SELECT pg_temp.k('o', i), 'Workspace ' || i, pg_temp.ago() FROM generate_series(1, 500) i;
INSERT INTO organization_members (organization_id, user_id, role_id) SELECT pg_temp.k('o', 1 + (i - 1) % 500), pg_temp.k('u', i), (SELECT id FROM roles WHERE key = CASE WHEN i <= 500 THEN 'OWNER' ELSE 'ADMIN' END AND organization_id IS NULL) FROM generate_series(1, 1000) i;
INSERT INTO subscriptions (organization_id, plan_id) SELECT pg_temp.k('o', i), (SELECT id FROM plans WHERE key = 'BUSINESS') FROM generate_series(1, 500) i;

INSERT INTO credit_wallets (id, organization_id, balance) SELECT pg_temp.k('w', i), pg_temp.k('o', i), 0 FROM generate_series(1, 500) i;
INSERT INTO credit_transactions (organization_id, wallet_id, type, amount, balance_after, module, idempotency_key, created_at)
  SELECT pg_temp.k('o', o), pg_temp.k('w', o), CASE WHEN i % 100 = 0 THEN 'PURCHASE' ELSE 'USAGE_SETTLEMENT' END::"CreditTransactionType", CASE WHEN i % 100 = 0 THEN 1000000 ELSE -500 END, 0, 'chat', 'load' || i, pg_temp.ago() FROM (SELECT i, pg_temp.org(random()) o FROM generate_series(1, 800000) i) x;
UPDATE credit_wallets w SET balance = s.n FROM (SELECT wallet_id, sum(amount) n FROM credit_transactions GROUP BY 1) s WHERE s.wallet_id = w.id;
INSERT INTO usage_records (organization_id, user_id, module, provider, model, status, error_code, input_tokens, output_tokens, cost_usd, millicredits, first_token_ms, duration_ms, request_id, created_at)
  SELECT pg_temp.k('o', o), pg_temp.k('u', o), (ARRAY['chat','agent','image','whatsapp','workflow'])[1 + i % 5], 'OPENROUTER', 'model-' || i % 12, CASE WHEN i % 60 = 0 THEN 'FAILED' ELSE 'COMPLETE' END::"MessageStatus", CASE WHEN i % 60 = 0 THEN 'AI_UNAVAILABLE' END, 900, 300, 0.0004, 500, 400 + i % 900, 1500 + i % 9000, 'load', pg_temp.ago() FROM (SELECT i, pg_temp.org(random()) o FROM generate_series(1, 800000) i) x;

INSERT INTO conversations (id, organization_id, user_id, title, last_message_at, created_at) SELECT pg_temp.k('c', i), pg_temp.k('o', o), pg_temp.k('u', o), 'Conversation about orders ' || i, a, a FROM (SELECT i, pg_temp.org(((i * 7919) % 40000) / 40000.0) o, pg_temp.ago() a FROM generate_series(1, 40000) i) x;
INSERT INTO conversation_messages (id, organization_id, conversation_id, parent_id, role, content, status, created_at)
  SELECT pg_temp.k('m', c * 100::bigint + n), v.organization_id, v.id, CASE WHEN n > 1 THEN pg_temp.k('m', c * 100::bigint + n - 1) END, CASE WHEN n % 2 = 1 THEN 'USER' ELSE 'ASSISTANT' END::"MessageRole", repeat('A sentence about the shop and its customers. ', 12), 'COMPLETE', v.created_at + n * interval '1 minute' FROM generate_series(1, 40000) c JOIN conversations v ON v.id = pg_temp.k('c', c) CROSS JOIN generate_series(1, 14) n;
UPDATE conversations v SET active_leaf_id = pg_temp.k('m', c * 100::bigint + 14) FROM generate_series(1, 40000) c WHERE v.id = pg_temp.k('c', c);

INSERT INTO notifications (user_id, type, params, created_at) SELECT pg_temp.k('u', 1 + i % 1000), 'credits.granted', '{"credits":"500"}', pg_temp.ago() FROM generate_series(1, 200000) i;
INSERT INTO audit_logs (organization_id, actor_id, actor_name, action, created_at) SELECT pg_temp.k('o', o), pg_temp.k('u', o), 'Person ' || o, (ARRAY['org.updated','member.invited','chat.shared','agent.updated'])[1 + i % 4], pg_temp.ago() FROM (SELECT i, pg_temp.org(random()) o FROM generate_series(1, 400000) i) x;

INSERT INTO whatsapp_connections (id, organization_id, name, waba_id, app_id, verify_token) SELECT pg_temp.k('wc', i), pg_temp.k('o', i), 'Shop', 'waba' || i, 'app', 'verify' || i FROM generate_series(1, 100) i;
INSERT INTO whatsapp_phone_numbers (id, organization_id, connection_id, meta_id, display_number, name) SELECT pg_temp.k('wn', i), pg_temp.k('o', i), pg_temp.k('wc', i), 'meta' || i, '+94 77 000 ' || i, 'Shop' FROM generate_series(1, 100) i;
INSERT INTO whatsapp_contacts (id, organization_id, phone, name, created_at) SELECT pg_temp.k('wk', i), pg_temp.k('o', 1 + (i % 100) * (i % 3)/2 % 100), (94770000000 + i)::text, 'Customer ' || i, pg_temp.ago() FROM generate_series(1, 40000) i;
INSERT INTO whatsapp_conversations (id, organization_id, number_id, contact_id, preview, last_customer_at, last_message_at) SELECT pg_temp.k('wv', i), k.organization_id, n.id, k.id, 'Is it still there?', a, a FROM (SELECT i, pg_temp.ago() a FROM generate_series(1, 40000) i) x JOIN whatsapp_contacts k ON k.id = pg_temp.k('wk', i) JOIN whatsapp_phone_numbers n ON n.organization_id = k.organization_id;
INSERT INTO whatsapp_messages (organization_id, conversation_id, direction, author, meta_id, kind, text, status, sent_at, created_at) SELECT v.organization_id, v.id, CASE WHEN n % 2 = 1 THEN 'IN' ELSE 'OUT' END::"WaDirection", CASE WHEN n % 2 = 1 THEN 'CUSTOMER' ELSE 'AI' END::"WaAuthor", 'mid' || n || v.id, 'text', 'Is the blue one still there?', CASE WHEN n % 2 = 1 THEN 'RECEIVED' ELSE 'READ' END::"WaStatus", v.last_message_at - n * interval '1 minute', v.last_message_at - n * interval '1 minute' FROM whatsapp_conversations v CROSS JOIN generate_series(1, 10) n;

INSERT INTO workflows (id, organization_id, name, draft, public_token) SELECT pg_temp.k('f', i), pg_temp.k('o', 1 + i % 500), 'Orders ' || i, '{"nodes":[],"edges":[]}', 'load' || i FROM generate_series(1, 2000) i;
INSERT INTO workflow_runs (organization_id, workflow_id, trigger, status, created_at, finished_at) SELECT f.organization_id, f.id, 'form', CASE WHEN n % 20 = 0 THEN 'FAILED' ELSE 'COMPLETE' END::"WorkflowRunStatus", a, a + interval '4 seconds' FROM (SELECT n, 1 + floor(2000 * power(random(), 3))::int i, pg_temp.ago() a FROM generate_series(1, 200000) n) x JOIN workflows f ON f.id = pg_temp.k('f', i);
INSERT INTO media_assets (organization_id, user_id, kind, origin, name, storage_key, mime_type, size, created_at) SELECT pg_temp.k('o', o), pg_temp.k('u', o), 'IMAGE', 'GENERATED', 'Poster ' || i, 'load/' || i, 'image/png', 900000, pg_temp.ago() FROM (SELECT i, pg_temp.org(random()) o FROM generate_series(1, 100000) i) x;
INSERT INTO personal_tasks (organization_id, user_id, title, created_at) SELECT pg_temp.k('o', o), pg_temp.k('u', o), 'Call customer ' || i, pg_temp.ago() FROM (SELECT i, pg_temp.org(random()) o FROM generate_series(1, 50000) i) x;
ANALYZE;
