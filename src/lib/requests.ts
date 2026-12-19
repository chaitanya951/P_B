import { z } from 'zod';
import { captcha, uuid } from './model';
import { paperSizes, type ShopInput } from './shop';
import { MAX_FILES, uploadToken } from './uploads';
import { en } from './i18n/en';

export const statuses = ['submitted', 'viewed', 'printing', 'ready', 'completed', 'rejected', 'cancelled'] as const;
export const trackingToken = z.base64url().length(22);
export const statusSchema = z.enum(statuses);
export type Status = z.infer<typeof statusSchema>;
export const terminalStatus = (status: Status) => ['completed', 'rejected', 'cancelled'].includes(status);
export const statusNames: Record<Status, string> = en.requestStatus;
export const groups = {
  incoming: ['submitted', 'viewed'], active: ['printing', 'ready'], completed: ['completed', 'rejected', 'cancelled']
} as const;
export type Group = keyof typeof groups;
export const groupSchema = z.enum(['incoming', 'active', 'completed']);

export const preferencesSchema = z.strictObject({
  colour: z.enum(['bw', 'colour']), copies: z.int().min(1).max(999),
  paper: z.enum(paperSizes), sides: z.enum(['single', 'double']),
  pages: z.string().trim().max(160).regex(/^(?:\d{1,6}(?:\s*-\s*\d{1,6})?(?:\s*,\s*\d{1,6}(?:\s*-\s*\d{1,6})?)*)?$/),
  orientation: z.enum(['auto', 'portrait', 'landscape']),
  binding: z.boolean(), lamination: z.boolean(), instructions: z.string().trim().max(1000)
});

export type Preferences = z.infer<typeof preferencesSchema>;

export function initialPreferences(options: ShopInput['options']): Preferences {
  return { colour: 'bw', copies: 1, paper: options.paperSizes[0], sides: 'single', pages: '',
    orientation: 'auto', binding: false, lamination: false, instructions: '' };
}

export function validPreferences(input: Preferences, options: ShopInput['options'], count: number | null) {
  if (!preferencesSchema.safeParse(input).success || input.copies > options.maxCopies ||
      !options.paperSizes.includes(input.paper) || (input.colour === 'colour' && !options.colour) ||
      (input.sides === 'double' && !options.duplex) || (input.binding && !options.binding) ||
      (input.lamination && !options.lamination)) return false;
  if (!input.pages) return true;
  return input.pages.split(',').every((range) => {
    const [start, end = start] = range.split('-').map(Number);
    return start >= 1 && end >= start && (count === null || end <= count);
  });
}

export const customerDetails = z.strictObject({
  name: z.string().trim().min(1).max(100),
  mobile: z.union([z.literal(''), z.string().trim().min(7).max(24).regex(/^\+?[0-9 ()-]+$/)
    .refine((value) => value.replace(/[^0-9]/g, '').length >= 7)]),
  instructions: z.string().trim().max(1000)
});
export type CustomerDetails = z.infer<typeof customerDetails>;

export const submission = z.strictObject({
  token: uploadToken, captcha, customer: customerDetails,
  files: z.array(z.strictObject({ id: uuid, options: preferencesSchema })).min(1).max(MAX_FILES)
    .refine((files) => new Set(files.map(({ id }) => id)).size === files.length)
});

export type StatusEvent = { status: Status; created_at: string; note: string | null };
export type Tracking = { status: Status; created_at: string; events: StatusEvent[] };
export type OwnerRequest = {
  id: string; customer_name: string; customer_mobile: string | null; instructions: string | null;
  status: Status; created_at: string; file_count: number; files_expire_at: string; files_purged_at: string | null
};
export type RequestFile = {
  id: string; original_name: string; mime_type: string; size: number; page_count: number | null;
  print_options: Preferences
};
export type RequestDetails = { request: OwnerRequest; files: RequestFile[]; events: StatusEvent[] };

