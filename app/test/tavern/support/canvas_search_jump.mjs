// Replay the document and commands emitted by the real canvas controller on a
// scrollable, fixed-height column. No iframe, network, or browser layout is used.
import fs from 'node:fs';
import vm from 'node:vm';

const {html, operations, target, beforeDraw} = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const start = html.lastIndexOf('<script nonce=');
const script = html.slice(html.indexOf('>', start) + 1, html.lastIndexOf('</script></body>'));
const height = 72, viewport = 844;
const posted = [];
let y = 0;

class Element extends EventTarget {
  children = [];
  dataset = {};
  attributes = new Map();
  style = {setProperty(name, value) {this[name] = value;}};
  classList = {
    contains: name => this.className?.split(' ').includes(name) ?? false,
    toggle: (name, on) => {
      const names = new Set((this.className || '').split(' ').filter(Boolean));
      if (on) names.add(name); else names.delete(name);
      this.className = [...names].join(' ');
    },
    add: name => this.classList.toggle(name, true),
    remove: name => this.classList.toggle(name, false),
  };
  get firstChild() {return this.children[0];}
  get firstElementChild() {return this.firstChild;}
  get lastElementChild() {return this.children.at(-1);}
  get parentElement() {return this.parentNode;}
  get nextElementSibling() {return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1];}
  get isConnected() {return this === chat || this === body || !!this.parentNode?.isConnected;}
  setAttribute(key, value) {this.attributes.set(key, String(value));}
  getAttribute(key) {return this.attributes.get(key) ?? null;}
  appendChild(element) {this.insertBefore(element, null);}
  insertBefore(element, next) {
    element.remove();
    this.children.splice(next ? this.children.indexOf(next) : this.children.length, 0, element);
    element.parentNode = this;
  }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  querySelectorAll(selector) {
    return this.children.flatMap(c => [...(selector === '.' + c.className ? [c] : []), ...c.querySelectorAll(selector)]);
  }
  querySelector(selector) {return this.querySelectorAll(selector)[0] ?? null;}
  getBoundingClientRect() {
    const top = chat.children.indexOf(this) * height - y;
    return {top, bottom: top + height, height};
  }
  scrollIntoView(options) {
    const top = this.getBoundingClientRect().top + y;
    scrollTo({top: options?.block === 'center' ? top - (viewport - height) / 2 : top});
  }
}
const chat = new Element(), body = new Element(), older = new Element();
older.hidden = true;
Object.defineProperty(body, 'scrollHeight', {get: () => height * chat.children.length});
function scrollTo(x, yy) {
  y = Math.max(0, Math.min(typeof x === 'object' ? x.top : yy, body.scrollHeight - viewport));
}
const document = Object.assign(new EventTarget(), {
  body, documentElement: new Element(), createElement: () => new Element(),
  getElementById: id => id === 'chat' ? chat : id === 'dsh-older' ? older : null,
});
const frames = [];
const w = {
  document, innerHeight: viewport, scrollX: 0, get scrollY() {return y;}, scrollTo,
  customElements: {get: () => true}, IntersectionObserver: class {observe() {} unobserve() {} takeRecords() {return [];}},
  setTimeout: (fn, delay) => setTimeout(fn, delay).unref(), clearTimeout,
  requestAnimationFrame: cb => frames.push(cb), cancelAnimationFrame: () => {},
  DshTavern: {postMessage: message => posted.push(JSON.parse(message))},
};
w.window = w;
vm.createContext(w);
vm.runInContext(script, w);
const commands = [...operations];
if (beforeDraw) {
  // Replay the actual request before any rows exist, as on a slower draw.
  const isRequest = c => typeof c === 'string' && c.includes('.showMessage(');
  const first = commands.find(isRequest);
  if (first) {
    const other = commands.filter(c => !isRequest(c));
    commands.splice(0, commands.length, first, ...other);
  }
}
for (const cmd of commands) {
  if (cmd === null) scrollTo(0, body.scrollHeight); // reader moved back to the last reply
  else vm.runInContext(cmd, w);
  while (frames.length) frames.shift()(0);
}
const row = chat.children.find(c => c.dataset.node === target);
const rect = row?.getBoundingClientRect();
console.log(JSON.stringify({ready: posted.find(m => m.type === 'ready'), jumps: posted.filter(m => m.type === 'jumped'),
  rows: chat.children.length, visible: !!rect && rect.top >= 0 && rect.bottom <= viewport, top: rect?.top}));
