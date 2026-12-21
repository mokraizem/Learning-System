-- Bank details moved from one free-text setting to "bank_details". PalPay uses its own setting (default in code).
INSERT INTO "platform_settings" ("key", "value")
SELECT 'bank_details', "value" FROM "platform_settings" WHERE "key" = 'payment_instructions' AND trim("value") <> ''
ON CONFLICT ("key") DO NOTHING;
