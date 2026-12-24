// The tests get a localStorage and a sessionStorage of their own (IB-150). In the browser's own ones
// is the training log: this page is online with the app, and open in a second tab it even reached the
// account. The app in a frame shares them (22-app.js), and hears of a change as another tab would.
const contents = { localStorage: new Map(), sessionStorage: new Map() };
const windows = new Set();

window.useTestStorage = win => {
  windows.add(win);
  for (const [name, items] of Object.entries(contents)) {
    const change = (key, newValue) => {
      const oldValue = items.get(key) ?? null;
      if (key === null ? !items.size : oldValue === newValue) return;
      if (key === null) items.clear(); else if (newValue === null) items.delete(key); else items.set(key, newValue);
      for (const other of windows) {
        if (other !== win) setTimeout(() => other.closed || other.dispatchEvent(new other.StorageEvent('storage', { key, oldValue, newValue })));
      }
    };
    // A class for each window: a case can fill up the storage of one and not of the others.
    Object.defineProperty(win, name, { configurable: true, value: new class {
      get length() { return items.size; }
      key(i) { return [...items.keys()][i] ?? null; }
      getItem(key) { return items.get(String(key)) ?? null; }
      setItem(key, value) { change(String(key), String(value)); }
      removeItem(key) { change(String(key), null); }
      clear() { change(null, null); }
    }() });
  }
};
window.useTestStorage(window);
