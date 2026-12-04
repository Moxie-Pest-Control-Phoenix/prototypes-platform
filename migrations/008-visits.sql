-- Who opened which feature, when, and for how long: the view log on the Views page.

-- One row each time someone opens a feature's page. While the page is open and in front, it says
-- so every 30 seconds, which moves last_seen_at and adds to active_seconds (time with the tab
-- hidden or the laptop asleep isn't counted). screens: what they looked at inside the prototype,
-- by the page's own keys ("overview" is the Info tab, "s-..." a screen), each once.
CREATE TABLE visits (
  id bigserial PRIMARY KEY,
  feature_id bigint NOT NULL REFERENCES features (id),
  person_id bigint NOT NULL REFERENCES people (id),
  revision int,
  started_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  active_seconds int NOT NULL DEFAULT 0,
  screens jsonb NOT NULL DEFAULT '[]'
);
CREATE INDEX visits_feature ON visits (feature_id, started_at DESC);
CREATE INDEX visits_person ON visits (person_id, started_at DESC);
CREATE INDEX visits_started ON visits (started_at DESC);
