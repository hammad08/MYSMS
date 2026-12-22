/** Only the last 4 digits survive. Anything with fewer than 5 digits is fully masked. */
export function maskPhone(value: string | null | undefined): string {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length < 5) return '****';
  return '*'.repeat(digits.length - 4) + digits.slice(-4);
}

/** CNIC shown as *****-*******-X (last digit only), the format the API contract uses. */
export function maskCnic(value: string | null | undefined): string | null {
  const digits = String(value ?? '').replace(/\D/g, '');
  if (digits.length !== 13) return null;
  return `*****-*******-${digits.slice(-1)}`;
}
