'use strict';

// Who is behind a request: the person (web session, an ordinary API key) or
// an AI client (any MCP call, an OAuth connection, or an API key created for
// an AI agent). AI clients get the restrictions in policy.js and every change
// they make lands in the AI audit log.

const AI_ABILITY = 'ai';

function isAiToken(apiToken) {
    const abilities = apiToken?.abilities;
    return (
        !!abilities &&
        typeof abilities === 'object' &&
        abilities.actor === AI_ABILITY
    );
}

function actorFromRequest(req, { channel = 'api' } = {}) {
    if (req.oauthGrant) {
        return {
            kind: 'ai',
            channel,
            credential_type: 'oauth',
            credential_id: req.oauthGrant.id,
            oauth_client_id: req.oauthGrant.client_id,
            client_name: null,
        };
    }
    if (req.authToken) {
        return {
            // An MCP client is an AI client whatever key it uses.
            kind: channel === 'mcp' || isAiToken(req.authToken) ? 'ai' : 'user',
            channel,
            credential_type: 'api_token',
            credential_id: req.authToken.id,
            client_name: req.authToken.name,
        };
    }
    return {
        kind: channel === 'mcp' ? 'ai' : 'user',
        channel,
        credential_type: 'session',
        credential_id: null,
        client_name: null,
    };
}

const USER_ACTOR = Object.freeze({
    kind: 'user',
    channel: 'internal',
    credential_type: null,
    credential_id: null,
    client_name: null,
});

const isAi = (actor) => actor?.kind === 'ai';

module.exports = { AI_ABILITY, isAiToken, actorFromRequest, USER_ACTOR, isAi };
