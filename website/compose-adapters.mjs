import {createHash} from 'node:crypto';
import {lstat,readFile,realpath,mkdir,writeFile} from 'node:fs/promises';
import {join,relative,resolve,sep} from 'node:path';
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export async function validateAdapterArtifact(directory,pin){
  const directoryInfo=await lstat(directory);
  if(directoryInfo.isSymbolicLink()||!directoryInfo.isDirectory())throw new Error('Adapter artifact root must be a nonsymlink directory');
  const base=await realpath(directory);
  async function file(path){
    if(!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(path)||path.split('/').some(x=>!x||x==='.'||x==='..'))throw new Error('Unsafe adapter artifact path');
    let current=base;
    for(const part of path.split('/')){current=join(current,part);if((await lstat(current)).isSymbolicLink())throw new Error('Adapter symlinks are not allowed');}
    const target=await realpath(current);
    if(relative(base,target).startsWith('..'+sep)||relative(base,target)==='..')throw new Error('Adapter artifact escapes root');
    const info=await lstat(current);if(!info.isFile()||info.size>5_000_000)throw new Error('Adapter artifact must be a bounded regular file');
    return readFile(current);
  }
  const bytes=await file('manifest.json');
  if(!/^[a-f0-9]{64}$/.test(pin.artifact_manifest_sha256||'')||sha256(bytes)!==pin.artifact_manifest_sha256)throw new Error('Adapter manifest does not match the pinned hash');
  const manifest=JSON.parse(bytes);
  if(manifest.repository!==pin.repository||manifest.audited_source_commit!==pin.audited_source_commit||!/^[a-f0-9]{40}$/.test(pin.audited_source_commit))throw new Error('Adapter source commit does not match pin');
  if(manifest.catalog_site_commit!==pin.catalog_site_commit||!/^[a-f0-9]{40}$/.test(pin.catalog_site_commit||''))throw new Error('Adapter site commit does not match pin');
  if(!Array.isArray(manifest.files)||manifest.files.length>100)throw new Error('Invalid adapter file manifest');
  const names=manifest.files.map(x=>x.path);
  if(JSON.stringify(names)!==JSON.stringify([...pin.allowed_files].sort())||new Set(names).size!==names.length)throw new Error('Adapter file list differs from the explicit allowlist');
  const files=[];
  for(const item of manifest.files){
    if(!/^[a-f0-9]{64}$/.test(item.sha256))throw new Error('Invalid adapter checksum');
    const content=await file(item.path);if(sha256(content)!==item.sha256)throw new Error('Adapter checksum mismatch: '+item.path);
    files.push({path:item.path,content});
  }
  const metadata=files.find(x=>x.path==='metadata.json');const record=files.find(x=>x.path==='opp.json');
  if(!metadata||!record||!files.some(x=>x.path==='index.html'))throw new Error('Adapter artifact lacks required files');
  const opp=JSON.parse(record.content);if(opp.type!=='opp/project'||opp.payload?.links?.home!=='https://idel.openat.nextera.one/adapters/')throw new Error('Unexpected adapter project record');
  JSON.parse(metadata.content);
  return {manifest,manifestBytes:bytes,files};
}
export async function mountAdapterArtifact(directory,target,pin){
  const artifact=await validateAdapterArtifact(directory,pin);
  for(const {path,content}of [...artifact.files,{path:'manifest.json',content:artifact.manifestBytes}]){
    const dest=resolve(target,path);await mkdir(join(dest,'..'),{recursive:true});await writeFile(dest,content);
  }
  return {repository:pin.repository,audited_source_commit:pin.audited_source_commit,catalog_site_commit:pin.catalog_site_commit,manifest_sha256:pin.artifact_manifest_sha256,mount:'/adapters/'};
}
