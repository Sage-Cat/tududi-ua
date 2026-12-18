const cron = require('node-cron');
const { _getCronExpression } = require('../../../modules/tasks/taskScheduler');

describe('AnyHabit job schedule', () => {
    it.each(['anyhabit_outbox', 'anyhabit_sync'])(
        '%s is valid and does not fire at second zero',
        (name) => {
            const expression = _getCronExpression(name);
            expect(cron.validate(expression)).toBe(true);
            const fields = expression.split(' ');
            expect(fields).toHaveLength(6);
            expect(fields[0]).not.toBe('0');
        }
    );
});
