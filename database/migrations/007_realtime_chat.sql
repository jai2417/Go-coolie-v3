-- Add receiver columns, read timestamp, and unread lookup index for real-time booking chat
ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS receiver_role ENUM('CUSTOMER','WORKER','ADMIN') NULL AFTER sender_id,
  ADD COLUMN IF NOT EXISTS receiver_id INT UNSIGNED NULL AFTER receiver_role,
  ADD COLUMN IF NOT EXISTS read_at TIMESTAMP NULL AFTER is_read;

CREATE INDEX IF NOT EXISTS idx_messages_receiver_unread
  ON messages (receiver_role, receiver_id, is_read, booking_id);
