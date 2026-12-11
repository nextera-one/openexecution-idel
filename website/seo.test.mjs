import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {pageMetadata} from './seo.mjs';
const root=fileURLToPath(new URL('../dist/presence/',import.meta.url));
const scope='https://idel.openat.nextera.one/',website='https://idel.openat.nextera.one/';
async function htmlFiles(dir,prefix=''){const names=[];for(const entry of await readdir(dir,{withFileTypes:true})){const name=prefix+entry.name;if(entry.isDirectory())names.push(...await htmlFiles(join(dir,entry.name),name+'/'));else if(name.endsWith('.html'))names.push(name);}return names.sort();}
const decode=value=>value.replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const attributes=html=>[...html.matchAll(/<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"\s*\/?\s*>/g)].map(m=>[m[1],decode(m[2])]);
const one=(rows,key)=>{const values=rows.filter(row=>row[0]===key).map(row=>row[1]);assert.equal(values.length,1,key);return values[0];};
const pages=[];for(const name of await htmlFiles(root))pages.push({name,html:await readFile(join(root,name),'utf8')});
test('every indexable document has singleton accurate social metadata and factual schema',()=>{
 for(const {name,html}of pages){
  const meta=attributes(html),noindex=meta.some(([key,value])=>key==='robots'&&value.includes('noindex'));
  if(name==='404.html'){assert.ok(noindex);assert.doesNotMatch(html,/<link rel="canonical"/);assert.doesNotMatch(html,/<script type="application\/ld\+json">/);assert.doesNotMatch(html,/property="og:image"/);continue;}
  assert.equal(noindex,false,name);
  const titles=[...html.matchAll(/<title>([^<]+)<\/title>/g)].map(m=>decode(m[1]));assert.equal(titles.length,1);
  const canonical=[...html.matchAll(/<link rel="canonical" href="([^"]+)">/g)].map(m=>decode(m[1]));assert.equal(canonical.length,1);
  const url=canonical[0];assert.ok(url.startsWith(scope),name);assert.equal(new URL(url).search,'');assert.equal(new URL(url).hash,'');
  assert.equal(one(meta,'og:url'),url);assert.equal(one(meta,'og:title'),titles[0]);assert.equal(one(meta,'twitter:title'),titles[0]);
  assert.equal(one(meta,'og:description'),one(meta,'description'));assert.equal(one(meta,'twitter:description'),one(meta,'description'));
  assert.equal(one(meta,'og:type'),'website');assert.equal(one(meta,'twitter:card'),'summary');assert.ok(one(meta,'og:site_name'));
  assert.equal(one(meta,'og:image'),'https://nextera.one/nextera-logo-0b75dbfb164e.png');assert.equal(one(meta,'twitter:image'),'https://nextera.one/nextera-logo-0b75dbfb164e.png');assert.equal(one(meta,'og:image:alt'),'Nextera logo');assert.equal(one(meta,'twitter:image:alt'),'Nextera logo');assert.equal(one(meta,'og:image:width'),'512');assert.equal(one(meta,'og:image:height'),'512');assert.equal(one(meta,'og:image:type'),'image/png');
  const scripts=[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];assert.equal(scripts.length,1);
  const data=JSON.parse(scripts[0][1]);assert.equal(data['@context'],'https://schema.org');assert.equal(data['@graph'].length,2);
  const [site,page]=data['@graph'];assert.equal(site['@type'],'WebSite');assert.equal(page['@type'],'WebPage');assert.equal(site.url,website);
  assert.equal(page.url,url);assert.equal(page.name,titles[0]);assert.equal(page.description,one(meta,'description'));assert.equal(page.inLanguage,'en');assert.equal(page.isPartOf['@id'],site['@id']);
  assert.doesNotMatch(scripts[0][1],/"(?:datePublished|dateModified|aggregateRating|review|offers|potentialAction)"/);
 }
});
test('discovery has no invented page update dates and covers actual canonical pages',async()=>{
 const sitemap=await readFile(join(root,'sitemap.xml'),'utf8').catch(error=>{if(error.code==='ENOENT'&&!true)return null;throw error;});
 const llms=await readFile(join(root,'llms.txt'),'utf8');
 const expected=pages.filter(({html})=>!/<meta name="robots" content="[^"]*noindex/.test(html)).map(({html})=>decode(html.match(/<link rel="canonical" href="([^"]+)">/)[1]));
 if(sitemap!==null){assert.doesNotMatch(sitemap,/<lastmod>/);const urls=[...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);assert.deepEqual([...urls].sort(),[...expected].sort());assert.equal(new Set(urls).size,urls.length);assert.ok((await readFile(join(root,'robots.txt'),'utf8')).includes('Sitemap: '+website+'sitemap.xml'));}
 for(const url of expected)assert.ok(llms.includes(url),url+' missing from llms');
});
test('inert JSON-LD escapes markup and rejects an unrelated page origin',()=>{
 const head=pageMetadata({siteURL:website,url:scope,siteName:'Reference',title:'A </script> & "title"',description:'Plain <description>'});
 assert.equal((head.match(/<script /g)||[]).length,1);assert.ok(head.includes('\\u003c/script\\u003e'));
 assert.throws(()=>pageMetadata({siteURL:website,url:'https://unrelated.invalid/',siteName:'Reference',title:'Title',description:'Description'}),/canonical HTTPS/);
 assert.equal(pageMetadata({noindex:true}),'');
});
