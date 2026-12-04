// A small list menu shared by the phone, shop counters and the Tube: click it, or use the number keys, arrows and Enter.
export function createMenu() {
  const box = document.getElementById('menu'), title = box.querySelector('h2'), sub = box.querySelector('p'), list = box.querySelector('ol');
  let rows = [], at = 0, make = null, kind = '';
  function draw() {
    const d = make(); rows = d.rows; at = Math.min(at, rows.length - 1);
    title.textContent = d.title; sub.textContent = d.sub || ''; list.textContent = '';
    rows.forEach((r, i) => {
      const li = document.createElement('li'), b = document.createElement('button'), n = document.createElement('i'), t = document.createElement('span'), s = document.createElement('em');
      b.type = 'button'; b.disabled = !!r.off; n.textContent = i < 9 ? i + 1 : ''; t.textContent = r.label; s.textContent = r.note || '';
      b.append(n, t, s); b.className = i === at ? 'at' : ''; b.addEventListener('click', e => { e.stopPropagation(); choose(i); }); li.append(b); list.append(li);
    });
    const cur = list.children[at]; if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function choose(i) { const r = rows[i]; if (!r || r.off) return; at = i; r.act(); if (make) draw(); }
  const menu = {
    get open() { return !!make; }, get kind() { return kind; },
    // describe() is asked again after every choice, so prices and what you can afford stay current
    show(name, describe) { kind = name; make = describe; at = 0; box.hidden = false; box.dataset.kind = name; if (document.pointerLockElement) document.exitPointerLock(); draw(); },
    close() { make = null; kind = ''; box.hidden = true; },
    refresh() { if (make) draw(); },
    key(code) {
      if (!make) return false;
      if (code === 'Escape' || code === 'Backspace') menu.close();
      else if (code === 'ArrowDown' || code === 'ArrowUp') { at = (at + (code === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; draw(); }
      else if (code === 'Enter') choose(at);
      else if (/^Digit[1-9]$/.test(code)) choose(+code.slice(5) - 1);
      else return false;
      return true;
    }
  };
  box.querySelector('.x').addEventListener('click', () => menu.close());
  return menu;
}
