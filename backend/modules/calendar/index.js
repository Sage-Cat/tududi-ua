'use strict';

const routes = require('./routes');
const publicRoutes = require('./publicRoutes');
const calendarService = require('./service');
const taskFeed = require('./taskFeed');
const availability = require('./availability');
const providers = require('./providers');

module.exports = {
    routes,
    publicRoutes,
    calendarService,
    taskFeed,
    availability,
    providers,
};
