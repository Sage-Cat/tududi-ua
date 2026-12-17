'use strict';

// Several task changes in one request, for assistants that capture or tidy up
// many things at once. Each operation runs through the same code (and the
// same AI rules) as the single create_task and update_task MCP tools, one
// after another; a failed one does not undo those before it.

const { isAi } = require('../ai-audit/actor');
const auditService = require('../ai-audit/service');

const MAX_OPERATIONS = 50;
const OPS = {
    create: 'create_task',
    update: 'update_task',
    // Completing goes through update_task with status "done", which unlike
    // complete_task never reopens a task that is already done.
    complete: 'update_task',
};

function badRequest(message) {
    const error = new Error(message);
    error.statusCode = 400;
    return error;
}

async function runBatch(context, operations, { stopOnError = false } = {}) {
    if (!Array.isArray(operations) || operations.length === 0) {
        throw badRequest('operations must be a non-empty array');
    }
    if (operations.length > MAX_OPERATIONS) {
        throw badRequest(`at most ${MAX_OPERATIONS} operations per batch`);
    }
    // Required lazily: the MCP tools module loads most of the task code.
    const { registerTaskTools } = require('../mcp/tools/taskTools');
    const tools = [];
    registerTaskTools(null, context, tools);
    const byName = new Map(tools.map((tool) => [tool.name, tool]));

    const results = [];
    for (const [index, operation] of operations.entries()) {
        const { op, ...args } = operation || {};
        const toolName = OPS[op];
        if (!toolName) {
            results.push({
                index,
                op,
                ok: false,
                error: 'op must be create, update or complete',
            });
            if (stopOnError) break;
            continue;
        }
        if (op === 'complete') {
            if (!args.id) {
                results.push({
                    index,
                    op,
                    ok: false,
                    error: 'complete needs id',
                });
                if (stopOnError) break;
                continue;
            }
            args.status = 'done';
        }
        try {
            const outcome = await byName.get(toolName).handler(args, context);
            const text = outcome?.content?.[0]?.text || '{}';
            if (outcome?.isError) throw new Error(text);
            const data = JSON.parse(text);
            results.push({
                index,
                op,
                ok: true,
                message: data.message,
                task: data.task
                    ? {
                          uid: data.task.uid,
                          name: data.task.original_name || data.task.name,
                          status: data.task.status,
                          priority_score: data.task.priority_score ?? null,
                      }
                    : null,
            });
        } catch (error) {
            const denied =
                /Policy/.test(error.name || '') || error.statusCode === 403;
            results.push({
                index,
                op,
                ok: false,
                denied,
                error: error.message,
            });
            // The batch request has its own audit entry; refused and failed
            // operations get one each so they do not hide behind it.
            if (isAi(context.actor)) {
                await auditService.record(context.userId, context.actor, {
                    operation: `batch:${op}`,
                    outcome: denied ? 'denied' : 'error',
                    request: operation,
                    target_uid: args.id !== undefined ? String(args.id) : null,
                    message: error.message,
                });
            }
            if (stopOnError) break;
        }
    }
    return {
        results,
        succeeded: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        skipped: operations.length - results.length,
    };
}

module.exports = { MAX_OPERATIONS, runBatch };
