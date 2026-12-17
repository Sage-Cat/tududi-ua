'use strict';

const routes = require('./routes');
const priorityService = require('./service');
const settingsService = require('./settings');
const scoring = require('./core/scoring');

module.exports = {
    routes,
    rankTasks: routes.rankTasks,
    priorityService,
    settingsService,
    scoring,
};
