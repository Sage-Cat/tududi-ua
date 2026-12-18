export type ThemeChoice = 'light' | 'dark' | 'system';

// The theme lives in this browser's localStorage (see App.tsx); the profile
// only keeps a copy. The settings form starts from the theme in effect here,
// so saving other settings never switches the theme the user sees.
export const deviceThemeChoice = (
    stored: string | null = localStorage.getItem('isDarkMode')
): ThemeChoice => {
    if (stored === 'true') return 'dark';
    if (stored === 'false') return 'light';
    return 'system';
};
