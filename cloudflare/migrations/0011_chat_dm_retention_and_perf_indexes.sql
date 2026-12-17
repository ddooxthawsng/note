-- Tool-Note D1 Migration (0011_chat_dm_retention_and_perf_indexes.sql)
-- Indexes for 7-day 1-on-1 DM retention purge/queries and notes/chat read optimization.

CREATE INDEX IF NOT EXISTS idx_chat_messages_created_at ON chat_messages(created_at);
CREATE INDEX IF NOT EXISTS idx_chat_attachments_created_at ON chat_attachments(created_at);
CREATE INDEX IF NOT EXISTS idx_chat_members_user_room ON chat_members(user_id, room_id);
CREATE INDEX IF NOT EXISTS idx_chat_rooms_type_updated ON chat_rooms(type, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_folder_user ON notes(folder_id, user_id);
CREATE INDEX IF NOT EXISTS idx_notes_user_deleted_updated ON notes(user_id, is_deleted, updated_at DESC);
