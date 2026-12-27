import { spawn } from 'node:child_process';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const origin = port => 'http://127.0.0.1:' + port;
const validPort = port => Number.isInteger(port) && port > 0 && port <= 65535;

function openLocal(port) {
  if (!process.argv.includes('--open') || !validPort(port)) return;
  const command = process.platform === 'win32' ? ['rundll32.exe','url.dll,FileProtocolHandler']
    : process.platform === 'darwin' ? ['open'] : ['xdg-open'];
  const child = spawn(command[0],[...command.slice(1),origin(port)],{
    detached:true,stdio:'ignore',windowsHide:true,
  });
  child.once('error', () => console.log('请在浏览器中打开 ' + origin(port)));
  child.unref();
}

// PGlite uses a single process per data directory. Take a lock before touching
// PostgreSQL, including when two launchers specify different HTTP ports.
export function singleInstance(directory) {
  const lock = join(directory,'.wasd.lock');
  const record = port => JSON.stringify({pid:process.pid,port});
  const create = () => writeFileSync(lock,record(0),{flag:'wx',mode:0o600});
  try { create(); } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let instance;
    try { instance = JSON.parse(readFileSync(lock,'utf8')); } catch { /* Other process is starting. */ }
    let running = true;
    if (Number.isInteger(instance?.pid) && instance.pid > 0) {
      try { process.kill(instance.pid,0); } catch (e) { running = e.code !== 'ESRCH'; }
    }
    if (running) {
      const port = instance?.port;
      console.log('WASD 已在运行' + (validPort(port) ? ' · ' + origin(port) : '，请等待启动。'));
      openLocal(port);
      return null;
    }
    // Only the program's own PID file is stale. The database and uploads are preserved.
    unlinkSync(lock);
    create();
  }
  process.once('exit',() => {
    try {
      if (JSON.parse(readFileSync(lock,'utf8')).pid === process.pid) unlinkSync(lock);
    } catch { /* The lock is no longer ours. */ }
  });
  return port => {
    writeFileSync(lock,record(port));
    openLocal(port);
  };
}
