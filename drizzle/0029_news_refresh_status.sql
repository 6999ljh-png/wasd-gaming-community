-- Bounded source status only. Do not store a response, exception or URL.
ALTER TABLE news_cache ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
