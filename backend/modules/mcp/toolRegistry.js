'use strict';

const { registerTaskTools } = require('./tools/taskTools');
const { registerCommentTools } = require('./tools/commentTools');
const { registerProjectTools } = require('./tools/projectTools');
const { registerInboxTools } = require('./tools/inboxTools');
const { registerMiscTools } = require('./tools/miscTools');
const { registerHabitTools } = require('./tools/habitTools');
const { registerAreaTools } = require('./tools/areaTools');
const { registerTagTools } = require('./tools/tagTools');
const { registerNoteTools } = require('./tools/noteTools');
const { registerViewTools } = require('./tools/viewTools');
const { registerPeopleTools } = require('./tools/peopleTools');
const { registerGoalTools } = require('./tools/goalTools');
const { registerLifeTools } = require('./tools/lifeTools');
const { registerAnyHabitTools } = require('./tools/anyhabitTools');
const { registerCalendarTools } = require('./tools/calendarTools');
const { registerAgendaTools } = require('./tools/agendaTools');
const { applyClientPolicy } = require('./clientPolicy');

function registerAllTools(server, context, tools) {
    registerTaskTools(server, context, tools);
    registerCommentTools(server, context, tools);
    registerProjectTools(server, context, tools);
    registerInboxTools(server, context, tools);
    registerMiscTools(server, context, tools);
    registerHabitTools(server, context, tools);
    registerAreaTools(server, context, tools);
    registerTagTools(server, context, tools);
    registerNoteTools(server, context, tools);
    registerViewTools(server, context, tools);
    registerPeopleTools(server, context, tools);
    registerGoalTools(server, context, tools);
    registerLifeTools(server, context, tools);
    registerAnyHabitTools(server, context, tools);
    registerCalendarTools(server, context, tools);
    registerAgendaTools(server, context, tools);
    applyClientPolicy(context, tools);
}

module.exports = { registerAllTools };
