import { diaryVariables, noticeVariables, outcomeLabel, percentLabel, resultVariables, singleLine, termLabel } from './variables';
import { assertTemplateVariables, placeholderStats, DEFAULT_TEMPLATE_TEXT, TEMPLATES, variableProblems } from './templates.registry';

describe('language-aware variables', () => {
  it('sends Urdu words for term and outcome in ur, English in en', () => {
    expect(termLabel(1, 'ur')).toBe('ٹرم 1');
    expect(termLabel(3, 'en')).toBe('Term 3');
    expect(outcomeLabel('PASS', 'ur')).toBe('کامیاب');
    expect(outcomeLabel('FAIL', 'ur')).toBe('ناکام');
    expect(outcomeLabel('FAIL', 'en')).toBe('FAIL');
  });
  it('builds the seven result variables in design order', () => {
    const v = resultVariables({ school: 'GVPS', term: 2, student: 'Ayesha Khan', className: '5', section: 'A', outcome: 'PASS', percentage: '78.5', language: 'ur' });
    expect(v).toEqual(['GVPS', 'ٹرم 2', 'Ayesha Khan', '5', 'A', 'کامیاب', '78.50%']);
    expect(v).toHaveLength(TEMPLATES.result_report.variableCount);
  });
  it('flattens line breaks and rejects empty values', () => {
    expect(singleLine('a\r\nb\tc     d')).toBe('a b c d');
    expect(noticeVariables({ school: 'S', title: 'T', text: 'line1\n\nline2' })[2]).toBe('line1 line2');
    expect(() => diaryVariables({ school: 'S', student: '', className: '5', section: 'A', date: 'x' })).toThrow(/student/);
    expect(percentLabel('78.50%')).toBe('78.50%');
  });
});

describe('template registry', () => {
  it('rejects a wrong count, a newline, a tab, 4 spaces and an empty value', () => {
    expect(variableProblems(['a', 'b'], 3)[0]).toMatch(/expected 3/);
    expect(variableProblems(['a', 'b\nc', 'd'], 3)[0]).toMatch(/variable 2/);
    expect(variableProblems(['a', 'b\tc', 'd'], 3)).toHaveLength(1);
    expect(variableProblems(['a', 'b    c', 'd'], 3)).toHaveLength(1);
    expect(variableProblems(['a', ' ', 'd'], 3)).toHaveLength(1);
    expect(variableProblems(['a', 'b   c', 'd'], 3)).toEqual([]);
    expect(() => assertTemplateVariables('nope', [])).toThrow();
    expect(() => assertTemplateVariables('school_notice', ['a', 'b'])).toThrow();
    expect(assertTemplateVariables('school_notice', ['a', 'b', 'c']).header).toBe('none');
  });
  it('the default texts use exactly the registered number of placeholders, in order', () => {
    for (const [name, byLang] of Object.entries(DEFAULT_TEMPLATE_TEXT)) {
      for (const [lang, t] of Object.entries(byLang)) {
        const s = placeholderStats(t.body);
        expect({ name, lang, ...s }).toEqual({ name, lang, count: TEMPLATES[name].variableCount, contiguous: true });
        expect(t.samples).toHaveLength(TEMPLATES[name].variableCount);
        expect(variableProblems(t.samples, TEMPLATES[name].variableCount)).toEqual([]);
      }
    }
  });
});
