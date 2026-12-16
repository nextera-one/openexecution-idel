import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,stat,mkdtemp,writeFile,mkdir,rm,symlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {build,outputRoot,pagePaths,fixtureZip,toolRecordPaths} from '../build.mjs';
import {sha256,validateAdapterArtifact} from '../compose-adapters.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));
await build();
test('runtime project metadata retains source version without inventing release date',async()=>{
 const record=JSON.parse(await readFile(join(outputRoot,'opp.json'),'utf8'));const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
 assert.equal(record.id,'urn:opp:project:nextera-one:openexecution-idel');assert.equal(record.version,'v'+pkg.version);assert.equal(record.released,undefined);
 assert.equal(record.payload.release_status,'experimental');assert.equal(record.payload.license,'MIT');assert.equal(record.payload.license_scope,'software');
 assert.equal(record.payload.links.home,'https://idel.openat.nextera.one/');
});
test('all runtime pages have static content, OPP discovery and working local links',async()=>{
 for(const path of pagePaths){
  const html=await readFile(join(outputRoot,path,'index.html'),'utf8');assert.match(html,/<html lang="en"[^>]*>/);assert.match(html,/<h1[ >]/);const discovery=html.match(/<link rel="https:\/\/opp.openat.nextera.one\/relations\/project\/" type="application\/json" href="([^"]+)">/);assert.equal(discovery?.[1],toolRecordPaths[path]??'/opp.json');
  assert.doesNotMatch(withoutAppearance(html),/<script(?! type="application\/ld\+json")\b|<iframe\b|\son[a-z]+\s*=/i);
  assert.match(html,/<a class="skip" href="#main">/);
  for(const [,url]of html.matchAll(/(?:href|src)="(\/[^"#?]*)"/g))assert.ok(await stat(join(outputRoot,url)).catch(()=>null),`Missing ${url} on ${path}`);
 }
});
test('Terminal and Shield retain separate durable identities, source access and license scope',async()=>{
 const terminal=JSON.parse(await readFile(join(outputRoot,'terminal/opp.json'),'utf8'));
 const shield=JSON.parse(await readFile(join(outputRoot,'shield/opp.json'),'utf8'));
 const terminalHTML=await readFile(join(outputRoot,'terminal/index.html'),'utf8');
 const shieldHTML=await readFile(join(outputRoot,'shield/index.html'),'utf8');
 assert.equal(terminal.id,'urn:opp:project:nextera-one:openexecution-idel:terminal');
 assert.equal(shield.id,'urn:opp:project:nextera-one:idel-shield');
 assert.equal(terminal.payload.license,'MIT');assert.equal(terminal.payload.license_scope,'software');
 assert.equal(shield.payload.license,null);assert.equal(shield.payload.license_scope,undefined);
 for(const [name,record,html]of [['terminal',terminal,terminalHTML],['shield',shield,shieldHTML]]){
  assert.equal(record.payload.links.home,'https://idel.openat.nextera.one/'+name+'/');
  assert.equal(record.payload.release_status,'experimental');assert.equal(record.version,undefined);assert.equal(record.released,undefined);
  assert.deepEqual(await readFile(join(outputRoot,name,'opp.json')),await readFile(join(root,'website',name,'opp.json')));
  assert.ok(html.includes(`href="/${name}/opp.json"`));
  assert.ok((await readFile(join(outputRoot,'llms.txt'),'utf8')).includes(record.payload.links.home));
  assert.match(withoutAppearance(html),/No analytics or runtime scripts/);
  assert.doesNotMatch(html,/<script(?! type="application\/ld\+json")\b|<iframe\b|\son[a-z]+\s*=/i);
 }
 assert.match(terminalHTML,/idel terminal/);assert.match(terminalHTML,/local web terminal, desktop application and VS Code/);
 assert.match(terminalHTML,/Terminal sessions run on the operator’s machine/);
 assert.match(shieldHTML,/Source · access required/);assert.match(shieldHTML,/synthetic data/);
 assert.match(shieldHTML,/License · unconfirmed/);assert.match(shieldHTML,/This overview describes their individual roles/);
 assert.doesNotMatch(shieldHTML,/href="[^"]*">MIT software license/);
 const overview=await readFile(join(outputRoot,'index.html'),'utf8');
 for(const name of ['terminal','shield'])assert.ok(overview.includes(`href="/${name}/"`));
});
test('pilot guide includes real synthetic archive and published preview limits',async()=>{
 const guide=await readFile(join(outputRoot,'idel/pilot/index.html'),'utf8');const downloads=await readFile(join(outputRoot,'downloads/index.html'),'utf8');
 assert.match(guide,/Download synthetic practice ZIP/);assert.match(guide,/LOW\/MEDIUM/);assert.match(guide,/dry-run only/);
 assert.match(downloads,/releases\/tag\/v1\.1\.0-preview\.2/);assert.match(downloads,/not notarized/);
 assert.doesNotMatch(guide,/openexecution-idel.digital-pages.chatgpt.site/);
 assert.deepEqual(await fixtureZip(),await fixtureZip());
 const zip=await readFile(join(outputRoot,'downloads/idel-pilot-v1.zip'));assert.equal(zip.readUInt32LE(0),0x04034b50);assert.match(zip.toString(),/idel-pilot-v1\/pilot-input\/notes.txt/);
});
test('README table-of-contents fragments resolve to rendered headings',async()=>{
 const html=await readFile(join(outputRoot,'spec/index.html'),'utf8');
 for(const [,id]of html.matchAll(/href="#([^"]+)"/g))assert.ok(html.includes(`id="${id}"`),`Missing heading anchor ${id}`);
});
test('runtime-only output says catalog not included and exposes no terminal service assets',async()=>{
 const html=await readFile(join(outputRoot,'adapters/index.html'),'utf8');assert.match(html,/does not include/);
 for(const file of ['terminal.html','terminal.js','api-client.js'])assert.equal(await stat(join(outputRoot,file)).catch(()=>null),null);
 const composition=JSON.parse(await readFile(join(outputRoot,'composition.json'),'utf8'));assert.equal(composition.adapters,null);
});
test('discovery contains only actual pages on IDEL host',async()=>{
 const sitemap=await readFile(join(outputRoot,'sitemap.xml'),'utf8');const urls=[...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(m=>m[1]);
 assert.deepEqual(urls,pagePaths.map(path=>'https://idel.openat.nextera.one'+path));
 for(const url of urls)await stat(join(outputRoot,new URL(url).pathname,'index.html'));
});
async function fixture(){
 const dir=await mkdtemp(join(tmpdir(),'idel-static-adapters-'));const files={'index.html':'<!doctype html><h1>Adapters</h1>','metadata.json':'[]','opp.json':JSON.stringify({type:'opp/project',payload:{links:{home:'https://idel.openat.nextera.one/adapters/'}}})};
 for(const [path,content]of Object.entries(files))await writeFile(join(dir,path),content);
 const manifest={repository:'nextera-one/openexecution',audited_source_commit:'a'.repeat(40),catalog_site_commit:'b'.repeat(40),files:Object.entries(files).sort(([a],[b])=>a.localeCompare(b)).map(([path,content])=>({path,sha256:sha256(content)}))};
 const bytes=Buffer.from(JSON.stringify(manifest));await writeFile(join(dir,'manifest.json'),bytes);
 const pin={...manifest,artifact_manifest_sha256:sha256(bytes),allowed_files:manifest.files.map(x=>x.path)};
 return {dir,manifest,pin};
}
test('composition validates pinned source and all file checksums',async()=>{
 const f=await fixture();try{const artifact=await validateAdapterArtifact(f.dir,f.pin);assert.equal(artifact.files.length,3);}finally{await rm(f.dir,{recursive:true,force:true});}
});
test('composition rejects a replaced manifest even with the same claimed source commit',async()=>{
 const f=await fixture();try{await writeFile(join(f.dir,'manifest.json'),JSON.stringify({...f.manifest,extra:'changed'}));await assert.rejects(validateAdapterArtifact(f.dir,f.pin),/pinned hash/);}finally{await rm(f.dir,{recursive:true,force:true});}
});
test('composition rejects modified content and unlisted paths',async()=>{
 const f=await fixture();try{await writeFile(join(f.dir,'index.html'),'changed');await assert.rejects(validateAdapterArtifact(f.dir,f.pin),/checksum mismatch/);f.pin.allowed_files.push('secrets.txt');await assert.rejects(validateAdapterArtifact(f.dir,f.pin),/allowlist/);}finally{await rm(f.dir,{recursive:true,force:true});}
});
test('composition rejects traversal and symlink sources',async()=>{
 const f=await fixture();try{
  const changed={...f.manifest,files:[{path:'../secret',sha256:'a'.repeat(64)}]};const bytes=JSON.stringify(changed);await writeFile(join(f.dir,'manifest.json'),bytes);
  await assert.rejects(validateAdapterArtifact(f.dir,{...f.pin,artifact_manifest_sha256:sha256(bytes),allowed_files:['../secret']}),/Unsafe/);
  await writeFile(join(f.dir,'manifest.json'),JSON.stringify(f.manifest));await rm(join(f.dir,'index.html'));await symlink(join(f.dir,'metadata.json'),join(f.dir,'index.html'));
  await assert.rejects(validateAdapterArtifact(f.dir,f.pin),/symlinks/);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});

test('composition checks both the audited metadata and built catalog commits',async()=>{
 const f=await fixture();try{
  await assert.rejects(validateAdapterArtifact(f.dir,{...f.pin,audited_source_commit:'c'.repeat(40)}),/source commit/);
  await assert.rejects(validateAdapterArtifact(f.dir,{...f.pin,catalog_site_commit:'c'.repeat(40)}),/site commit/);
 }finally{await rm(f.dir,{recursive:true,force:true});}
});

function withoutAppearance(html){
 assert.equal((html.match(/id="openat-dark"/g)||[]).length,1);
 assert.equal((html.match(/id="openat-reading"/g)||[]).length,1);
 assert.doesNotMatch(html,/data-openat-js-notice|data-openat-reading-script/);
 return html.replace(/<!-- openat-reading:tools -->[\s\S]*?<!-- \/openat-reading:tools -->/g,'');
}
