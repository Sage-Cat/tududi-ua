'use strict';

const express = require('express');
const router = express.Router();
const controller = require('./controller');

router.get('/calendar/status', controller.status);
router.get('/calendar/events', controller.events);
router.get('/calendar/availability', controller.availability);
router.get('/calendar/conflicts', controller.conflicts);
router.post('/calendar/schedule', controller.schedule);

router.get('/calendar/task-feed', controller.taskFeed);
router.post('/calendar/task-feed', controller.rotateTaskFeed);
router.patch('/calendar/task-feed', controller.updateTaskFeed);
router.delete('/calendar/task-feed', controller.revokeTaskFeed);

module.exports = router;
