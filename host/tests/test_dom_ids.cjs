// Every element id the dashboard modules look up must exist in index.html, exactly once.
// A missing id makes $() return null at bind time and breaks the dashboard on load.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const publicDir = path.join(__dirname, '../public');
const html = fs.readFileSync(path.join(publicDir, 'index.html'), 'utf8');
const declared = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
const duplicates = declared.filter((id, index) => declared.indexOf(id) !== index);
assert.deepEqual(duplicates, [], 'index.html declares duplicate ids');

function modules(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return modules(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

const used = new Map();
for (const file of modules(path.join(publicDir, 'js'))) {
  const source = fs.readFileSync(file, 'utf8');
  const patterns = [
    /\$\('([^']+)'\)/g,                       // $('id')
    /getElementById\('([^']+)'\)/g,           // document.getElementById('id')
    /'\), '([a-z0-9-]+)'\)/g,                 // protect(() => launch('login'), 'error-id')
    /protect\(\w+, '([a-z0-9-]+)'\)/g,       // protect(handler, 'error-id')
    /^\s*\}, '([a-z0-9-]+)'\);/gm,           // protect(async () => {...}, 'error-id');
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) used.set(match[1], path.relative(publicDir, file));
  }
}
assert(used.size > 50, 'expected to find the dashboard id lookups, found ' + used.size);
for (const [id, file] of used) assert(declared.includes(id), file + ' looks up #' + id + ', which index.html does not declare');
console.log('PASS: all ' + used.size + ' element ids used by the dashboard modules exist once in index.html');
