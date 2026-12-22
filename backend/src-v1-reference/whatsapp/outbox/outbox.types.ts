import { WhatsAppApiClient } from '../config/whatsapp-api.client';

export type BatchKind = 'report' | 'notice' | 'diary';
export type OutboxStatus = 'pending' | 'queued' | 'sent' | 'delivered' | 'read' | 'failed';

export const OUTBOX_QUEUE_NAME = 'whatsapp-outbox';
export const OUTBOX_QUEUE = Symbol('OUTBOX_QUEUE');
export const MAX_ATTEMPTS = 5;
export const BACKOFF_BASE_MS = 2000;
export const DEFAULT_SEND_RATE = 10;
/** Statuses a message has reached once Meta accepted it. Such rows are never sent again. */
export const FINAL_SENT: OutboxStatus[] = ['sent', 'delivered', 'read'];
export const STATUSES: OutboxStatus[] = ['pending', 'queued', 'sent', 'delivered', 'read', 'failed'];

/** Job data holds the outbox row id and nothing else (no token, phone number or message content). */
export interface OutboxJobData { outboxId: string }

/** Minimal producer interface; the BullMQ implementation lives in outbox.queue.ts. */
export interface OutboxQueue {
  add(outboxId: string): Promise<void>;
  addBulk(outboxIds: string[]): Promise<void>;
}

export interface EnqueueItem {
  studentId: string;
  guardianId: string;
  toE164: string;
  templateId: string;
  /** Per-student payload. `components` (Meta template components) is sent as is. */
  payload: Record<string, unknown>;
  /** Notice id, diary publish id or result snapshot id. */
  contentId: string;
  /** Term id (reports) or ISO date (diary). Empty for notices. */
  termOrDate?: string;
}

export interface EnqueueMeta {
  createdBy: string;
  audience: Record<string, unknown>;
  sessionId?: string | null;
  termId?: string | null;
}

export interface EnqueueResult {
  batch_id: string;
  created: number;
  skipped_duplicates: number;
  skipped: { student_id: string; guardian_id: string; reason: 'already_sent_or_queued'; status: OutboxStatus }[];
}

export interface SendTemplateArgs {
  phoneNumberId: string;
  accessToken: string;
  /** Digits only (no leading +), as the Cloud API expects. */
  to: string;
  templateName: string;
  language: string;
  components: unknown[];
}

/** The injectable WhatsApp client, extended with the send call used by the worker. */
export interface WhatsAppSendClient extends WhatsAppApiClient {
  sendTemplate(args: SendTemplateArgs): Promise<{ messageId: string }>;
}

/** Thrown by a client. `httpStatus` is absent for network errors. Messages must not contain the token. */
export class WhatsAppSendError extends Error {
  constructor(message: string, readonly httpStatus?: number, readonly metaCode?: string | number) {
    super(message);
    this.name = 'WhatsAppSendError';
  }
}

/** Thrown by the handler to make BullMQ retry with backoff. */
export class TransientSendError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = 'TransientSendError';
  }
}

/** error_code values after which "retry" is pointless until someone fixes the data. */
export const PERMANENT_CODES = new Set<string>([
  'INVALID_NUMBER', 'TEMPLATE_NOT_APPROVED', 'TEMPLATE_NOT_FOUND', 'TEMPLATE_PARAMS_INVALID', 'PERMANENT_ERROR',
]);
export const isRetryableCode = (code: string | null | undefined): boolean => !code || !PERMANENT_CODES.has(code);
