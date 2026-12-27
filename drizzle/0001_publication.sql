-- One pointer for the frontend manifest and its matching API.
-- A managed Sites deployment applies this before the gateway starts.
CREATE TABLE wasd_publication (
  id INTEGER PRIMARY KEY CHECK(id=1),
  run INTEGER NOT NULL CHECK(run>0),
  origin TEXT,
  manifest TEXT NOT NULL
);
