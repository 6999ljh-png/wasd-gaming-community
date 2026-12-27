import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

// Distribute the notices of frontend dependencies that were included by Rollup.
export function notices(): Plugin {
  return {
    name:'wasd-notices',
    apply:'build',
    generateBundle(_,bundle) {
      const directories = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue;
        for (const id of Object.keys(file.modules)) {
          const path = id.replace(/^\0/,'').replaceAll('\\','/');
          const directory = path.match(/^(.+\/node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
          if (directory && existsSync(join(directory,'package.json'))) directories.add(directory);
        }
      }
      const files = [...directories].map(dir => {
        const info = JSON.parse(readFileSync(join(dir,'package.json'),'utf8'));
        const source = readdirSync(dir).filter(name => /^(license|licence|notice|copying)(\.|$)/i.test(name))
          .map(name => readFileSync(join(dir,name),'utf8')).join('\n');
        return [info.name + ' ' + info.version, info.license, source || 'https://www.npmjs.com/package/' + info.name].join('\n');
      }).sort();
      files.unshift(readFileSync('src/Attributions.md','utf8'));
      this.emitFile({type:'asset',fileName:'third-party-licenses.txt',source:files.join('\n\n-----\n\n')});
    },
  };
}
