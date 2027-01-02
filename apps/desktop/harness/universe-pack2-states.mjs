// The states of the universe surface, measured in the engine the app ships
// on. The Chromium gate covers the same states; this file is the native
// counterpart, and the native window is the hard gate.
//
//   node harness/webkit-matrix.mjs --states harness/universe-pack2-states.mjs --out ../../docs/delivery/evidence/universe/wkwebview/matrix

const SPACE = '/harness/universe.html?multiagent=1'

function theme(color) {
  return "(() => { document.documentElement.dataset.theme = '" + color + "'; return true; })()"
}

function press(label) {
  return "(() => { const b = [...document.querySelectorAll('button')].find(x => (x.innerText || '').trim() === '" +
    label + "'); if (!b) return false; b.click(); return true; })()"
}

function replay(step) {
  return "(() => { const el = document.querySelector('.uni-replay-range'); if (!el) return false;" +
    " const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;" +
    " setter.call(el, '" + step + "'); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()"
}

export function states() {
  return [
    {
      name: 'universe-dark-800x560',
      size: { width: 800, height: 560 },
      path: SPACE,
      expect: '.uni-planet',
      theme: 'dark',
    },
    {
      name: 'universe-light-800x560',
      size: { width: 800, height: 560 },
      path: SPACE,
      expect: '.uni-planet',
      theme: 'light',
      script: theme('light'),
    },
    {
      name: 'universe-narrow-dark-800x560',
      size: { width: 800, height: 560 },
      path: SPACE,
      expect: '.uni-planet',
      theme: 'light',
      script: theme('light'),
    },
    {
      name: 'universe-xray-dark-800x560',
      size: { width: 800, height: 560 },
      path: SPACE,
      expect: ".universe[data-xray='energy']",
      theme: 'dark',
      script: press('算力透视'),
    },
    {
      name: 'universe-replay-dark-800x560',
      size: { width: 800, height: 560 },
      path: SPACE,
      expect: '.universe.is-replay',
      theme: 'dark',
      script: replay('1'),
    },
  ]
}
