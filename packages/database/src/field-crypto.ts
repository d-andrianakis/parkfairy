import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
/** Set on both sides: Node would otherwise accept a tag cut down to 4 bytes. */
const TAG_BYTES = 16;
const VERSION = 'v1';

export interface FieldCrypto {
  /** `context` binds the value to its owner and field, so a copied cell won't decrypt elsewhere. */
  encrypt(value: string, context: string): string;
  decrypt(stored: string, context: string): string;
  /**
   * A keyed hash of the value, hex: equal values compare equal (a unique index can use it) while
   * the value itself can't be read back, nor guessed without the key.
   */
  hash(value: string, context: string): string;
}

/**
 * The key as `loadEnv` left it: 32 bytes, or derived from the session secret on this machine. Each
 * use has its own `label`, so two keys derived from one secret are never the same key: the owners'
 * tax data (`owner-data`, the API only) and other sites' calendar addresses (`calendar-urls`, the
 * API and the worker), so the worker never holds the key to tax numbers (security review, 5A.7).
 */
export function fieldKey(
  base64Key: string | undefined,
  fallbackSecret: string,
  label: 'owner-data' | 'calendar-urls' = 'owner-data',
): Buffer {
  return base64Key
    ? Buffer.from(base64Key, 'base64')
    : createHash('sha256').update(`${label}:${fallbackSecret}`).digest();
}

/**
 * Tax numbers and birth dates (`OWNER_DATA_KEY`), and other sites' calendar addresses (5A.7,
 * `CALENDAR_URL_KEY`, a key of their own), encrypted before they reach the database, so a leaked
 * dump or backup doesn't hold them in the clear. Here rather than in the API because the worker
 * reads the calendar addresses too. The version lets a later key or scheme sit beside this
 * one during a rotation.
 */
export function createFieldCrypto(key: Buffer): FieldCrypto {
  if (key.length !== 32) throw new Error('The owner data key must be 32 bytes');
  return {
    encrypt(value, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
      cipher.setAAD(Buffer.from(context));
      const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
      return [VERSION, iv, cipher.getAuthTag(), data]
        .map((part) => (typeof part === 'string' ? part : part.toString('base64url')))
        .join('.');
    },
    decrypt(stored, context) {
      const [version, iv, tag, data] = stored.split('.');
      if (version !== VERSION || !iv || !tag || data === undefined) {
        throw new Error('Unreadable encrypted value');
      }
      const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'base64url'), {
        authTagLength: TAG_BYTES,
      });
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([
        decipher.update(Buffer.from(data, 'base64url')),
        decipher.final(),
      ]).toString('utf8');
    },
    hash(value, context) {
      return createHmac('sha256', key).update(`${context}\u0000${value}`).digest('hex');
    },
  };
}
