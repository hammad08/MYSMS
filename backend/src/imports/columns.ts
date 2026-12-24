export type Field =
  | 'admission_no' | 'name' | 'gender' | 'date_of_birth' | 'class' | 'section' | 'roll_no' | 'father_name' | 'father_cnic' | 'guardian_name'
  | 'whatsapp_number' | 'whatsapp_opt_in' | 'preferred_language' | 'address' | 'monthly_fee' | 'fee_discount';

export interface Column {
  field: Field; title: string; required: boolean; width: number;
  /** Other headings schools use for it, as `headingKey` writes them. */
  also: string[];
  help: string;
}

/** The columns of the template, in its order. */
export const COLUMNS: Column[] = [
  { field: 'admission_no', title: 'Admission No', required: false, width: 16, also: ['admissionnumber', 'admno', 'admissionid', 'grno', 'regno', 'registrationno'], help: 'Leave empty to get the next number automatically.' },
  { field: 'name', title: 'Student Name', required: true, width: 24, also: ['name', 'fullname', 'studentfullname', 'nameofstudent'], help: 'Full name.' },
  { field: 'gender', title: 'Gender', required: true, width: 10, also: ['sex', 'mf'], help: 'M or F.' },
  { field: 'date_of_birth', title: 'Date of Birth', required: true, width: 15, also: ['dob', 'birthdate', 'dateofbirthddmmyyyy'], help: 'Day first: 25/03/2015. 2015-03-25 also works.' },
  { field: 'class', title: 'Class', required: true, width: 12, also: ['classname', 'grade'], help: 'A class of the current session, written as in the app.' },
  { field: 'section', title: 'Section', required: true, width: 10, also: ['sectionname', 'sec'], help: 'A section of that class.' },
  { field: 'roll_no', title: 'Roll No', required: false, width: 9, also: ['rollnumber', 'roll'], help: 'A number, used once in each section.' },
  { field: 'father_name', title: 'Father Name', required: true, width: 24, also: ['fathersname', 'fname', 'fatherfullname'], help: 'Full name.' },
  { field: 'father_cnic', title: 'Father CNIC', required: true, width: 18, also: ['fatherscnic', 'cnic', 'fathercnicno', 'cnicno', 'fathercnicnumber'], help: '13 digits, for example 35202-1234567-1. Children with the same number are linked as one family.' },
  { field: 'guardian_name', title: 'Guardian Name', required: false, width: 24, also: ['guardian', 'guardiansname'], help: 'Only when somebody other than the father is the contact.' },
  { field: 'whatsapp_number', title: 'WhatsApp Number', required: true, width: 18, also: ['whatsapp', 'whatsappno', 'parentwhatsapp', 'parentwhatsappnumber', 'fatherwhatsapp', 'mobile', 'mobileno', 'phone', 'phoneno', 'contactno'], help: 'The parent\'s number, for example 03001234567.' },
  { field: 'whatsapp_opt_in', title: 'WhatsApp Permission', required: false, width: 20, also: ['permission', 'whatsappconsent', 'consent', 'whatsappoptin', 'optin'], help: 'Yes only when the parent has agreed to get messages. Empty means no permission, and then nothing is sent.' },
  { field: 'preferred_language', title: 'Message Language', required: false, width: 18, also: ['language', 'preferredlanguage'], help: 'English or Urdu. Empty means the language of the school.' },
  { field: 'address', title: 'Address', required: false, width: 32, also: ['homeaddress'], help: 'Home address.' },
  { field: 'monthly_fee', title: 'Monthly Fee', required: false, width: 14, also: ['fee', 'fees', 'monthlyfees', 'feepermonth', 'tuitionfee'], help: 'In whole rupees, before the discount, for example 3500. Only admins see it.' },
  { field: 'fee_discount', title: 'Discount', required: false, width: 12, also: ['feediscount', 'monthlydiscount', 'concession', 'feeconcession'], help: 'Rupees off the monthly fee, for example 500, not a percentage. Empty means 0.' },
];

export const COLUMN = Object.fromEntries(COLUMNS.map((c) => [c.field, c])) as Record<Field, Column>;

/** "Father's CNIC *" -> "fatherscnic" */
export const headingKey = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const BY_HEADING = new Map(COLUMNS.flatMap((c) => [headingKey(c.title), ...c.also].map((k) => [k, c.field] as const)));
export const fieldOfHeading = (s: string): Field | undefined => BY_HEADING.get(headingKey(s));
