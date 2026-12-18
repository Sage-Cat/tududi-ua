'use strict';

const express = require('express');
const router = express.Router();
const auditService = require('./service');
const { logError } = require('../../services/logService');

/**
 * @swagger
 * /api/ai-audit:
 *   get:
 *     summary: Changes AI clients made or tried to make, newest first
 *     tags: [AI audit]
 *     parameters:
 *       - { in: query, name: limit, schema: { type: integer, default: 50 } }
 *       - { in: query, name: offset, schema: { type: integer } }
 *       - { in: query, name: since, schema: { type: string, format: date-time } }
 *       - { in: query, name: outcome, schema: { type: string, enum: [ok, denied, error] } }
 *       - { in: query, name: client, schema: { type: string } }
 */
router.get('/ai-audit', async (req, res) => {
    try {
        const entries = await auditService.list(req.currentUser.id, req.query);
        res.json({ entries });
    } catch (error) {
        if (error.statusCode === 400) {
            return res.status(400).json({ error: error.message });
        }
        logError('Error listing AI audit log:', error);
        res.status(500).json({ error: 'Failed to list the AI audit log' });
    }
});

module.exports = router;
