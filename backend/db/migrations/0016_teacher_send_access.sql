-- 0016_teacher_send_access
-- An admin chooses for each teacher what they may send to parents: results, the diary, notices. One flag covered the last two before,
-- and results were for admins only. Whoever had the flag keeps the diary and notices; nobody gets results by this migration.
ALTER TABLE staff_profiles ADD COLUMN can_send_results boolean NOT NULL DEFAULT false;
ALTER TABLE staff_profiles ADD COLUMN can_send_diary boolean NOT NULL DEFAULT false;
ALTER TABLE staff_profiles ADD COLUMN can_send_notices boolean NOT NULL DEFAULT false;
UPDATE staff_profiles SET can_send_diary = true, can_send_notices = true WHERE can_send;

ALTER TABLE staff_profiles DROP CONSTRAINT staff_profiles_can_send_teacher_only;
ALTER TABLE staff_profiles DROP COLUMN can_send;
-- Only teachers carry the flags (admins can always send; a gate account never can).
ALTER TABLE staff_profiles ADD CONSTRAINT staff_profiles_can_send_teacher_only CHECK (role = 'teacher' OR NOT (can_send_results OR can_send_diary OR can_send_notices));
