// The four prompts the Guide page offers, and the stand-in agent's scripted reply to each.
//
// One source for three things that must not drift apart:
//   - dist/guide.html prints these prompts verbatim (tests/site.cjs checks every one);
//   - e2e/media.shots.mjs builds the stand-in agent's script table from this file and runs
//     every prompt in the demo project, so each card on the site is a prompt that has been
//     typed into a real session;
//   - the demo transcript on dist/index.html is the first prompt's reply, line for line
//     (tests/site.cjs checks that too).
//
// The replies are a fixture, not an agent's work: they are what the stand-in agent prints so
// the screenshots and the website show the same session. Nothing on the website claims they
// came from a real agent.

export const ANSWER = 'yes, run the tests';

export const PROMPTS = [
  {
    id: 'cart',
    title: 'Fix a bug you can describe',
    prompt: 'Fix the cart rounding bug.',
    next: 'Leave it running. When the agent asks to run the tests, the choices are waiting on your phone.',
    // Long enough to fill a phone's terminal: a 30-row terminal with nine lines in it is
    // mostly empty black, and every screenshot of this session showed that gap.
    reply: [
      '* Reading src/cart.js',
      '* Reading src/checkout.js',
      '* Reading test/cart.test.js',
      '  3 files, 412 lines',
      '',
      '* Found it: subtotal() rounds every item',
      '  before adding them up, so three items at',
      '  $0.335 come to $1.02 while the receipt',
      '  says $1.01.',
      '',
      '* Looked for every caller:',
      '    src/checkout.js:88    subtotal(cart)',
      '    src/api/orders.js:140 subtotal(items)',
      '  Both want the same total, so one fix does.',
      '',
      '* Edited src/cart.js (+4 -3)',
      '    - items.map(round).reduce(add)',
      '    + round(items.reduce(add))',
      '* Edited src/checkout.js (+1 -1)',
      '* Added test/cart.rounding.test.js (+18)',
      '    3 x $0.335 is $1.01',
      '    an empty cart is $0.00',
      '    rounding happens once',
      '',
      'Would you like to run the following command?',
      '  $ npm test',
    ],
  },
  {
    id: 'docs',
    title: 'Write the release notes',
    prompt: 'Write the release notes for 2.4.',
    next: 'Start it before you leave your desk, and read the draft from your phone.',
    reply: [
      '* Reading pull requests since 2.3.0',
      '* 14 changes: 5 features, 7 fixes',
      '* Writing CHANGELOG.md for 2.4.0',
    ],
  },
  {
    id: 'search',
    title: 'Find out why something is slow',
    prompt: 'Why is product search slow?',
    next: 'A question, not an instruction: let it look before it changes anything.',
    reply: [
      '* Profiling GET /products?q=lamp',
      '* 38 of 52 ms is a full table scan',
      '* Adding migration 0012_name_index.sql',
    ],
  },
  {
    id: 'todo',
    title: 'Take stock before you start',
    prompt: 'List every TODO left in src.',
    next: 'Ask for a list first, then pick what to do next from the bus.',
    reply: [
      '* Searching src for TODO',
      '* 3 left: cart.js, search.js, checkout.js',
      '* Wrote them to TODO.md',
    ],
  },
];

// The reply to the approval question above, under the key the stand-in agent uses for any
// answer that starts with "y" or "1".
export const YES = [
  '  $ npm test',
  '',
  '  cart',
  '    ok  3 x $0.335 is $1.01',
  '    ok  an empty cart is $0.00',
  '    ok  rounding happens once',
  '  ok  39 other tests',
  '',
  '  42 passing (1.2s)',
  '* Done. 3 x $0.335 now totals $1.01.',
];

// The table the stand-in agent is built from: one entry per prompt, plus the approval answer.
export const SCRIPTS = {...Object.fromEntries(PROMPTS.map(item => [item.prompt.toLowerCase(), item.reply])), yes: YES};
