import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkHistory, migrations, schemaOf, validate } from '../deploy/migrations.mjs';

const files = await migrations();
const schema = validate(files);

test('schema validator allows additive upgrades and checks the exact published prefix',()=>{
  const added = {name:'9999_new.sql',hash:'test',
    sql:'ALTER TABLE players ADD COLUMN theme TEXT NOT NULL DEFAULT "auto";'};
  const updated = [...files,added];
  assert.deepEqual(validate(updated),schemaOf(updated));
  checkHistory(updated,schema);
  assert.throws(()=>checkHistory(updated.slice(1),schema),/history changed/);
  assert.throws(()=>checkHistory([{...files[0],hash:'modified'},...files.slice(1)],schema),/history changed/);
  for (const sql of [
    'DROP TABLE players;', 'DELETE FROM players;', 'ALTER TABLE players DROP COLUMN bio;',
    'ALTER TABLE players ADD COLUMN color TEXT NOT NULL;',
    'ALTER TABLE players ADD COLUMN created2 TEXT DEFAULT CURRENT_TIMESTAMP;',
    'CREATE TABLE extra(id INTEGER); DROP TABLE players;',
    'CREATE TABLE extra AS SELECT * FROM players;',
    'ALTER TABLE players ADD COLUMN invited TEXT NOT NULL DEFAULT "x" REFERENCES players(id);',
  ]) assert.throws(()=>validate([...files,{...added,sql}]),undefined,sql);
});
