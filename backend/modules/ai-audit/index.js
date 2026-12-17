'use strict';

const routes = require('./routes');
const { aiActorMiddleware } = require('./middleware');
const actor = require('./actor');
const auditService = require('./service');

module.exports = { routes, aiActorMiddleware, actor, auditService };
