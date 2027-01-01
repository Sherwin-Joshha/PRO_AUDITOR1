import { sql } from 'drizzle-orm';
import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';

// 1. Users Table (Maps to your Clerk Auth users)
export const users = sqliteTable('users', {
    id: text('id').primaryKey(), // We use text because Clerk user IDs are strings
    email: text('email').notNull(),
    createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`).notNull(),
});

// 2. Audit History Table
export const auditHistory = sqliteTable(
    'audit_history',
    {
        id: integer('id').primaryKey({ autoIncrement: true }),
        userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
        inputText: text('input_text').notNull(),
        summary: text('summary').notNull(),
        summaryTranslated: text('summary_translated'),
        // Action items will be stored as a stringified JSON array in English
        actionItems: text('action_items').notNull(),
        actionItemsTranslated: text('action_items_translated'),
        // Possible action items stored as stringified JSON array
        possibleActionItems: text('possible_action_items').notNull().default('[]'),
        possibleActionItemsTranslated: text('possible_action_items_translated'),
        outputLanguage: text('output_language').notNull().default('English'),
        // Additive optional/nullable fields for transcript, flowchart, and action-item metadata
        rawTranscript: text('raw_transcript'),
        detectedLanguages: text('detected_languages'),
        speakerSegments: text('speaker_segments'),
        speakerCount: integer('speaker_count'),
        turnsJson: text('turns_json'),
        flowchartMermaid: text('flowchart_mermaid'),
        actionItemMeta: text('action_item_meta'),
        visualizationSpec: text('visualization_spec'),
        providerUsed: text('provider_used'),
        modelUsed: text('model_used'),
        wasAutoRouted: integer('was_auto_routed', { mode: 'boolean' }),
        originalModelRequested: text('original_model_requested'),
        autoRouteReason: text('auto_route_reason'),
        createdAt: text('created_at').default(sql`CURRENT_TIMESTAMP`).notNull(),
    },
    (table) => [
        index('idx_audit_history_user_created').on(table.userId, table.createdAt),
    ]
);

export type UserRow = typeof users.$inferSelect;
export type AuditHistoryRow = typeof auditHistory.$inferSelect;
export type NewAuditHistoryRow = typeof auditHistory.$inferInsert;
