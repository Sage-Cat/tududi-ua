'use strict';

const IcsLinkProvider = require('./IcsLinkProvider');
const CalDavProvider = require('./CalDavProvider');

const providers = [new IcsLinkProvider(), new CalDavProvider()];

function getProvider(id) {
    return providers.find((provider) => provider.id === id) || null;
}

// Providers that can be read from right now.
function readableProviders() {
    return providers.filter((p) => p.implemented && p.capabilities.read);
}

module.exports = { providers, getProvider, readableProviders };
