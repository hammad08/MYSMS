/**
 * The class for a text that already says "Class": schools call a class "5" or "Class 5", and "Class Class 5" must not be
 * printed or sent. Only a number or a single word is left over; "Class of 2030" stays as it is.
 */
export const afterClass = (name: string): string => name.replace(/^\s*(?:class|جماعت|کلاس)\s+(?=\d|\S+\s*$)/i, '');
