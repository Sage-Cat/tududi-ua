const { DataTypes } = require('sequelize');

// One row per change an AI client made or tried to make: an MCP tool call
// that writes, or a non-GET REST request with an AI API key
// (modules/ai-audit).
module.exports = (sequelize) => {
    const AiAuditLog = sequelize.define(
        'AiAuditLog',
        {
            id: {
                type: DataTypes.INTEGER,
                primaryKey: true,
                autoIncrement: true,
            },
            user_id: {
                type: DataTypes.INTEGER,
                allowNull: false,
                references: { model: 'users', key: 'id' },
                onDelete: 'CASCADE',
            },
            // mcp or api
            channel: {
                type: DataTypes.STRING(16),
                allowNull: false,
            },
            // api_token, oauth or session
            credential_type: {
                type: DataTypes.STRING(16),
                allowNull: true,
            },
            credential_id: {
                type: DataTypes.INTEGER,
                allowNull: true,
            },
            // The API key or OAuth client name, e.g. mini-cat
            client_name: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            // MCP tool name, or "METHOD /path" for REST
            operation: {
                type: DataTypes.STRING,
                allowNull: false,
            },
            // ok, denied or error
            outcome: {
                type: DataTypes.STRING(16),
                allowNull: false,
            },
            target_type: {
                type: DataTypes.STRING(32),
                allowNull: true,
            },
            target_uid: {
                type: DataTypes.STRING,
                allowNull: true,
            },
            // Arguments the client sent (long text cut short)
            request: {
                type: DataTypes.JSON,
                allowNull: true,
            },
            message: {
                type: DataTypes.TEXT,
                allowNull: true,
            },
        },
        {
            tableName: 'ai_audit_logs',
            underscored: true,
            timestamps: true,
            createdAt: 'created_at',
            updatedAt: false,
            indexes: [
                {
                    name: 'ai_audit_logs_user_created_idx',
                    fields: ['user_id', 'created_at'],
                },
            ],
        }
    );

    return AiAuditLog;
};
