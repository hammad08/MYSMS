import { Lang } from '../templates.registry';

/** DI token. Production binds HttpMetaClient; tests bind HttpMetaClient pointed at the FakeMeta server. Nothing else may reach Meta. */
export const META_CLIENT = Symbol('META_CLIENT');

export interface MetaCredentials {
  phoneNumberId: string;
  wabaId: string | null;
  accessToken: string;
  apiVersion: string;
}

export interface SendTemplateInput {
  /** E.164 with the leading plus; the client strips it as Graph expects. */
  to: string;
  templateName: string;
  language: Lang;
  variables: string[];
  document?: { mediaId: string; filename: string };
  /** Opaque id of this send attempt. Meta returns it in the status webhooks (biz_opaque_callback_data). */
  callbackData?: string;
}

export interface TemplateSubmission {
  name: string;
  language: Lang;
  category: string;
  body: string;
  footer?: string | null;
  headerDocument: boolean;
  samples: string[];
}

export interface RemoteTemplate { id: string; name: string; language: string; status: string; rejectedReason?: string | null }

export interface MetaClient {
  uploadMedia(c: MetaCredentials, f: { data: Buffer; filename: string; mimeType: string }): Promise<{ mediaId: string }>;
  sendTemplate(c: MetaCredentials, m: SendTemplateInput): Promise<{ messageId: string }>;
  createTemplate(c: MetaCredentials, t: TemplateSubmission): Promise<{ id: string; status: string }>;
  listTemplates(c: MetaCredentials): Promise<RemoteTemplate[]>;
}

export type FailureCode =
  | 'RATE_LIMITED' | 'SERVER_ERROR' | 'NETWORK_ERROR' | 'TRANSIENT_ERROR'
  | 'DELIVERY_UNKNOWN'
  | 'INVALID_NUMBER' | 'TEMPLATE_NOT_APPROVED' | 'TEMPLATE_PARAMS_INVALID' | 'AUTH_ERROR' | 'NOT_DELIVERED' | 'MEDIA_ERROR' | 'PERMANENT_ERROR';

/** A failed Meta call. `retryable` is the whole retry policy: true = try again with backoff, false = stop and wait for a manual retry. */
export class MetaApiError extends Error {
  constructor(
    message: string,
    readonly code: FailureCode,
    readonly retryable: boolean,
    readonly httpStatus?: number,
    readonly metaCode?: number,
    readonly retryAfterMs?: number,
    /** The request may have reached Meta, but no usable answer came back. */
    readonly outcomeUnknown = false,
  ) {
    super(message);
    this.name = 'MetaApiError';
  }
}
