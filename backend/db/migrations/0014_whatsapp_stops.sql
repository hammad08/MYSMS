-- 0014_whatsapp_stops: a STOP reply belongs to the number, not to the guardian row that carried it at the time.
-- Changing a parent's number overwrites that row, so without this table the STOP was forgotten when the old number came back.

CREATE TABLE whatsapp_stops (
  school_id        uuid NOT NULL REFERENCES schools(id),
  whatsapp_number  text NOT NULL CHECK (whatsapp_number ~ '^\+[1-9][0-9]{7,14}$'),
  stopped_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (school_id, whatsapp_number)
);

INSERT INTO whatsapp_stops (school_id, whatsapp_number, stopped_at)
  SELECT school_id, whatsapp_number, max(COALESCE(opted_out_at, updated_at)) FROM guardians WHERE opt_out_source = 'stop_reply' GROUP BY 1, 2;

ALTER TABLE whatsapp_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE whatsapp_stops FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON whatsapp_stops USING (school_id = app_school_id() OR app_role() = 'system') WITH CHECK (school_id = app_school_id() OR app_role() = 'system');
GRANT SELECT, INSERT ON whatsapp_stops TO app_api;
