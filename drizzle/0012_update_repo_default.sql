-- rc.2: the Update Center now reads releases from the stable repository. Installations that still carry the ORIGINAL default (set by migration 0010) are moved to it;
-- a repository an administrator chose on purpose is left alone. Nothing else in the setting changes.
UPDATE "sys_settings" SET "value" = jsonb_set("value", '{repo}', '"abdobadran11/POMS-V4-STABLE"'::jsonb) WHERE "key" = 'update' AND "value"->>'repo' = 'abdobadran11/POMS-Enterprise';
