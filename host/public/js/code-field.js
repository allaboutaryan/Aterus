// The six-digit code a phone shows while it waits to be paired, typed once on the computer.
// One field rather than six boxes: a screen reader announces a single label, a pasted or
// autofilled code arrives whole, and there is no focus to shuffle between boxes. The field
// carries the flow on by itself at the sixth digit, so the code is the only thing to do here.
// Aterus never shows this code on the computer; it is read off the phone and typed here, which
// is what makes the approval mean something.
import {element} from './dom.js';

export const CODE_LENGTH = 6;

// Anything that is not a digit is dropped as it is typed. A space pasted along with the code,
// or a letter from a keyboard that offers them, would otherwise count towards the six and the
// field would carry on with the wrong thing in it.
export const digitsOnly = text => String(text ?? '').replace(/\D/g, '').slice(0, CODE_LENGTH);

export function codeField(id, onComplete) {
  const input = element('input', 'code-field');
  input.id = id;
  input.setAttribute('inputmode', 'numeric');
  input.setAttribute('autocomplete', 'one-time-code');
  input.setAttribute('maxlength', String(CODE_LENGTH));
  input.setAttribute('pattern', '[0-9]{' + CODE_LENGTH + '}');
  // The code that was last carried forward. A correction that drops below six digits clears
  // it, so retyping the same code tries again; holding at six does not send twice.
  let sent = '';
  input.oninput = () => {
    const digits = digitsOnly(input.value);
    if (digits !== input.value) input.value = digits;
    if (digits.length < CODE_LENGTH) { sent = ''; return; }
    if (digits === sent) return;
    sent = digits;
    return onComplete(digits);
  };
  return input;
}
