'use strict';

const { User } = require('../../models');
const {
    DEFAULT_SETTINGS,
    normalizeSettings,
    effectiveSettings,
} = require('./core/scoring');

async function getSettings(userOrId) {
    const user =
        userOrId && typeof userOrId === 'object'
            ? userOrId
            : await User.findByPk(userOrId, {
                  attributes: ['id', 'priority_settings'],
              });
    return effectiveSettings(user?.priority_settings || null);
}

// Merges a partial patch over the current settings, validates the result and
// stores it. Throws an error with statusCode 400 on invalid input.
async function updateSettings(userId, patch) {
    const user = await User.findByPk(userId);
    const current = effectiveSettings(user.priority_settings || null);
    const next = normalizeSettings(patch, current);
    await user.update({ priority_settings: next });
    return next;
}

async function resetSettings(userId) {
    await User.update({ priority_settings: null }, { where: { id: userId } });
    return normalizeSettings({});
}

module.exports = {
    DEFAULT_SETTINGS,
    getSettings,
    updateSettings,
    resetSettings,
};
