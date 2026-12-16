// End-to-end harness: a real Aterus host on 127.0.0.1 with throwaway data, a fake agent and no
// tunnel (--public-url only names an address; nothing contacts it), plus an axe-core check and a
// screenshot for every page the tests visit. Test-only: never packaged or served.
import {test as base, expect} from '@playwright/test';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AXE = fs.readFileSync(path.join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
// Screenshots, axe results and logs go to the current phase's folder.
export const ARTIFACTS = path.join(ROOT, '.artifacts', process.env.ATERUS_E2E_PHASE || 'phase-7');
const PUBLIC_URL = 'https://phone.example.invalid';  // reserved name: never resolves

// A stand-in for Claude Code: echoes what you type, and prints a real sign-in error on "trigger".
const FAKE_AGENT = `#!/usr/bin/env python3
# Fake agent for end-to-end tests only. No network, no files.
import os, sys
if any(a in ('--help', '-h', '--version', '-v', 'help') for a in sys.argv[1:]):
    if sys.argv[1] in ('resume', 'fork'):
        print('Usage: codex ' + sys.argv[1] + ' [SESSION_ID]')
    else:
        print('claude fake 0.0.0 (fixture)\\nUsage: claude [--model MODEL] [--resume ID] [--fork-session] [-c, --config KEY=VALUE] [--settings FILE]')
    sys.exit(0)
# Question signals, the way Aterus asks for them per run: a terminal notification (Codex -c)
# or a hook line in the file Aterus names (Claude --settings).
SIGNAL = 'tui.notification_condition="always"' in sys.argv
HOOK = os.environ.get('ATERUS_SIGNAL_FILE')
print('Fixture agent ready. Type a message and press Enter.', flush=True)
# Which earlier session it was asked to continue, and whether as a copy (no paths printed).
if {'--resume', 'resume', 'fork'} & set(sys.argv):
    print('Continuing: ' + ' '.join(a for a in sys.argv[1:] if not a.startswith('/')), flush=True)
for line in sys.stdin:
    text = line.strip()
    if text == 'trigger':
        print('API Error: 401 authentication_error · Please run /login', flush=True)
    elif text == 'signal':
        if SIGNAL:
            sys.stdout.write('\\x1b]9;Approval requested: make deploy\\x07')
        if HOOK:
            with open(HOOK, 'a') as hook:
                hook.write('permission\\n')
        print('Waiting for your answer.', flush=True)
    elif 'Please write your working context' in text:
        # Portable context: write the reasons where Aterus asked, with a made-up token in them
        # that Aterus must remove (random each run, never a real one).
        import json, random, re, string
        name = re.search(r'aterus-context/([0-9a-f]{16})[.]json', text).group(1)
        fake = 'ghp_' + ''.join(random.choice(string.ascii_letters + string.digits) for _ in range(36))
        os.makedirs('aterus-context', exist_ok=True)
        with open(os.path.join('aterus-context', name + '.json'), 'w') as out:
            json.dump({'goal': 'Ship the login fix', 'decisions': [{'what': 'Rotate ' + fake, 'why': 'it leaked'}],
                       'next_steps': ['Run the tests']}, out)
        print('DONE', flush=True)
    elif text.startswith('Read the file aterus-context/'):
        print('CONTEXT LOADED: Ship the login fix', flush=True)
    elif text == 'ask':
        # Codex's own approval question (agents.ATTENTION_PATTERNS), for "Needs you".
        print('Would you like to run the following command?', flush=True)
    else:
        print('You said: ' + text, flush=True)
`;

// Hosts still running if the test runner exits early: stopped on the way out.
const running = new Set();
process.on('exit', () => { for (const child of running) child.kill('SIGKILL'); });
export const redact = text => text.replace(/#owner=[A-Za-z0-9_-]+/g, '#owner=<redacted>');

export class Host {
  // publicUrl: the address the host is told to call itself by. Null leaves it unset, which is
  // what the real-tunnel test needs: there the connection manager supplies the only origin.
  constructor({publicUrl = PUBLIC_URL, env = {}} = {}) {
    this.publicUrl = publicUrl;
    this.extraEnv = env;
    // The real path: on macOS the temp folder is a link (/var -> /private/var) and the host resolves it.
    this.dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aterus-e2e-')));
    for (const name of ['data', 'home', 'bin', 'workspace/app/src', 'workspace/docs']) fs.mkdirSync(path.join(this.dir, name), {recursive: true});
    // The same fixture stands in for Codex, whose approval text marks a session "Needs you".
    for (const name of ['claude', 'codex']) fs.writeFileSync(path.join(this.dir, 'bin', name), FAKE_AGENT, {mode: 0o755});
    this.port = 0;
    this.process = null;
    this.log = '';
  }

  get workspace() { return path.join(this.dir, 'workspace'); }
  get base() { return 'http://127.0.0.1:' + this.port; }

  // Push alerts the host would have sent: endpoint, size and header flags only.
  pushes() {
    const file = path.join(this.dir, 'push.log');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) : [];
  }

  // Starts the host and resolves with its one-use owner link. A restart keeps the port and data.
  async start() {
    // e2e/push-host.py is the shipped host with push alerts recorded, never sent.
    const args = ['e2e/push-host.py', '--port', String(this.port), '--workspace', this.workspace,
      '--data-dir', path.join(this.dir, 'data'),
      ...(this.publicUrl ? ['--public-url', this.publicUrl] : [])];
    // Only the fake agent and the system tools are on PATH, so no real agent is ever found or run.
    const env = {HOME: path.join(this.dir, 'home'), PATH: path.join(this.dir, 'bin') + ':/usr/bin:/bin', LANG: 'en_US.UTF-8',
      ATERUS_E2E_PUSH_LOG: path.join(this.dir, 'push.log'), ...this.extraEnv};
    const child = spawn(process.env.ATERUS_E2E_PYTHON || 'python3', args, {cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe']});
    this.process = child;
    running.add(child);
    child.once('exit', () => running.delete(child));
    let output = '';
    const owner = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('host did not start:\n' + redact(output))), 20_000);
      const read = chunk => {
        output += chunk; this.log += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:(\d+)\/#owner=[A-Za-z0-9_-]+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      };
      child.stdout.on('data', read);
      child.stderr.on('data', read);
      child.once('exit', code => { clearTimeout(timer); reject(new Error('host exited with ' + code + ':\n' + redact(output))); });
    });
    this.port = Number(new URL(owner).port);
    return owner;
  }

  async stop() {
    if (!this.process || this.process.exitCode !== null || this.process.signalCode !== null) return;
    const exited = new Promise(resolve => this.process.once('exit', resolve));
    this.process.kill('SIGTERM');
    const timer = setTimeout(() => this.process.kill('SIGKILL'), 10_000);
    await exited;
    clearTimeout(timer);
  }

  async dispose() {
    await this.stop();
    fs.rmSync(this.dir, {recursive: true, force: true});
  }
}

// Collects page errors, failed console messages, CSP violations and any attempt to start the
// tunnel (the tests never turn phone access on); the tests assert none happen.
export function watch(page) {
  const problems = [];
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/connect/start') problems.push('tunnel start requested'); });
  page.on('pageerror', error => problems.push('pageerror: ' + error.message));
  page.on('console', message => {
    if (message.type() === 'error' || /Content Security Policy/i.test(message.text())) problems.push(message.type() + ': ' + message.text());
  });
  // Diagnostics, kept beside the problems rather than in them: a navigation or a reload is not
  // a problem, but when a page fails to reach the state a test is waiting for, how many times
  // it navigated and what it said on the way is the first thing worth knowing.
  const log = {navigations: 0, loads: 0, console: [], urls: [], lookups: []};
  // Every answer the page got for a session lookup, with its status: the one thing that says
  // whether the terminal closed because the session was gone or because the question failed.
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.pathname.startsWith('/api/session')) log.lookups.push({path: url.pathname + url.search, status: response.status()});
  });
  // Any request that never arrived, named. A module or a stylesheet the host refused is how a
  // page comes up empty, and the console only ever says "Failed to load resource".
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    log.lookups.push({path: url.pathname + url.search, failed: request.failure()?.errorText || 'failed'});
  });
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) { log.navigations += 1; log.urls.push(frame.url()); }
  });
  page.on('load', () => { log.loads += 1; });
  page.on('console', message => { log.console.push(message.type() + ': ' + message.text()); });
  // Hung off the array, never in it: the tests assert `expect(problems).toEqual([])`, and deep
  // equality compares an array's own enumerable properties, so an enumerable one here would fail
  // every one of those assertions.
  Object.defineProperty(problems, 'log', {value: log, enumerable: false});
  return problems;
}

// Runs an action and, if it fails -- and only then -- records what the page actually shows,
// because "element is not visible" says nothing about which view won instead. This wraps the
// action the test already performed: it adds no wait of its own, raises no timeout and retries
// nothing. On success it costs one try/catch.
export async function explain(page, label, log, selector, action) {
  try {
    await action();
  } catch (failure) {
    const state = await page.evaluate(sel => {
      const seen = name => {
        const node = document.getElementById(name);
        if (!node) return null;
        const style = getComputedStyle(node);
        return {hidden: node.hidden, display: style.display, visibility: style.visibility,
          rect: node.getBoundingClientRect().toJSON()};
      };
      const target = document.querySelector(sel);
      const chain = [];
      for (let node = target; node && node !== document.body; node = node.parentElement) {
        const style = getComputedStyle(node);
        chain.push({tag: node.tagName.toLowerCase(), id: node.id || null, hidden: node.hidden,
          display: style.display, visibility: style.visibility, opacity: style.opacity});
      }
      return {
        url: location.href,
        hash: location.hash,
        title: document.title,
        targetExists: !!target,
        ancestors: chain,
        auth: seen('auth'),
        pairForm: seen('pair-form'),
        pairFields: seen('pair-fields'),
        pairCodeFilled: !!(document.getElementById('pair-code') || {}).value,
        // Which top-level view is actually on screen.
        visibleViews: [...document.querySelectorAll('[id^="view-"], main, #auth, #app')]
          .filter(node => node.getBoundingClientRect().height > 0)
          .map(node => node.id || node.tagName.toLowerCase()),
        heading: (document.querySelector('h1, h2') || {}).textContent || null,
        // For a terminal that produced nothing: what it holds, and whether the session is live.
        outputText: (document.getElementById('output') || {}).textContent?.slice(-400) ?? null,
        outputLength: (document.getElementById('output') || {}).textContent?.length ?? null,
        status: (document.getElementById('session-status') || {}).textContent || null,
        terminalInput: (document.getElementById('terminal-input') || {}).value ?? null,
        serviceWorker: {
          controlled: !!navigator.serviceWorker?.controller,
        },
      };
    }, selector);
    const dump = {label, selector, state, pageLog: log || null, error: String(failure).split('\n')[0]};
    fs.mkdirSync(path.join(ARTIFACTS, 'diagnosis'), {recursive: true});
    fs.writeFileSync(path.join(ARTIFACTS, 'diagnosis', label + '.json'), JSON.stringify(dump, null, 2));
    await page.screenshot({path: path.join(ARTIFACTS, 'diagnosis', label + '.png'), fullPage: true})
      .catch(() => {});
    throw failure;
  }
}

// axe-core (WCAG 2.2 AA and best practices) plus a full-page screenshot, named by project and step.
export async function audit(page, testInfo, step) {
  const name = testInfo.project.name + '-' + step;
  await page.evaluate(AXE);  // evaluated by the browser's debugger, not injected into the page
  const result = await page.evaluate(() => window.axe.run(document, {runOnly: {type: 'tag',
    values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']}}));
  fs.mkdirSync(path.join(ARTIFACTS, 'axe'), {recursive: true});
  fs.writeFileSync(path.join(ARTIFACTS, 'axe', name + '.json'), JSON.stringify(result.violations, null, 2));
  await page.screenshot({path: path.join(ARTIFACTS, 'screenshots', name + '.png'), fullPage: true});
  expect(result.violations.map(v => v.id + ': ' + v.nodes.map(n => n.target.join(' ')).join(', ')), step + ' has no axe violations').toEqual([]);
}

// Opens the owner link and finishes or skips the welcome, landing on Sessions.
export async function signIn(page, owner) {
  await page.goto(owner);
  await expect(page).toHaveURL(/#\/(welcome|sessions)$/);
  if (page.url().endsWith('#/welcome')) await page.locator('#welcome-skip').click();
  await expect(page).toHaveURL(/#\/sessions$/);
}

export const test = base.extend({
  host: async ({}, use) => {
    const host = new Host();
    try { await use(host); }
    finally {
      fs.mkdirSync(path.join(ARTIFACTS, 'logs'), {recursive: true});
      // Logs are the only artifact with text from the host; the owner token is removed from them.
      fs.writeFileSync(path.join(ARTIFACTS, 'logs', path.basename(host.dir) + '.log'), redact(host.log));
      await host.dispose();
    }
  },
});
export {expect};
