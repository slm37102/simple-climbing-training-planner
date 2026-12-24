// sw.js itself, run with stand-ins for the worker, its caches and the network. A real service
// worker would take over this page.
import { test, assert, assertEq } from '../harness.js';

const HOME = new URL('../../', import.meta.url).href;

// `network(request)` answers for the network. The cache of an older version is still there.
async function worker(network) {
  const code = await (await fetch(HOME + 'sw.js', { cache: 'reload' })).text();
  const on = {}, asked = [], boxes = new Map([['an older version', new Map([[HOME, 'old page']])]]);
  const caches = {
    async open(name) {
      if (!boxes.has(name)) boxes.set(name, new Map());
      const box = boxes.get(name);
      return {
        async addAll(files) { for (const file of files) { asked.push(file); box.set(new URL(file.url ?? file, HOME).href, 'from the cache'); } },
        async match(request, { ignoreSearch } = {}) {
          const url = new URL(request.url ?? request, HOME);
          if (ignoreSearch) url.search = '';
          return box.get(url.href);
        }
      };
    },
    keys: async () => [...boxes.keys()],
    delete: async name => boxes.delete(name)
  };
  const self = { claimed: false, addEventListener(type, fn) { on[type] = fn; }, skipWaiting: async () => {}, clients: { claim: async () => { self.claimed = true; } } };
  class FromHome extends Request { constructor(url, init) { super(new URL(url, HOME), init); } }
  new Function('self', 'caches', 'fetch', 'Request', code)(self, caches, network, FromHome);
  const it = {
    asked, self, boxes,
    async run(type) { const waits = []; on[type]({ waitUntil: p => waits.push(p) }); await Promise.all(waits); },
    // What the page gets, or null if the worker leaves the request to the browser.
    async get(url, mode = 'cors') {
      let answer = null;
      on.fetch({ request: { url: new URL(url, HOME).href, mode, destination: mode === 'navigate' ? 'document' : '' }, respondWith(p) { answer = p; } });
      return answer && Promise.race([answer, new Promise(done => setTimeout(done, 300, 'still waiting for the network'))]);
    }
  };
  await it.run('install');
  return it;
}
const weakSignal = () => new Promise(() => {}); // no answer, and no error either
const offline = async () => { throw new TypeError('Failed to fetch'); };

test('[IB-114] a new version gets its files from the server, not from the browser\'s own cache', async () => {
  const it = await worker(weakSignal);
  assertEq([...new Set(it.asked.map(file => file.cache))], ['reload'], 'the browser may keep the last version\'s files for an hour');
  assert(it.asked.some(file => file.url === HOME + 'js/app.js'), 'fixture: these are the app\'s files');
  await it.run('activate');
  assertEq([it.boxes.has('an older version'), it.boxes.size, it.self.claimed], [false, 1, true], 'then the older version goes, and open pages hear of it');
});

test('[IB-116] every file that the app loads is kept for later, so nothing is missing without signal', async () => {
  const kept = (await worker(weakSignal)).asked.map(file => file.url), found = new Set(), open = [HOME + 'index.html'];
  const names = { html: /(?:src|href)="([^"]+)"/g, js: /\b(?:from|import)\s*\(?["'](\.[^"']+)/g, css: /url\(["']?([^"')]+)/g };
  while (open.length) {
    const url = open.pop(), [type] = url.match(/\w+$/);
    if (found.has(url) || !url.startsWith(HOME)) continue;
    found.add(url);
    if (names[type]) open.push(...[...(await (await fetch(url)).text()).matchAll(names[type])].map(([, name]) => new URL(name, url).href.split('#')[0]));
  }
  assert(found.size > 25 && found.has(HOME + 'js/views/guides.js'), `fixture: found ${found.size}`);
  assertEq([...found].filter(url => !kept.includes(url)), []);
});

test('[IB-116] with a weak signal the page comes from the cache, with the files it belongs to', async () => {
  const it = await worker(weakSignal);
  for (const address of ['./', './index.html', './?source=pwa']) assertEq(await it.get(address, 'navigate'), 'from the cache', address);
  assertEq(await it.get('./js/app.js'), 'from the cache');
});

test('[IB-116] what is not in the cache comes from the network, and Google\'s addresses are left alone', async () => {
  let it = await worker(async request => `network: ${request.url}`);
  assertEq(await it.get('./docs/return-from-tweak.md', 'navigate'), `network: ${HOME}docs/return-from-tweak.md`);
  for (const url of ['https://firestore.googleapis.com/x', 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js']) assertEq(await it.get(url), null, url);
  it = await worker(offline);
  assertEq(await it.get('./no/such/page', 'navigate'), 'from the cache', 'offline, any address still opens the app');
  assertEq(await it.get('./no/such/file.js').catch(e => e.message), 'Failed to fetch');
});
