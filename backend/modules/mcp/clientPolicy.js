'use strict';

const { isAi } = require('../ai-audit/actor');
const { aiMayDelete } = require('../ai-audit/middleware');
const auditService = require('../ai-audit/service');

// Tools that only read. Everything else counts as a write: ChatGPT and other
// clients ask before running it, and AI writes are audited.
const isReadOnlyTool = (name) =>
    name === 'search' || /^(list|get|find|explain)_/.test(name);
const isDeleteTool = (name) => /^(delete|remove)_/.test(name);

function targetOf(args = {}) {
    const id = args.id ?? args.uid ?? args.task_uid ?? args.task_id;
    return id !== undefined && id !== null ? String(id) : null;
}

const isDenial = (error) =>
    /Policy/.test(error?.name || '') || error?.statusCode === 403;

function auditedHandler(tool, context) {
    const original = tool.handler;
    return async (args = {}, ctx = context) => {
        const entry = {
            operation: tool.name,
            request: args,
            target_uid: targetOf(args),
        };
        try {
            const result = await original(args, ctx);
            await auditService.record(context.userId, context.actor, {
                ...entry,
                outcome: result?.isError ? 'error' : 'ok',
            });
            return result;
        } catch (error) {
            await auditService.record(context.userId, context.actor, {
                ...entry,
                outcome: isDenial(error) ? 'denied' : 'error',
                message: error.message,
            });
            throw error;
        }
    };
}

// What AI clients get: no delete tools (unless TUDUDI_AI_ALLOW_DELETE=true),
// read/write hints on every tool, and an audit entry for every write.
function applyClientPolicy(context, tools) {
    const ai = isAi(context.actor || { kind: 'ai' });
    for (let i = tools.length - 1; i >= 0; i--) {
        const tool = tools[i];
        if (ai && isDeleteTool(tool.name) && !aiMayDelete()) {
            tools.splice(i, 1);
            continue;
        }
        const readOnly = isReadOnlyTool(tool.name);
        tool.annotations = {
            ...(tool.annotations || {}),
            readOnlyHint: readOnly,
            ...(isDeleteTool(tool.name) ? { destructiveHint: true } : {}),
        };
        if (ai && !readOnly && context.userId) {
            tool.handler = auditedHandler(tool, context);
        }
    }
}

module.exports = { applyClientPolicy, isReadOnlyTool, isDeleteTool, isDenial };
