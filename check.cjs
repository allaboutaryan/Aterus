const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const context=vm.createContext({URL,document:{getElementById:()=>({addEventListener(){}})}});
vm.runInContext(fs.readFileSync(__dirname+'/dist/connect.js','utf8'),context);
assert.equal(context.hostOrigin('https://my-aterus.example'),'https://my-aterus.example/');
for(const value of ['http://example.com','https://user:pass@example.com','https://example.com/#owner=secret','https://example.com/?code=x','https://example.com/path','https://127.0.0.1:4380'])assert.throws(()=>context.hostOrigin(value));
const html=fs.readFileSync(__dirname+'/dist/index.html','utf8');
for(const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)){const ref=match[1];if(!ref.startsWith('http') && ref!=='./')assert(fs.existsSync(__dirname+'/dist/'+ref),ref+' must exist');}
console.log('PASS: host navigation rejects credentials/tokens/non-HTTPS; portal links resolve');

// One version source: host/VERSION. Everything that shows or ships a version must match it.
const version=fs.readFileSync(__dirname+'/host/VERSION','utf8').trim();
assert.match(version,/^\d+\.\d+\.\d+$/,'host/VERSION must be MAJOR.MINOR.PATCH');
assert.equal(JSON.parse(fs.readFileSync(__dirname+'/release/releases.json','utf8')).host_version,version,'release/releases.json host_version');
// Two versions, and they are not interchangeable. host/VERSION is what is being built;
// dist/published.json is the newest release anybody can download. This rule used to require the
// public pages to show host/VERSION, which is how a development build came to be the version
// the website advertised. Anything a reader can act on names the published one.
const published=JSON.parse(fs.readFileSync(__dirname+'/dist/published.json','utf8'));
assert.match(published.version,/^\d+\.\d+\.\d+$/,'dist/published.json must name a released version');
const order=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);return x[0]-y[0]||x[1]-y[1]||x[2]-y[2];};
assert(order(published.version,version)<=0,'the published release cannot be ahead of host/VERSION');
for(const file of ['dist/index.html','dist/install.html','README.md']){
  const text=fs.readFileSync(__dirname+'/'+file,'utf8').split(published.downloads).join('');
  const shown=[...text.matchAll(/\bv(\d+\.\d+\.\d+)\b|"softwareVersion":"(\d+\.\d+\.\d+)"/g)].map(m=>m[1]||m[2]);
  for(const value of shown)assert.equal(value,published.version,file+' shows v'+value+', which is not the published release');
}
// The install page writes its version rather than typing one, so it has none of its own to find.
assert(fs.readFileSync(__dirname+'/dist/install.html','utf8').includes('id="mac-version"'),'install.html writes the published version');
const spec=fs.readFileSync(__dirname+'/host/desktop.spec','utf8');
assert.match(spec,/'CFBundleShortVersionString':\s*version\b/,'desktop.spec must take its version from host/VERSION');
assert.doesNotMatch(spec,/'CFBundleShortVersionString':\s*'/,'desktop.spec must not hardcode a version');
console.log('PASS: host/VERSION '+version+' matches releases.json and desktop.spec; the website and README show the published '+published.version);

// Public links: the repository is github.com/allaboutaryan/Aterus and the site is aterus.pages.dev.
// Historical build records may name the former address, next to the current one.
const {execFileSync}=require('node:child_process');
const historical=new Set(['release/RELEASE-NOTES.md','host/VALIDATION.md','check.cjs']);
const tracked=execFileSync('git',['ls-files','-z'],{cwd:__dirname,encoding:'utf8'}).split('\0').filter(Boolean);
for(const file of tracked){
  // git ls-files lists the index; a file deleted in the worktree is still in it.
  if(historical.has(file)||!/\.(md|html|js|cjs|py|json|txt|spec|command|cmd|ps1|yaml|yml)$/.test(file))continue;
  if(!fs.existsSync(__dirname+'/'+file))continue;
  const text=fs.readFileSync(__dirname+'/'+file,'utf8');
  assert(!/allaboutaryan2|chatgpt\.site/.test(text),file+' links to a retired address');
}
for(const file of historical){
  if(file==='check.cjs')continue;
  for(const line of fs.readFileSync(__dirname+'/'+file,'utf8').split('\n'))
    if(/chatgpt\.site/.test(line))assert.match(line,/https:\/\/aterus\.pages\.dev\/ \(formerly /,file+' must name the current address first');
}
for(const file of tracked){
  if(file==='check.cjs'||!/\.(md|html|js|cjs|py|json|txt|spec)$/.test(file))continue;
  if(!fs.existsSync(__dirname+'/'+file))continue;
  assert(!/\/Users\/apple\b|Documents\/Codex\//.test(fs.readFileSync(__dirname+'/'+file,'utf8')),file+' contains a private local path');
}
console.log('PASS: public links point at allaboutaryan/Aterus and aterus.pages.dev; no private local paths');
