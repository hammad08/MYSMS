import { studentView, summaryView } from './student.view';

const student = (whatsappNumber: string | null) => ({ id: 's', name: 'Ali', dateOfBirth: new Date(0), createdAt: new Date(0), updatedAt: new Date(0), whatsappNumber, whatsappOptIn: false });

describe('the masked WhatsApp number', () => {
  it('is empty when there is no number, so the app can say so', () => {
    expect(summaryView(student(null), null).whatsapp_number_masked).toBe('');
    expect(studentView(student(null), null, 'teacher', {}).whatsapp_number_masked).toBe('');
  });

  it('shows only the last four digits otherwise', () => {
    expect(summaryView(student('+923001234567'), null).whatsapp_number_masked).toBe('********4567');
    expect(studentView(student('+923001234567'), null, 'teacher', {}).whatsapp_number_masked).toBe('********4567');
  });
});
