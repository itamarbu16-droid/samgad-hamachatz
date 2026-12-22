import {cpSync, mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
const require=createRequire(import.meta.url);
const root=dirname(require.resolve('pdfjs-dist/package.json'));
const dest=join(process.cwd(),'public','pdfjs-5.7.284');
mkdirSync(dest,{recursive:true});
cpSync(join(root,'legacy','build','pdf.worker.min.mjs'),join(dest,'pdf.worker.min.mjs'));
for(const name of ['cmaps','standard_fonts','wasm']) cpSync(join(root,name),join(dest,name),{recursive:true});
