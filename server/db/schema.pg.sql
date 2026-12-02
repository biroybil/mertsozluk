-- Mert Sözlük — Supabase / PostgreSQL 15+ Veritabanı Şeması

CREATE TABLE IF NOT EXISTS topics (
  id SERIAL PRIMARY KEY,
  eksi_topic_id INTEGER NOT NULL UNIQUE,
  slug VARCHAR(255) NOT NULL,
  title VARCHAR(255) NOT NULL,
  channel VARCHAR(64) NOT NULL DEFAULT 'gundem',
  source_url VARCHAR(512) NOT NULL,
  entry_count INTEGER NOT NULL DEFAULT 0,
  info_ratio NUMERIC(5,4) NOT NULL DEFAULT 0.0000,
  humor_ratio NUMERIC(5,4) NOT NULL DEFAULT 0.0000,
  irony_ratio NUMERIC(5,4) NOT NULL DEFAULT 0.0000,
  complaint_ratio NUMERIC(5,4) NOT NULL DEFAULT 0.0000,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_topics_channel_info
  ON topics (channel, info_ratio DESC, entry_count DESC);

CREATE INDEX IF NOT EXISTS idx_topics_info_ratio
  ON topics (info_ratio DESC, entry_count DESC);

CREATE INDEX IF NOT EXISTS idx_topics_slug
  ON topics (slug);

CREATE TABLE IF NOT EXISTS topic_channels (
  topic_id INTEGER NOT NULL REFERENCES topics (id) ON DELETE CASCADE,
  channel VARCHAR(64) NOT NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'eksi',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (topic_id, channel)
);

CREATE INDEX IF NOT EXISTS idx_topic_channels_channel
  ON topic_channels (channel);

CREATE TABLE IF NOT EXISTS entries (
  id SERIAL PRIMARY KEY,
  entry_id BIGINT NOT NULL UNIQUE,
  topic_id INTEGER NOT NULL REFERENCES topics (id) ON DELETE CASCADE,
  author VARCHAR(128) NOT NULL,
  entry_date VARCHAR(64) NOT NULL,
  content TEXT NOT NULL,
  content_hash CHAR(64) NOT NULL DEFAULT '',
  permalink VARCHAR(512) NOT NULL,
  category VARCHAR(16) NOT NULL CHECK (category IN ('bilgi', 'mizah', 'ironi', 'yakinma')),
  score SMALLINT NOT NULL CHECK (score BETWEEN 1 AND 10),
  prob_bilgi NUMERIC(5,4) NOT NULL,
  prob_mizah NUMERIC(5,4) NOT NULL,
  prob_ironi NUMERIC(5,4) NOT NULL,
  prob_yakinma NUMERIC(5,4) NOT NULL,
  classifier_provider VARCHAR(32) NOT NULL DEFAULT 'mock',
  revision_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_entries_topic_cat_score
  ON entries (topic_id, category, score DESC);

CREATE TABLE IF NOT EXISTS entry_revisions (
  id SERIAL PRIMARY KEY,
  entry_id BIGINT NOT NULL REFERENCES entries (entry_id) ON DELETE CASCADE,
  topic_id INTEGER NOT NULL,
  revision_no INTEGER NOT NULL DEFAULT 1,
  previous_content TEXT NOT NULL,
  previous_content_hash CHAR(64) NOT NULL DEFAULT '',
  previous_entry_date VARCHAR(64) NOT NULL DEFAULT '',
  previous_category VARCHAR(16) NOT NULL CHECK (previous_category IN ('bilgi', 'mizah', 'ironi', 'yakinma')),
  previous_score SMALLINT NOT NULL CHECK (previous_score BETWEEN 1 AND 10),
  previous_prob_bilgi NUMERIC(5,4) NOT NULL,
  previous_prob_mizah NUMERIC(5,4) NOT NULL,
  previous_prob_ironi NUMERIC(5,4) NOT NULL,
  previous_prob_yakinma NUMERIC(5,4) NOT NULL,
  previous_provider VARCHAR(32) NOT NULL DEFAULT 'mock',
  change_ratio NUMERIC(5,4) NOT NULL DEFAULT 0.0000,
  reclassified SMALLINT NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_entry_revisions_entry
  ON entry_revisions (entry_id, revision_no DESC);

CREATE TABLE IF NOT EXISTS feed_snapshots (
  feed_slug VARCHAR(64) NOT NULL,
  item_rank SMALLINT NOT NULL,
  item_type VARCHAR(16) NOT NULL DEFAULT 'topic',
  eksi_topic_id INTEGER NOT NULL DEFAULT 0,
  entry_id BIGINT NOT NULL DEFAULT 0,
  title VARCHAR(255) NOT NULL DEFAULT '',
  href VARCHAR(512) NOT NULL DEFAULT '',
  captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (feed_slug, item_rank)
);

CREATE INDEX IF NOT EXISTS idx_feed_snapshots_topic
  ON feed_snapshots (feed_slug, eksi_topic_id);

CREATE INDEX IF NOT EXISTS idx_feed_snapshots_entry
  ON feed_snapshots (feed_slug, entry_id);
