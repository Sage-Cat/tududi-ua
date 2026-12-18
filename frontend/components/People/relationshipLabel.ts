import { TFunction } from 'i18next';

const DEFAULTS: Record<string, string> = {
    family: 'Family',
    work: 'Work',
    friend: 'Friend',
    other: 'Other',
};

export const relationshipLabel = (
    type: string | null | undefined,
    t: TFunction
): string => {
    const key = type && DEFAULTS[type] ? type : 'other';
    return t(`people.relationship.${key}`, DEFAULTS[key]);
};
