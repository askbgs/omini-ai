-- Speech is now turned into text on our own server (TinyASR) unless an administrator chooses otherwise. Whatever was chosen before gives way once.
DELETE FROM "system_settings" WHERE "key" = 'speech';
