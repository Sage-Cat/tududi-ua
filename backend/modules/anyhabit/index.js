'use strict';

const routes = require('./routes');
const service = require('./service');
const outbox = require('./outbox');
const view = require('./view');
const { webhookHandler } = require('./webhooks');

module.exports = { routes, webhookHandler, service, outbox, view };
