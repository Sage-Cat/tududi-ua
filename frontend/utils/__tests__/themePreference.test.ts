import { deviceThemeChoice } from '../themePreference';

describe('deviceThemeChoice', () => {
    it('follows the choice stored in this browser', () => {
        expect(deviceThemeChoice('true')).toBe('dark');
        expect(deviceThemeChoice('false')).toBe('light');
        expect(deviceThemeChoice(null)).toBe('system');
    });

    it('reads localStorage by default', () => {
        localStorage.setItem('isDarkMode', 'true');
        expect(deviceThemeChoice()).toBe('dark');
        localStorage.removeItem('isDarkMode');
        expect(deviceThemeChoice()).toBe('system');
    });
});
