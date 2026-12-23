ALTER TABLE video_sessions
  ADD COLUMN jitsi_room_name VARCHAR(80);

CREATE UNIQUE INDEX uq_video_sessions_jitsi_room_name
  ON video_sessions(jitsi_room_name)
  WHERE jitsi_room_name IS NOT NULL;
