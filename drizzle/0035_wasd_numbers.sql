CREATE TABLE wasd_numbers (
  number TEXT PRIMARY KEY NOT NULL CHECK (
    length(number)=8 AND number GLOB '[1-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'
  ),
  player TEXT UNIQUE REFERENCES players(id) ON DELETE SET NULL
);
