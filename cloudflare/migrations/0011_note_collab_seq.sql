-- Add monotonic CRDT sync sequence to prevent out-of-order HTTP snapshot overwrites
ALTER TABLE notes ADD COLUMN collab_seq INTEGER NOT NULL DEFAULT 0;
