'use strict';

const axios = require('axios');
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const { URL } = require('url');
const { AppError } = require('../../shared/errors');
const {
    UnsafeUrlError,
    assertPublicHostname,
    isLinkLocalIp,
    isPrivateOrReservedIp,
    publicOnlyLookup,
} = require('../url/ssrfGuard');

// A dedicated, narrow HTTP client for the user's AnyHabit server. It exists
// because AnyHabit usually runs next to tududi on an internal address
// (http://anyhabit-backend:8000), which the general SSRF guard refuses.
//
// Rules: the server is either public, or named in ANYHABIT_ALLOWED_HOSTS /
// ANYHABIT_BASE_URL; link-local and metadata addresses are never reachable;
// redirects are never followed; every request stays on the stored origin;
// errors never repeat what the server answered.

const REQUEST_TIMEOUT_MS = 8000;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

class AnyHabitError extends Error {
    constructor(message, { status = null, kind = 'http', retryable } = {}) {
        super(message);
        this.name = 'AnyHabitError';
        this.status = status;
        // network, auth, http
        this.kind = kind;
        this.retryable =
            retryable !== undefined
                ? retryable
                : kind === 'network' ||
                  status === null ||
                  status >= 500 ||
                  status === 408 ||
                  status === 429;
    }
}

function hostKeys(parsed) {
    const host = parsed.hostname.toLowerCase();
    return [host, `${host}:${parsed.port || ''}`].filter(
        (k) => !k.endsWith(':')
    );
}

function configuredHosts() {
    const hosts = (process.env.ANYHABIT_ALLOWED_HOSTS || '')
        .split(',')
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean);
    if (process.env.ANYHABIT_BASE_URL) {
        try {
            const configured = new URL(process.env.ANYHABIT_BASE_URL);
            hosts.push(...hostKeys(configured));
        } catch {
            // an invalid default is reported when it is used
        }
    }
    return hosts;
}

// Normalizes the address and checks the server may be contacted. Returns the
// address without a trailing slash.
async function assertAllowedBaseUrl(input) {
    let parsed;
    try {
        parsed = new URL(String(input || '').trim());
    } catch {
        throw new AppError(
            'Enter the full AnyHabit address, with http(s)://',
            400
        );
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new AppError('Only http and https addresses are allowed', 400);
    }
    if (parsed.username || parsed.password) {
        throw new AppError('Do not put credentials in the address', 400);
    }
    parsed.search = '';
    parsed.hash = '';

    const bare = parsed.hostname.replace(/^\[|\]$/g, '');
    if (isLinkLocalIp(bare)) {
        throw new AppError('That address is not reachable', 400);
    }
    if (!isListed(parsed)) {
        try {
            await assertPublicHostname(parsed.hostname);
        } catch (error) {
            if (error instanceof UnsafeUrlError) {
                throw new AppError(
                    'That is an internal address. Ask the administrator to list it in ANYHABIT_ALLOWED_HOSTS.',
                    400
                );
            }
            throw error;
        }
    }
    return parsed.toString().replace(/\/+$/, '');
}

// Resolution happens again at connect time, so a name that was fine when
// checked cannot be repointed at a link-local address in between.
function guardedLookup(hostname, options, callback) {
    if (typeof options === 'function') {
        callback = options;
        options = {};
    } else if (typeof options === 'number') {
        options = { family: options };
    }
    dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
        if (error) return callback(error);
        if (addresses.some(({ address }) => isLinkLocalIp(address))) {
            return callback(new Error('link-local address refused'));
        }
        if (options.all) return callback(null, addresses);
        return callback(null, addresses[0].address, addresses[0].family);
    });
}

// Listed hosts may be internal; every other host must resolve to public
// addresses at the moment the socket opens (DNS rebinding after the check).
const listedAgents = {
    http: new http.Agent({ lookup: guardedLookup }),
    https: new https.Agent({ lookup: guardedLookup }),
};
const publicAgents = {
    http: new http.Agent({ lookup: publicOnlyLookup }),
    https: new https.Agent({ lookup: publicOnlyLookup }),
};

function isListed(parsedUrl) {
    const allowed = configuredHosts();
    return hostKeys(parsedUrl).some((k) => allowed.includes(k));
}

class AnyHabitClient {
    constructor({ baseUrl, token }) {
        this.baseUrl = String(baseUrl).replace(/\/+$/, '');
        this.token = token;
    }

    async request(method, path, { body, params, headers, token } = {}) {
        const url = `${this.baseUrl}${path}`;
        const parsed = new URL(url);
        const listed = isListed(parsed);
        const bare = parsed.hostname.replace(/^\[|\]$/g, '');
        if (
            net.isIP(bare) &&
            (isLinkLocalIp(bare) || (!listed && isPrivateOrReservedIp(bare)))
        ) {
            // A literal address never goes through the socket lookup
            throw new AnyHabitError('That address is not reachable', {
                kind: 'network',
                retryable: false,
            });
        }
        const agents = listed ? listedAgents : publicAgents;
        let response;
        try {
            response = await axios.request({
                method,
                url,
                params,
                data: body,
                headers: {
                    Accept: 'application/json',
                    ...(this.token || token
                        ? { Authorization: `Bearer ${token || this.token}` }
                        : {}),
                    ...(headers || {}),
                },
                timeout: REQUEST_TIMEOUT_MS,
                maxRedirects: 0,
                maxContentLength: MAX_RESPONSE_BYTES,
                maxBodyLength: MAX_RESPONSE_BYTES,
                httpAgent: agents.http,
                httpsAgent: agents.https,
                validateStatus: () => true,
                proxy: false,
            });
        } catch (error) {
            throw new AnyHabitError(
                `AnyHabit is not reachable (${error.code || 'network error'})`,
                { kind: 'network' }
            );
        }
        const { status } = response;
        if (status >= 200 && status < 300) {
            return { status, data: response.data };
        }
        if (status === 401 || status === 403) {
            throw new AnyHabitError(
                status === 401
                    ? 'AnyHabit rejected the token'
                    : 'The AnyHabit token may not do this (read-only token?)',
                { status, kind: 'auth', retryable: false }
            );
        }
        throw new AnyHabitError(`AnyHabit answered HTTP ${status}`, {
            status,
            kind: 'http',
        });
    }

    get(path, options) {
        return this.request('GET', path, options);
    }
    post(path, body, options = {}) {
        return this.request('POST', path, { ...options, body });
    }
    patch(path, body, options = {}) {
        return this.request('PATCH', path, { ...options, body });
    }
    delete(path, options) {
        return this.request('DELETE', path, options);
    }
}

module.exports = {
    AnyHabitClient,
    AnyHabitError,
    assertAllowedBaseUrl,
    configuredHosts,
};
