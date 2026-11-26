import {
  CALENDAR_IMPORT_PROBLEMS,
  type Locale,
  SUPPORTED_LOCALES,
  VALIDATION_MESSAGES,
} from '@parkfairy/contracts';
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';

import { AUTH_ERROR_KEYS } from '@/lib/auth-errors';

import el from './el.json';
import en from './en.json';

type Catalog = { [key: string]: string | Catalog };
const catalogs: Record<Locale, Catalog> = { el, en };
const reference = flatten(en);

function flatten(catalog: Catalog, prefix = ''): Record<string, string> {
  return Object.fromEntries(
    Object.entries(catalog).flatMap(([key, value]) =>
      typeof value === 'string'
        ? [[`${prefix}${key}`, value]]
        : Object.entries(flatten(value, `${prefix}${key}.`)),
    ),
  );
}

/**
 * ICU argument names in a message. Braces at odd nesting depth open arguments
 * (`{name}`, `{role, select, ...}`); even depths are select/plural branch bodies.
 */
function icuArguments(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let i = 0; i < message.length; i++) {
    if (message[i] === '{') {
      depth++;
      if (depth % 2 === 1) {
        const match = /^\s*([A-Za-z_]\w*)/.exec(message.slice(i + 1));
        if (match?.[1]) names.add(match[1]);
      }
    } else if (message[i] === '}') {
      depth--;
    }
  }
  return [...names].sort();
}

/** Rich-text tags (`<link>…</link>`), which the component fills in with an element. */
function richTags(message: string): string[] {
  return [...new Set([...message.matchAll(/<([A-Za-z]\w*)>/g)].map((match) => match[1] ?? ''))]
    .filter(Boolean)
    .sort();
}

describe('message catalogs', () => {
  it('exist for exactly the supported locales', () => {
    expect(Object.keys(catalogs).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  });

  describe.each(Object.entries(catalogs) as [Locale, Catalog][])('%s', (locale, catalog) => {
    const messages = flatten(catalog);

    it('has exactly the reference (English) keys', () => {
      expect(Object.keys(messages).sort()).toEqual(Object.keys(reference).sort());
    });

    it('uses the same ICU arguments as English in every message', () => {
      for (const [key, message] of Object.entries(messages)) {
        expect(icuArguments(message), key).toEqual(icuArguments(reference[key] ?? ''));
      }
    });

    it('wraps exactly a name in the tags for names, which render the name and not the words', () => {
      // `placeTag` and the person tag ignore their chunks: anything else inside would be lost.
      const nameTag = /<(listing|space|place|name|person)>([\s\S]*?)<\/\1>/g;
      for (const [key, message] of Object.entries(messages)) {
        for (const [, tag, inside] of message.matchAll(nameTag)) {
          expect(inside, `${key} <${tag}>`).toMatch(/^\{[A-Za-z_]\w*\}$/);
        }
      }
    });

    it('wraps the same words in the same tags as English', () => {
      for (const [key, message] of Object.entries(messages)) {
        expect(richTags(message), key).toEqual(richTags(reference[key] ?? ''));
      }
    });

    it('has no empty messages and every message formats', () => {
      const t = createTranslator({
        locale,
        messages: catalog,
        onError: (error) => {
          throw error;
        },
      });
      for (const [key, message] of Object.entries(messages)) {
        expect(message.trim(), key).not.toBe('');
        const args = Object.fromEntries(icuArguments(message).map((name) => [name, 'x']));
        const tags = richTags(message);
        if (tags.length > 0) {
          const rich = Object.fromEntries(tags.map((tag) => [tag, (chunks: unknown) => chunks]));
          const format = t.rich as (k: string, a: object) => unknown;
          expect(() => format(key, { ...args, ...rich }), key).not.toThrow();
        } else {
          expect(() => (t as (k: string, a: object) => string)(key, args), key).not.toThrow();
        }
      }
    });
  });

  it('keeps the Greek wording the product owner settled (memory.md, Translation notes)', () => {
    expect(flatten(el)).toMatchObject({
      'Features.label': 'Παροχές',
      'Theme.label': 'Εμφάνιση',
      'Theme.system': 'Προεπιλογή',
      'Validation.startInPast': 'Η άφιξη δεν μπορεί να είναι στο παρελθόν',
      'Validation.endBeforeStart': 'Η αναχώρηση πρέπει να είναι μετά την άφιξη',
      'ResetPassword.metaTitle': 'Νέος κωδικός πρόσβασης',
      'ResetPassword.title': 'Επαναφορά κωδικού πρόσβασης',
      'Email.resetPassword.action': 'Επαναφορά κωδικού πρόσβασης',
      'Email.passwordChanged.action': 'Επαναφορά κωδικού πρόσβασης',
    });
    expect(flatten(el)['ForgotPassword.sentBody']).toContain('θα λάβετε σύνδεσμο');
    expect(flatten(el)['Email.resetPassword.body']).toMatch(/^Ζητήθηκε επαναφορά/);
    expect(flatten(el)['Validation.startTooFar']).toContain('ημερομηνία άφιξης');
    expect(flatten(el)['Email.existingAccount.body']).toMatch(/^Έγινε προσπάθεια/);
    expect(flatten(el)['AuthErrors.INVALID_EMAIL_OR_PASSWORD']).toContain('που λάβατε');
  });

  it('says στάθμευση for a stay, never παραμονή, which reads as a hotel stay (memory.md)', () => {
    const stray = Object.entries(flatten(el)).filter(([, text]) => /παραμον/i.test(text));
    expect(stray.map(([key]) => key)).toEqual([]);
  });

  it('says χώρος for a listing, never καταχώριση, as the rest of the owner area does', () => {
    const stray = Object.entries(flatten(el)).filter(
      ([key, text]) => key.startsWith('Owner.') && /καταχώρ/i.test(text),
    );
    expect(stray.map(([key]) => key)).toEqual([]);
  });

  it('says every reason an imported calendar was not fetched (5A.7)', () => {
    for (const key of CALENDAR_IMPORT_PROBLEMS) {
      expect(reference).toHaveProperty([`Owner.calendarSync.problem.${key}`]);
    }
  });

  it('translates every validation key used by the contracts', () => {
    for (const key of VALIDATION_MESSAGES) expect(reference).toHaveProperty([`Validation.${key}`]);
  });

  it('translates every auth error the UI can show', () => {
    for (const key of AUTH_ERROR_KEYS) expect(reference).toHaveProperty([`AuthErrors.${key}`]);
  });
});
