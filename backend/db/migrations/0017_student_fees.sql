-- 0017_student_fees: what a student pays each month and the discount on it, both in whole rupees. Only admins see them (student.view.ts).
-- No fee means that none was entered yet, which is not the same as a fee of 0.

ALTER TABLE students ADD COLUMN monthly_fee integer CHECK (monthly_fee BETWEEN 0 AND 9999999);
ALTER TABLE students ADD COLUMN fee_discount integer NOT NULL DEFAULT 0 CHECK (fee_discount >= 0);
ALTER TABLE students ADD CONSTRAINT students_discount_within_fee CHECK (fee_discount <= COALESCE(monthly_fee, 0));
