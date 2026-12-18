'use strict';

const routes = require('./routes');
const agendaService = require('./service');
const weekly = require('./weekly');
const habits = require('./habits');

module.exports = { routes, agendaService, weekly, habits };
