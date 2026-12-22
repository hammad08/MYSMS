import { ApiError, FieldError } from '../common/errors/api-error';

export type Lang = 'en' | 'ur';
export const LANGS: readonly Lang[] = ['en', 'ur'];
export type MessageKind = 'result' | 'notice' | 'diary';

export interface TemplateSpec {
  name: string;
  variableCount: number;
  header: 'none' | 'document';
  kind: MessageKind;
}

/** The four templates (each exists in en and ur). Counts and order follow the approved design and docs/meta/templates.md. */
export const TEMPLATES: Readonly<Record<string, TemplateSpec>> = {
  result_report: { name: 'result_report', variableCount: 7, header: 'document', kind: 'result' },
  school_notice: { name: 'school_notice', variableCount: 3, header: 'none', kind: 'notice' },
  school_notice_pdf: { name: 'school_notice_pdf', variableCount: 2, header: 'document', kind: 'notice' },
  daily_diary: { name: 'daily_diary', variableCount: 5, header: 'document', kind: 'diary' },
};
export const TEMPLATE_NAMES = Object.keys(TEMPLATES);

/** Meta rejects values with line breaks, tabs or runs of 4+ spaces; the design caps a value at 1024 characters. */
export const MAX_VARIABLE_LENGTH = 1024;
const BAD_WHITESPACE = /[\r\n\t\u2028\u2029\u000b\u000c]| {4,}/;

export function variableProblems(values: unknown, expected: number): string[] {
  const out: string[] = [];
  if (!Array.isArray(values)) return ['variables must be an array of strings'];
  if (values.length !== expected) out.push(`expected ${expected} variables, got ${values.length}`);
  values.forEach((v, i) => {
    if (typeof v !== 'string') out.push(`variable ${i + 1} must be a string`);
    else if (v.trim() === '') out.push(`variable ${i + 1} is empty`);
    else if (BAD_WHITESPACE.test(v)) out.push(`variable ${i + 1} contains a line break, tab or run of 4 or more spaces`);
    else if (v.length > MAX_VARIABLE_LENGTH) out.push(`variable ${i + 1} is longer than ${MAX_VARIABLE_LENGTH} characters`);
  });
  return out;
}

/** Throws a 422 for an unknown template, a wrong variable count, or a variable with a line break. `field` prefixes the error path. */
export function assertTemplateVariables(name: string, values: unknown, field = 'variables'): TemplateSpec {
  const spec = TEMPLATES[name];
  if (!spec) throw ApiError.validation([{ field: 'template_name', code: 'unknown_template', message: `Unknown template "${name}"` }]);
  const problems = variableProblems(values, spec.variableCount);
  if (problems.length) {
    throw ApiError.validation(problems.map((message): FieldError => ({ field, code: 'invalid_variables', message })));
  }
  return spec;
}

/** Default wording (docs/meta/templates.md, DRAFT: the Urdu must be approved by a native speaker before submission). */
export const DEFAULT_TEMPLATE_TEXT: Readonly<Record<string, Record<Lang, { body: string; footer: string; samples: string[] }>>> = {
  result_report: {
    en: {
      body: 'Dear Parent, this is {{1}}. The {{2}} result of {{3}} (Class {{4}}, Section {{5}}) is ready. Result: {{6}}. Overall percentage: {{7}}. The detailed result report is attached as a PDF. Thank you.',
      footer: 'Reply STOP to stop these messages.',
      samples: ['Green Valley Public School', 'Term 1', 'Ayesha Khan', '5', 'A', 'PASS', '78.50%'],
    },
    ur: {
      body: 'محترم والدین، یہ {{1}} کی طرف سے پیغام ہے۔ {{2}} کا نتیجہ، طالب علم: {{3}}، جماعت: {{4}}، سیکشن: {{5}}، نتیجہ: {{6}}، مجموعی فیصد: {{7}}۔ تفصیلی نتیجہ رپورٹ پی ڈی ایف کی صورت میں منسلک ہے۔ شکریہ۔',
      footer: 'پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔',
      samples: ['گرین ویلی پبلک اسکول', 'ٹرم 1', 'عائشہ خان', '5', 'A', 'کامیاب', '78.50%'],
    },
  },
  school_notice: {
    en: {
      body: 'Dear Parent, this is a notice from {{1}}.\n\nTitle: {{2}}\n\n{{3}}\n\nFor any questions, please contact the school office. Thank you.',
      footer: 'Reply STOP to stop these messages.',
      samples: ['Green Valley Public School', 'Parent-teacher meeting', 'A parent-teacher meeting will be held on Saturday 10 January 2027 at 10:00 am in the school hall.'],
    },
    ur: {
      body: 'محترم والدین، یہ {{1}} کی طرف سے اطلاع ہے۔\n\nعنوان: {{2}}\n\n{{3}}\n\nکسی بھی سوال کے لیے براہ کرم اسکول کے دفتر سے رابطہ کریں۔ شکریہ۔',
      footer: 'پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔',
      samples: ['گرین ویلی پبلک اسکول', 'والدین اور اساتذہ کی ملاقات', 'والدین اور اساتذہ کی ملاقات ہفتہ 10 جنوری 2027 کو صبح 10 بجے اسکول ہال میں ہوگی۔'],
    },
  },
  school_notice_pdf: {
    en: {
      body: 'Dear Parent, {{1}} has issued a notice titled {{2}}. Please read the attached PDF for the full details. Thank you.',
      footer: 'Reply STOP to stop these messages.',
      samples: ['Green Valley Public School', 'Annual sports day arrangements'],
    },
    ur: {
      body: 'محترم والدین، {{1}} نے ایک اطلاع جاری کی ہے جس کا عنوان {{2}} ہے۔ مکمل تفصیل کے لیے منسلک پی ڈی ایف ملاحظہ کریں۔ شکریہ۔',
      footer: 'پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔',
      samples: ['گرین ویلی پبلک اسکول', 'سالانہ کھیلوں کے دن کے انتظامات'],
    },
  },
  daily_diary: {
    en: {
      body: "Dear Parent, here is the daily diary from {{1}} for {{2}} (Class {{3}}, Section {{4}}) dated {{5}}. Today's homework and assignments are in the attached PDF. Please go through it with your child. Thank you.",
      footer: 'Reply STOP to stop these messages.',
      samples: ['Green Valley Public School', 'Ayesha Khan', '5', 'A', '12 January 2027'],
    },
    ur: {
      body: 'محترم والدین، یہ {{1}} کی طرف سے {{2}} (جماعت {{3}}، سیکشن {{4}}) کی {{5}} کی روزانہ ڈائری ہے۔ آج کا ہوم ورک اور اسائنمنٹس منسلک پی ڈی ایف میں موجود ہیں۔ براہ کرم اپنے بچے کے ساتھ اسے دیکھ لیں۔ شکریہ۔',
      footer: 'پیغامات بند کرنے کے لیے STOP لکھ کر بھیجیں۔',
      samples: ['گرین ویلی پبلک اسکول', 'عائشہ خان', '5', 'A', '12 جنوری 2027'],
    },
  },
};

/** Highest {{n}} used and the count of distinct placeholders, to check a body against the registry. */
export function placeholderStats(body: string): { count: number; contiguous: boolean } {
  const nums = [...new Set([...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  return { count: nums.length, contiguous: nums.every((n, i) => n === i + 1) };
}
