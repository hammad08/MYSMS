/**
 * Re-export of the shared sanitiser (src/common/pdf-text). Urdu/Arabic-script characters are kept;
 * control and bidi-control characters are stripped; anything else the fonts cannot draw becomes '?'.
 */
export { sanitiseForPdf, latin1, latinOrArabic } from '../common/pdf-text/pdf-text.sanitise';
export type { CanEncode } from '../common/pdf-text/pdf-text.sanitise';
