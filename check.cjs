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
assert.equal(JSON.parse(fs.readFileSync(__dirname+'/dist/releases.json','utf8')).host_version,version,'dist/releases.json host_version');
for(const file of ['dist/index.html','README.md']){
  const shown=[...fs.readFileSync(__dirname+'/'+file,'utf8').matchAll(/\bv(\d+\.\d+\.\d+)\b/g)].map(m=>m[1]);
  assert(shown.length,file+' should show the host version');
  for(const value of shown)assert.equal(value,version,file+' shows v'+value);
}
const spec=fs.readFileSync(__dirname+'/host/desktop.spec','utf8');
assert.match(spec,/'CFBundleShortVersionString':\s*version\b/,'desktop.spec must take its version from host/VERSION');
assert.doesNotMatch(spec,/'CFBundleShortVersionString':\s*'/,'desktop.spec must not hardcode a version');
console.log('PASS: host/VERSION '+version+' matches releases.json, website, README and desktop.spec');
