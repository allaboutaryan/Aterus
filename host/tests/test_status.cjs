// Session status chips: every state has words and an icon, never colour alone. Fixtures only.
const assert = require('node:assert/strict');
const {createHost, load} = require('./fixtures/dom.cjs');

(async () => {
  createHost();
  const {statusChip, STATES} = await load('status.js');
  const states = ['running', 'viewing', 'stopping', 'stopped', 'exited', 'failed', 'interrupted', 'detached'];
  assert.deepEqual(Object.keys(STATES).sort(), [...states].sort(), 'every host session state has a chip');

  const labels = new Set();
  for (const state of states) {
    const chip = statusChip(state);
    assert.equal(chip.tag, 'span');
    assert(chip.classList.contains('status'), state);
    assert.equal(chip.children.length, 2, state + ': icon and label');
    const [icon, label] = chip.children;
    assert.equal(icon.attributes['aria-hidden'], 'true', state + ': the icon is decorative');
    assert(icon.textContent.trim(), state + ': has an icon');
    assert.match(label.textContent, /^[A-Z][a-z]+$/, state + ': has a readable word');
    labels.add(label.textContent);
  }
  assert.equal(labels.size, states.length, 'each state reads differently');
  assert(statusChip('running').classList.contains('ok'));
  assert(statusChip('failed').classList.contains('bad'));
  assert(statusChip('interrupted').classList.contains('warn'));

  // Unknown or hostile states still render as plain text.
  const odd = statusChip('<img src=x onerror=alert(1)>');
  assert.equal(odd.children[1].textContent, 'Unknown');
  assert(!odd.className.includes('<'), 'state text never becomes a class name');

  console.log('PASS: status chips pair an icon with words for every session state; unknown states are safe (fixtures only)');
})().catch(error => { console.error(error); process.exit(1); });
