// The six-digit pairing code field, on its own. Fixtures only: no browser, no network, and no
// pairing is attempted here.
const assert = require('node:assert/strict');
const {createHost, load} = require('./fixtures/dom.cjs');

(async () => {
  const {CODE_LENGTH, codeField, digitsOnly} = await load('code-field.js');
  createHost();  // codeField builds an element

  assert.equal(CODE_LENGTH, 6);

  // ---- Only digits count, however they arrive.
  assert.equal(digitsOnly('123456'), '123456');
  assert.equal(digitsOnly(' 12 34 56 '), '123456', 'a code pasted with spaces still fits');
  assert.equal(digitsOnly('12-34-56'), '123456');
  assert.equal(digitsOnly('abc123456def'), '123456');
  assert.equal(digitsOnly('1234567890'), '123456', 'never longer than the code');
  assert.equal(digitsOnly(''), '');
  assert.equal(digitsOnly(null), '', 'a field read before it is typed in is empty, not "null"');
  assert.equal(digitsOnly(undefined), '');

  // ---- The field announces itself as a one-time code of exactly six digits.
  const completed = [];
  const input = codeField('test-code', code => completed.push(code));
  assert.equal(input.id, 'test-code');
  assert.equal(input.tag, 'input');
  assert.ok(input.classList.contains('code-field'));
  assert.equal(input.attributes.inputmode, 'numeric', 'phones offer a number pad');
  assert.equal(input.attributes.autocomplete, 'one-time-code', 'so the phone can offer the code it just showed');
  assert.equal(input.attributes.maxlength, '6');
  assert.equal(input.attributes.pattern, '[0-9]{6}');

  const type = text => { input.value = text; input.oninput(); };

  // ---- Nothing happens until the sixth digit.
  for (const partial of ['1', '12', '123', '1234', '12345']) {
    type(partial);
    assert.deepEqual(completed, [], 'nothing is sent at ' + partial.length + ' digits');
  }
  type('123456');
  assert.deepEqual(completed, ['123456'], 'the sixth digit carries the code forward');

  // ---- Holding at six does not send twice; the field is not a stutter.
  type('123456');
  assert.deepEqual(completed, ['123456'], 'the same six digits are not sent again');
  type('1234567');
  assert.equal(input.value, '123456', 'a seventh digit never lands');
  assert.deepEqual(completed, ['123456'], 'and it does not count as a new code');

  // ---- A correction tries again, including the very same code.
  type('12345');
  assert.deepEqual(completed, ['123456'], 'dropping a digit sends nothing');
  type('123456');
  assert.deepEqual(completed, ['123456', '123456'], 'retyping the same code after a correction tries again');

  // ---- The same code pasted again while it still stands is not a new attempt.
  type('12 34 56');
  assert.equal(input.value, '123456', 'the field shows only the digits it will send');
  assert.deepEqual(completed, ['123456', '123456'], 'the code already sent is not sent again');

  // ---- Rubbish is cleaned out of the field as it is typed, not just on the way out.
  type('');
  type('12 34 56');
  assert.deepEqual(completed, ['123456', '123456', '123456'], 'a code pasted with spaces counts once');
  type('abcdef');
  assert.equal(input.value, '', 'letters never reach the field');
  assert.deepEqual(completed, ['123456', '123456', '123456'], 'and send nothing');

  // ---- A different code is its own attempt.
  type('654321');
  assert.equal(completed.at(-1), '654321');

  console.log('PASS: the six-digit pairing code field: digits only however they are pasted, nothing sent before the sixth digit, no double send, and a correction tries again (fixtures only)');
})();
