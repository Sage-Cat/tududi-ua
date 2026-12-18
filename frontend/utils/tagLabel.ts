import { TFunction } from 'i18next';

// The app's own tags keep their English names: the server finds them by
// name. Only the name shown to the user is translated.
const SYSTEM_TAG_NAMES: Record<string, string> = {
    someday: 'someday',
    today: 'today',
};

export const tagLabel = (name: string, t: TFunction): string =>
    Object.prototype.hasOwnProperty.call(SYSTEM_TAG_NAMES, name)
        ? t(`tags.systemNames.${name}`, SYSTEM_TAG_NAMES[name])
        : name;
