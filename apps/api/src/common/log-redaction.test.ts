import { describe, expect, it } from 'vitest';

import { redactUrl } from './log-redaction.js';

describe('redactUrl', () => {
  it('drops the position but keeps the rest of the query', () => {
    expect(redactUrl('/v1/parking/search?latitude=37.9755&longitude=23.7348&start=a&end=b')).toBe(
      '/v1/parking/search?latitude=[redacted]&longitude=[redacted]&start=a&end=b',
    );
  });

  it('drops typed addresses and what ties one person’s keystrokes together', () => {
    expect(
      redactUrl(
        '/v1/places/suggestions?q=%CE%95%CF%81%CE%BC%CE%BF%CF%8D%2010&session=0b6f&locale=el',
      ),
    ).toBe('/v1/places/suggestions?q=[redacted]&session=[redacted]&locale=el');
    expect(redactUrl('/v1/places/retrieve?id=dXJu&session=0b6f&locale=en')).toBe(
      '/v1/places/retrieve?id=[redacted]&session=[redacted]&locale=en',
    );
    expect(redactUrl('/v1/places?locale=el&q=Syntagma')).toBe('/v1/places?locale=el&q=[redacted]');
  });

  it('leaves other URLs alone', () => {
    expect(redactUrl('/v1/parking/search?area=syntagma')).toBe('/v1/parking/search?area=syntagma');
  });

  it('drops the secret of a calendar feed’s address (5A.7)', () => {
    const secret = 'Zx9_aB-cD3eF4gH5iJ6kL7mN8oP9qR0sT1uV2wX3yZ4';
    expect(redactUrl(`/v1/calendar/feeds/${secret}.ics`)).toBe('/v1/calendar/feeds/[redacted]');
    expect(redactUrl(`/v1/calendar/feeds/${secret}.ics?x=1`)).toBe(
      '/v1/calendar/feeds/[redacted]?x=1',
    );
    expect(redactUrl(`/v1/calendar/feeds/${secret}.ics`)).not.toContain(secret);
  });
});
