-- The platform's margin on provider cost goes from 30% to 20%. Every other AI setting stays as it is.
INSERT INTO "system_settings" ("key", "value") VALUES ('ai', '{"marginPercent": 20}')
ON CONFLICT ("key") DO UPDATE SET "value" = "system_settings"."value" || '{"marginPercent": 20}';
