-- ============================================================================
-- Proactive Autonomous Morning Executive Subsystem Schema
-- Atomic idempotency locks, daily execution logs, and briefing audit trails
-- ============================================================================

PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;

-- 1. Daily Execution Ledger and Atomic Idempotency Lock
CREATE TABLE IF NOT EXISTS executive_brief_logs (
    brief_date TEXT PRIMARY KEY, -- Formatted 'YYYY-MM-DD' (local calendar date)
    triggered_at TEXT NOT NULL,  -- ISO timestamp of trigger execution
    status TEXT NOT NULL,        -- 'PENDING' | 'RUNNING' | 'SUCCESS' | 'FAILED' | 'SKIPPED'
    audio_path TEXT,             -- Local filesystem path to compiled MP3/OGG artifact
    script_text TEXT,            -- Synthesized speech script text
    whatsapp_status TEXT,        -- 'PENDING' | 'DISPATCHED' | 'FAILED' | 'SKIPPED'
    whatsapp_audio_id TEXT,      -- WhatsApp Cloud API media ID or message ID
    whatsapp_text_id TEXT,       -- WhatsApp Cloud API companion text message ID
    duration_ms INTEGER,         -- End-to-end execution duration in milliseconds
    word_count INTEGER,          -- Script word count
    error_message TEXT,          -- Details of any catastrophic or partial failure
    created_at INTEGER NOT NULL, -- Unix epoch millisecond timestamp
    updated_at INTEGER NOT NULL  -- Unix epoch millisecond timestamp
);

CREATE INDEX IF NOT EXISTS idx_brief_logs_date
ON executive_brief_logs(brief_date);

CREATE INDEX IF NOT EXISTS idx_brief_logs_status
ON executive_brief_logs(status, triggered_at DESC);

-- 2. Audit Trail for Execution Invocations (Both Scheduled and Manual On-Demand)
CREATE TABLE IF NOT EXISTS executive_brief_invocations (
    invocation_id TEXT PRIMARY KEY,
    brief_date TEXT NOT NULL,
    trigger_type TEXT NOT NULL,   -- 'SCHEDULED_DAEMON' | 'MANUAL_API'
    target_location TEXT,
    voice_model TEXT,
    bypass_lock INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    execution_duration_ms INTEGER,
    error_detail TEXT,
    created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_brief_invocations_date
ON executive_brief_invocations(brief_date, created_at DESC);
