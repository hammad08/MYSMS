import { ApiError } from '../common/errors/api-error';

/** 409 with the contract code `locked`: a published term (or scheme) cannot change until an admin unpublishes it. */
export const locked = (message: string, details: unknown[] = []) => new ApiError(409, 'locked', message, details);

export interface MissingCell { enrollment_id: string; student_id?: string; student_name?: string; class_subject_id: string; subject_name?: string }

/** 422 with the contract code `incomplete_results`: some subject has neither a mark nor ABS. Nothing may be sent or printed. */
export const incompleteResults = (message: string, missing: MissingCell[] = []) => new ApiError(422, 'incomplete_results', message, missing.slice(0, 200));

export const TERMS = [1, 2, 3] as const;
export type TermNo = 1 | 2 | 3;
