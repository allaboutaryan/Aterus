// A small fake DOM and host for view tests. No browser, network or real agent is used.
// Elements refuse innerHTML so tests prove views build text nodes, never markup.
const path = require('node:path');
const {pathToFileURL} = require('node:url');

const PUBLIC = path.join(__dirname, '../../public');

class ClassList {
  constructor() { this.set = new Set(); }
  add(...names) { names.forEach(name => this.set.add(name)); }
  remove(...names) { names.forEach(name => this.set.delete(name)); }
  contains(name) { return this.set.has(name); }
  toggle(name, force) {
    const on = force === undefined ? !this.set.has(name) : !!force;
    if (on) this.set.add(name); else this.set.delete(name);
    return on;
  }
}

class Element {
  constructor(tag = 'div', id = '') {
    this.tag = tag; this.id = id; this.children = []; this.value = ''; this.hidden = false;
    this.disabled = false; this.textContent = ''; this.attributes = {}; this.files = [];
    this.classList = new ClassList(); this.listeners = {}; this.open = false; this.dataset = {};
    this.parentElement = null;
  }
  set className(value) { this.classList = new ClassList(); String(value).split(/\s+/).filter(Boolean).forEach(name => this.classList.add(name)); }
  get className() { return [...this.classList.set].join(' '); }
  set innerHTML(_) { throw new Error('views must not assign innerHTML'); }
  append(...items) { this.children.push(...adopt(this, items)); }
  prepend(...items) { this.children.unshift(...adopt(this, items)); }
  replaceChildren(...items) {
    for (const child of this.children) if (child instanceof Element && !items.includes(child)) child.parentElement = null;
    this.children = adopt(this, items);
  }
  contains(node) { return node === this || this.children.some(child => child instanceof Element && child.contains(node)); }
  setAttribute(key, value) { this.attributes[key] = String(value); }
  getAttribute(key) { return this.attributes[key] ?? null; }
  removeAttribute(key) { delete this.attributes[key]; }
  // once: true really means once, as in a browser. A listener that outlived its one call
  // would let a closed sheet, or any other finished thing, go on answering for a later one.
  addEventListener(type, fn, options = {}) {
    const list = (this.listeners[type] ||= []);
    if (!options.once) return void list.push(fn);
    const single = (...args) => {
      this.listeners[type] = (this.listeners[type] || []).filter(other => other !== single);
      return fn(...args);
    };
    list.push(single);
  }
  dispatch(type, event = {}) { (this.listeners[type] || []).forEach(fn => fn(event)); }
  showModal() { this.open = true; }
  // Browsers fire 'close' as a separate task, not inside close().
  close() { if (!this.open) return; this.open = false; queueMicrotask(() => this.dispatch('close')); }
  focus() { globalThis.document.activeElement = this; }
  scrollIntoView(options = {}) { this.scrolled = options; }
  querySelector() { return null; }
  // All text under this element, the way a screen reader or user would read it.
  get text() { return [this.textContent, ...this.children.map(child => child.text ?? String(child))].filter(Boolean).join(' '); }
}

// A node has one parent, as a browser's does: putting it somewhere else moves it rather than
// showing it twice. Views that move a panel between pages are only honest if the fixture says so.
function adopt(parent, items) {
  for (const item of items) {
    if (!(item instanceof Element)) continue;
    const old = item.parentElement;
    if (old && old !== parent) old.children = old.children.filter(child => child !== item);
    item.parentElement = parent;
  }
  return items;
}

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, {value, configurable: true, writable: true});
}

class FakeTerminal {
  constructor(options) { this.options = options; this.cols = options.cols; this.rows = options.rows; this.written = []; this.element = null; }
  open(node) { this.parent = node; }
  onData(fn) { this.input = fn; }
  attachCustomKeyEventHandler(fn) { this.keyHandler = fn; }
  write(bytes, done) { this.written.push(bytes); done(); }
  reset() {}
  resize(cols, rows) { this.cols = cols; this.rows = rows; }
  dispose() { this.disposed = true; }
}

// Fresh DOM and fake host. Routes map "METHOD /path" (query ignored) to handlers
// that return data, or a failure from fail(). Unknown routes fail the test.
function createHost() {
  const nodes = {};
  const $ = id => nodes[id] ||= new Element('div', id);
  const calls = [];
  let routes = {};
  const timers = [];
  setGlobal('document', {
    getElementById: $, createElement: tag => new Element(tag), querySelectorAll: () => [], activeElement: null,
  });
  setGlobal('setInterval', fn => { timers.push(fn); return timers.length; });
  setGlobal('clearInterval', () => {});
  setGlobal('requestAnimationFrame', () => 0);
  setGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  setGlobal('Terminal', FakeTerminal);
  setGlobal('fetch', async (url, options = {}) => {
    const method = options.method || 'GET';
    const body = options.body === undefined ? undefined : JSON.parse(options.body);
    const route = method + ' ' + url.split('?')[0];
    calls.push({method, url, route, body});
    const handler = routes[route];
    if (!handler) throw new Error('unexpected request ' + route);
    const result = await handler({url, body, query: new URLSearchParams(url.split('?')[1] || '')});
    if (result && result.__failure) return {ok: false, status: result.status, json: async () => result.body};
    return {ok: true, status: 200, json: async () => result};
  });
  return {
    $, calls, timers,
    route(table) { routes = {...routes, ...table}; },
    requests: prefix => calls.filter(call => call.route.startsWith(prefix)),
  };
}

const fail = (status, error, code) => ({__failure: true, status, body: {error, code}});
const tick = async (count = 5) => { for (let i = 0; i < count; i++) await new Promise(resolve => setImmediate(resolve)); };
const load = file => import(pathToFileURL(path.join(PUBLIC, 'js', file)).href);

// A deferred response, to test what happens while a request is still in flight.
function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise, resolve};
}

module.exports = {Element, FakeTerminal, createHost, deferred, fail, load, tick};
