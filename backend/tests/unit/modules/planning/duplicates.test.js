'use strict';

const {
    normalize,
    similarity,
    matchName,
    findPairs,
} = require('../../../../modules/planning/duplicates');

describe('duplicate detection', () => {
    it('normalises case, punctuation and Unicode forms', () => {
        expect(normalize('  Подати  ЗВІТ, до деканату! ')).toBe(
            'подати звіт до деканату'
        );
    });

    it('scores reworded names as similar and different ones as not', () => {
        expect(
            similarity(
                'Submit the PhD progress report',
                'submit PhD progress report'
            )
        ).toBeGreaterThan(0.7);
        expect(
            similarity('Подати звіт до деканату', 'подати звіт у деканат')
        ).toBeGreaterThan(0.55);
        expect(
            similarity('Buy groceries', 'Prepare lecture slides')
        ).toBeLessThan(0.3);
    });

    it('finds open tasks resembling a new name', () => {
        const tasks = [
            { id: 1, name: 'Renew passport' },
            { id: 2, name: 'Book dentist appointment' },
            { id: 3, name: 'renew my passport' },
        ];
        const matches = matchName('Renew passport soon', tasks);
        expect(matches.map((m) => m.task.id)).toEqual(
            expect.arrayContaining([1, 3])
        );
        expect(matches.map((m) => m.task.id)).not.toContain(2);
    });

    it('lists similar pairs once', () => {
        const pairs = findPairs([
            { id: 1, name: 'Call the bank about the mortgage' },
            { id: 2, name: 'call bank about mortgage' },
            { id: 3, name: 'Write paper introduction' },
        ]);
        expect(pairs).toHaveLength(1);
        expect([pairs[0].a.id, pairs[0].b.id].sort()).toEqual([1, 2]);
    });
});
