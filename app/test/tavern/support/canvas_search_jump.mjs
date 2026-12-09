// Replay the document and commands emitted by the real canvas controller on a
// scrollable, fixed-height column. No iframe, network, or browser layout is used.
import fs from 'node:fs';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';

export function replay({html, operations = [], target, beforeDraw = false}) {
  const start = html.lastIndexOf('<script nonce=');
  const script = html.slice(html.indexOf('>', start) + 1, html.lastIndexOf('</script></body>'));
  const height = 72;
  let viewport = 844;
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
  const frames = [], timers = new Map();
  let clock = 0, nextTimer = 0;
  function advance(ms) {
    const until = clock + ms;
    for (;;) {
      const pending = [...timers.entries()].sort((a,b) => a[1].at-b[1].at)[0];
      if (!pending || pending[1].at > until) break;
      const [id, timer] = pending;
      timers.delete(id);
      clock = timer.at;
      timer.fn();
    }
    clock = until;
  }
  const w = Object.defineProperties(new EventTarget(), Object.getOwnPropertyDescriptors({
    document, get innerHeight() {return viewport;}, scrollX: 0, get scrollY() {return y;}, scrollTo,
    customElements: {get: () => true}, IntersectionObserver: class {observe() {} unobserve() {} takeRecords() {return [];}},
    setTimeout(fn, delay) {timers.set(++nextTimer, {fn, at: clock + (delay || 0)}); return nextTimer;},
    clearTimeout(id) {timers.delete(id);},
    requestAnimationFrame: cb => frames.push(cb), cancelAnimationFrame: () => {},
    DshTavern: {postMessage: message => posted.push(JSON.parse(message))},
  }));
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
  let remembered;
  for (const cmd of commands) {
    if (cmd === null) scrollTo(0, body.scrollHeight); // reader moved back to the last reply
    else if (typeof cmd === 'string') vm.runInContext(cmd, w);
    else if ('scroll' in cmd) {
      scrollTo(0, cmd.scroll);
      w.dispatchEvent(new Event('scroll'));
    } else if ('viewport' in cmd) {
      const previous = y;
      viewport = cmd.viewport;
      scrollTo(0, y);
      w.dispatchEvent(new Event('resize'));
      if (previous !== y) w.dispatchEvent(new Event('scroll'));
    } else if (cmd.remember) remembered = chat.children.find(c => c.dataset.node === cmd.remember);
    else advance(cmd.wait);
    while (frames.length) frames.shift()(0);
  }
  const row = chat.children.find(c => c.dataset.node === target);
  const rect = row?.getBoundingClientRect();
  return {ready: posted.find(m => m.type === 'ready'), jumps: posted.filter(m => m.type === 'jumped'),
    rows: chat.children.length, y, visible: !!rect && rect.top >= 0 && rect.bottom <= viewport, top: rect?.top,
    replaced: !!remembered && !!row && remembered !== row, marked: row?.classList.contains('dsh-jump') ?? false};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(replay(JSON.parse(fs.readFileSync(process.argv[2], 'utf8')))));
}
