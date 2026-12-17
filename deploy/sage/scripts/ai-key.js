'use strict';

// Creates an API key for an AI agent (AI rules and audit apply) for the
// account named by TUDUDI_USER_EMAIL and prints it once, prefixed with
// TOKEN:, for tududictl to store. Run inside the app container:
// tududictl ai-key NAME

const { User } = require('/app/backend/models');
const { createApiToken } = require('/app/backend/modules/users/apiTokenService');

async function main() {
    const name = process.argv[2];
    if (!name) throw new Error('usage: ai-key.js NAME');
    const user = await User.findOne({ where: { email: process.env.TUDUDI_USER_EMAIL } });
    if (!user) throw new Error('No user for TUDUDI_USER_EMAIL');
    const { rawToken, tokenRecord } = await createApiToken({
        userId: user.id,
        name,
        expiresAt: null,
        abilities: { actor: 'ai' },
    });
    console.log(`KEYID:${tokenRecord.id}`);
    console.log(`TOKEN:${rawToken}`);
}

main()
    .then(() => process.exit(0))
    .catch((error) => {
        console.error(`ai-key failed: ${error.message}`);
        process.exit(1);
    });
