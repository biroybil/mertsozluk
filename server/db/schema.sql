-- Mert Sözlük — Yerel Test MySQL 8+ Veritabanı Şeması (utf8mb4 / utf8mb4_turkish_ci)

CREATE TABLE IF NOT EXISTS topics (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  eksi_topic_id INT UNSIGNED NOT NULL,
  slug VARCHAR(255) NOT NULL,
  title VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci NOT NULL,
  channel VARCHAR(64) NOT NULL DEFAULT 'gundem',
  source_url VARCHAR(512) NOT NULL,
  entry_count INT UNSIGNED NOT NULL DEFAULT 0,
  info_ratio DECIMAL(5,4) NOT NULL DEFAULT 0.0000,
  humor_ratio DECIMAL(5,4) NOT NULL DEFAULT 0.0000,
  irony_ratio DECIMAL(5,4) NOT NULL DEFAULT 0.0000,
  complaint_ratio DECIMAL(5,4) NOT NULL DEFAULT 0.0000,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_topics_eksi_id (eksi_topic_id),
  KEY idx_topics_channel_info (channel, info_ratio DESC, entry_count DESC),
  KEY idx_topics_info_ratio (info_ratio DESC, entry_count DESC),
  KEY idx_topics_slug (slug),
  FULLTEXT KEY ft_topics_title (title)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE IF NOT EXISTS topic_channels (
  topic_id INT UNSIGNED NOT NULL,
  channel VARCHAR(64) NOT NULL,
  source VARCHAR(16) NOT NULL DEFAULT 'eksi',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (topic_id, channel),
  KEY idx_topic_channels_channel (channel),
  CONSTRAINT fk_topic_channels_topic
    FOREIGN KEY (topic_id) REFERENCES topics (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE IF NOT EXISTS entries (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  entry_id BIGINT UNSIGNED NOT NULL,
  topic_id INT UNSIGNED NOT NULL,
  author VARCHAR(128) NOT NULL,
  entry_date VARCHAR(64) NOT NULL,
  content TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci NOT NULL,
  content_hash CHAR(64) NOT NULL DEFAULT '',
  permalink VARCHAR(512) NOT NULL,
  category ENUM('bilgi', 'mizah', 'ironi', 'yakinma') NOT NULL,
  score TINYINT UNSIGNED NOT NULL,
  prob_bilgi DECIMAL(5,4) NOT NULL,
  prob_mizah DECIMAL(5,4) NOT NULL,
  prob_ironi DECIMAL(5,4) NOT NULL,
  prob_yakinma DECIMAL(5,4) NOT NULL,
  classifier_provider VARCHAR(32) NOT NULL DEFAULT 'mock',
  revision_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_entries_entry_id (entry_id),
  KEY idx_entries_topic_cat_score (topic_id, category, score DESC),
  CONSTRAINT fk_entries_topic
    FOREIGN KEY (topic_id) REFERENCES topics (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_entries_score
    CHECK (score BETWEEN 1 AND 10)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE IF NOT EXISTS entry_revisions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  entry_id BIGINT UNSIGNED NOT NULL,
  topic_id INT UNSIGNED NOT NULL,
  revision_no INT UNSIGNED NOT NULL DEFAULT 1,
  previous_content TEXT CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci NOT NULL,
  previous_content_hash CHAR(64) NOT NULL DEFAULT '',
  previous_entry_date VARCHAR(64) NOT NULL DEFAULT '',
  previous_category ENUM('bilgi', 'mizah', 'ironi', 'yakinma') NOT NULL,
  previous_score TINYINT UNSIGNED NOT NULL,
  previous_prob_bilgi DECIMAL(5,4) NOT NULL,
  previous_prob_mizah DECIMAL(5,4) NOT NULL,
  previous_prob_ironi DECIMAL(5,4) NOT NULL,
  previous_prob_yakinma DECIMAL(5,4) NOT NULL,
  previous_provider VARCHAR(32) NOT NULL DEFAULT 'mock',
  change_ratio DECIMAL(5,4) NOT NULL DEFAULT 0.0000,
  reclassified TINYINT(1) NOT NULL DEFAULT 0,
  archived_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_entry_revisions_entry (entry_id, revision_no DESC),
  CONSTRAINT fk_entry_revisions_entry
    FOREIGN KEY (entry_id) REFERENCES entries (entry_id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;

CREATE TABLE IF NOT EXISTS feed_snapshots (
  feed_slug VARCHAR(64) NOT NULL,
  item_rank SMALLINT UNSIGNED NOT NULL,
  item_type VARCHAR(16) NOT NULL DEFAULT 'topic',
  eksi_topic_id INT UNSIGNED NOT NULL DEFAULT 0,
  entry_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  title VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci NOT NULL DEFAULT '',
  href VARCHAR(512) NOT NULL DEFAULT '',
  captured_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (feed_slug, item_rank),
  KEY idx_feed_snapshots_topic (feed_slug, eksi_topic_id),
  KEY idx_feed_snapshots_entry (feed_slug, entry_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_turkish_ci;
