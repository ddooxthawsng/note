ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'todo';
ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN subtasks_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN tags_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN recurrence TEXT;
ALTER TABLE tasks ADD COLUMN linked_note_id TEXT;
ALTER TABLE tasks ADD COLUMN sort_order REAL;
ALTER TABLE tasks ADD COLUMN completed_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_tasks_user_status ON tasks(user_id, status, due_date);
