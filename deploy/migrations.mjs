import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const sha = data => createHash('sha256').update(data).digest('hex');

export async function migrations(directory='drizzle') {
  const files = (await readdir(directory)).filter(n => n.endsWith('.sql')).sort();
  if (!files.length) throw Error('Missing D1 migrations');
  return Promise.all(files.map(async name => {
    const sql = await readFile(join(directory,name),'utf8');
    return {name,sql,hash:sha(sql)};
  }));
}

export const migrationName = file => file.name.slice(0,-4) + '_' + file.hash + '.sql';

export function planOf(files) {
  return files.map(file=>({
    name:migrationName(file),
    statements:file.sql.split('--> statement-breakpoint').map(statement=>statement.trim()),
  }));
}

export function schemaOf(files) {
  return {count:files.length,hash:sha(JSON.stringify(files.map(({name,hash})=>[name,hash])))};
}

export function checkHistory(files, previous) {
  if (!Number.isSafeInteger(previous?.count) || previous.count < 1 || previous.count > files.length ||
      schemaOf(files.slice(0,previous.count)).hash !== previous.hash) {
    throw Error('Applied migration history changed. Restore the original SQL and append a new file.');
  }
}

// Allow additive DDL only. Prepare one statement per breakpoint so that a
// second statement cannot slip through a check on the first statement.
export function validate(files) {
  const db = new DatabaseSync(':memory:');
  let last = -1;
  try {
    db.exec('PRAGMA foreign_keys=ON');
    for (const {name,sql} of files) {
      if (!/^\d{4}_[a-zA-Z0-9_-]+\.sql$/.test(name) || Number(name.slice(0,4)) <= last) {
        throw Error('Expected a unique ordered NNNN_description.sql file: ' + name);
      }
      last = Number(name.slice(0,4));
      const changes = sql.split('--> statement-breakpoint');
      for (const chunk of changes) {
        const ddl = chunk.trim().replace(/^(?:--[^\n]*\n\s*)*/, '');
        // Only this exact additive FTS declaration is supported. Do not
        // enable arbitrary virtual tables, extension options or triggers.
        const postIndex = ddl === "CREATE VIRTUAL TABLE post_search USING fts5(post UNINDEXED, body, tokenize='trigram');";
        const create = postIndex || /^CREATE\s+(?:(?:UNIQUE\s+)?INDEX|TABLE)\s+/i.test(ddl);
        const add = /^ALTER\s+TABLE\s+(?:[\w]+|"[\w]+"|`[\w]+`|\[[\w]+\])\s+ADD\s+(?:COLUMN\s+)?/i.test(ddl);
        if ((!create && !add) || /\bAS\s+(?:SELECT|WITH)\b/i.test(ddl) ||
            (add && /\bDEFAULT\s*(?:\(|CURRENT_)/i.test(ddl))) {
          throw Error(name + ': automatic migrations must only add tables, indexes or compatible columns');
        }
        const stmt = db.prepare(ddl);
        if (stmt.sourceSQL.trim() !== ddl) throw Error(name + ': use one statement per breakpoint');
        if (add) {
          const previous = new Map(db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table'").all().map(r=>[r.name,r.sql]));
          stmt.run();
          const changed = db.prepare("SELECT name,sql FROM sqlite_schema WHERE type='table'").all()
            .find(row => previous.get(row.name) !== row.sql);
          if (!changed) throw Error(name + ': expected an added column');
          const column = db.prepare('SELECT * FROM pragma_table_info(?) ORDER BY cid DESC LIMIT 1').get(changed.name);
          if (column.notnull && (column.dflt_value === null || /^null$/i.test(column.dflt_value))) {
            throw Error(name + ': new required columns need a safe default for existing rows');
          }
          if (/\bREFERENCES\b/i.test(ddl) && (column.notnull ||
              (column.dflt_value !== null && !/^null$/i.test(column.dflt_value)))) {
            throw Error(name + ': added references must be nullable and default to NULL');
          }
        } else {
          stmt.run();
        }
      }
    }
    if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') throw Error('Invalid D1 schema');
    return schemaOf(files);
  } finally { db.close(); }
}
