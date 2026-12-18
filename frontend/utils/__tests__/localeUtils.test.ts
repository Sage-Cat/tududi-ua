jest.mock('../dateUtils', () => ({
    getUserTimezone: () => 'Europe/Kyiv',
}));

import { resolveUserLocale } from '../localeUtils';

describe('resolveUserLocale', () => {
    it('maps the app code ua to a Ukrainian locale', () => {
        expect(resolveUserLocale('ua')).toMatch(/^uk\b/);
        expect(
            new Date(2000, 0, 1).toLocaleDateString(resolveUserLocale('ua'), {
                month: 'long',
            })
        ).toBe('січень');
    });

    it('keeps a valid language code as it is', () => {
        expect(resolveUserLocale('en')).toMatch(/^en\b/);
    });
});
