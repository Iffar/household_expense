"use strict";
document.querySelectorAll('[data-sample]').forEach(b => b.addEventListener('click', () => openSample('app/')));

// The hero card: a small ledger of shared purchases. Each purchase is split equally;
// whoever has paid the least compared with their share is next.
(() => {
  const P = [{ id: 'a', name: 'Anna', c: '#2f8fa6' }, { id: 'b', name: 'Bence', c: '#e08a2e' }, { id: 'm', name: 'Mama', c: '#8a5cc2' }];
  const paid = { a: 46200, b: 21800, m: 33000 }, share = { a: 33666.67, b: 33666.67, m: 33666.66 };
  const items = [['Heti bevásárlás', 18600], ['Áramszámla', 21300], ['Pékség', 3200], ['Gázszámla', 24800], ['Drogéria', 6900], ['Vízdíj', 8100], ['Piac', 11400], ['Internet', 7990]];
  let k = 0, last = '';
  const fmt = v => Math.round(v).toLocaleString('hu-HU').replace(/ /g, ' ') + ' Ft';
  const $ = id => document.getElementById(id);
  const pick = $('pick');
  pick.innerHTML = P.map(p => `<button type="button" data-p="${p.id}"><i class="dot" style="background:${p.c};width:9px;height:9px;border-radius:50%;display:inline-block"></i>${p.name}</button>`).join('');
  $('bars').innerHTML = P.map(p => `<span class="nm"><i class="dot" style="background:${p.c}"></i>${p.name}</span><span class="track"><span class="seg" data-s="${p.id}"></span></span><span class="amt" data-a="${p.id}"></span>`).join('') + '<span class="legend"><span>még fizetnie kell</span><span>neki jár</span></span>';
  function draw() {
    const net = {}; P.forEach(p => net[p.id] = paid[p.id] - share[p.id]);
    const max = Math.max(1, ...P.map(p => Math.abs(net[p.id])));
    P.forEach(p => {
      const v = net[p.id], w = Math.abs(v) < 1 ? 0 : Math.max(2, Math.abs(v) / max * 50);
      const s = document.querySelector(`[data-s="${p.id}"]`);
      s.className = 'seg ' + (v < 0 ? 'owe' : 'get'); s.style.width = w + '%'; s.style.left = (v < 0 ? 50 - w : 50) + '%';
      document.querySelector(`[data-a="${p.id}"]`).textContent = (v > 0.5 ? '+' : '') + fmt(Math.abs(v) < 0.5 ? 0 : v);
    });
    const order = [...P].sort((x, y) => net[x.id] - net[y.id]), first = order[0];
    const even = net[order[order.length - 1].id] - net[first.id] < 1;
    const name = even ? 'Bárki' : first.name, who = $('who');
    if (name !== last) { who.textContent = name; if (last) { who.classList.remove('swap'); void who.offsetWidth; who.classList.add('swap'); } last = name; }
    $('why').textContent = even ? 'Most mindenki pontosan a részét fizette.' : `${first.name} fizetett eddig a legkevesebbet a közös dolgokból a saját részéhez képest.`;
    $('itemName').textContent = items[k % items.length][0]; $('itemAmt').textContent = fmt(items[k % items.length][1]);
  }
  pick.addEventListener('click', e => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const [n, amt] = items[k % items.length], p = P.find(x => x.id === b.dataset.p);
    paid[p.id] += amt; P.forEach(x => share[x.id] += amt / P.length);
    const li = document.createElement('li'); li.innerHTML = `<span>${p.name} fizette: ${n}</span><span>${fmt(amt)}</span>`;
    $('log').prepend(li); k++; draw();
  });
  draw();
})();
