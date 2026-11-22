import { z } from 'zod';

import { MoneySchema } from './parking.js';
import { contractsRegistry } from './registry.js';
import { message } from './validation.js';

/**
 * Extending a stay under way (5A.5): a booking of its own that starts where the stay ends, on the same
 * space, for the same driver and car. It is held, paid for and confirmed like any booking, priced as a
 * stay of its own (the daily cap doesn't span the join), with its own payment, owners' shares and
 * transfer. The owner's gap comes once, after the last piece (the parent's is waived while a live
 * extension stands). The server finds the parent from the driver's own booking: a client never names
 * what a booking carries on from.
 */
export const EXTENSION_MINUTES = [30, 60, 120, 240] as const;

/** Why an option can't be taken: the space is booked right after, or the parking closes by then. */
export const EXTENSION_UNAVAILABLE = ['taken', 'closed'] as const;
export const ExtensionUnavailableSchema = z
  .enum(EXTENSION_UNAVAILABLE)
  .register(contractsRegistry, { id: 'ExtensionUnavailable' });
export type ExtensionUnavailable = z.infer<typeof ExtensionUnavailableSchema>;

export const ExtensionOptionSchema = z
  .object({
    minutes: z.int().positive(),
    /** Where the stay would then end. */
    end: z.iso.datetime(),
    /** What the extra time costs, as a stay of its own. */
    total: MoneySchema,
    unavailable: ExtensionUnavailableSchema.nullable(),
  })
  .register(contractsRegistry, { id: 'ExtensionOption' });
export type ExtensionOption = z.infer<typeof ExtensionOptionSchema>;

/** What a driver may extend a stay by, and what each costs. */
export const BookingExtensionSchema = z
  .object({
    /** Where the extra time would start: the end of the stay as booked. */
    start: z.iso.datetime(),
    options: z.array(ExtensionOptionSchema).max(EXTENSION_MINUTES.length),
  })
  .register(contractsRegistry, { id: 'BookingExtension' });
export type BookingExtension = z.infer<typeof BookingExtensionSchema>;

export const BookingExtendInputSchema = z
  .object({
    minutes: z
      .int(message('invalid'))
      .refine((minutes) => (EXTENSION_MINUTES as readonly number[]).includes(minutes), {
        message: message('invalid'),
      }),
  })
  .strict()
  .register(contractsRegistry, { id: 'BookingExtendInput' });
export type BookingExtendInput = z.infer<typeof BookingExtendInputSchema>;

/** The `code`s the extension routes answer with besides the booking routes' usual ones. */
export const EXTENSION_ERROR_CODES = [
  /** Not a booking that stands and is under way. */
  'EXTENSION_NOT_ALLOWED',
  /** One already stands (it is confirmed): the extension is extended from its own page. */
  'EXTENSION_EXISTS',
] as const;
export type ExtensionErrorCode = (typeof EXTENSION_ERROR_CODES)[number];

/** Whether a booking may be extended now: confirmed, begun and not over. */
export function canExtendStay(
  booking: { status: string; startsAt: Date; endsAt: Date },
  now: Date,
): boolean {
  return booking.status === 'confirmed' && booking.startsAt <= now && now < booking.endsAt;
}
