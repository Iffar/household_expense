// Highlights the section being read in the table of contents.
(() => {
  const links = [...document.querySelectorAll('.toc a')], map = new Map(links.map(a => [a.getAttribute('href').slice(1), a]));
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver(es => es.forEach(e => {
    if (!e.isIntersecting) return;
    links.forEach(a => a.classList.remove('on')); const a = map.get(e.target.id); if (a) a.classList.add('on');
  }), { rootMargin: '-90px 0px -70% 0px' });
  document.querySelectorAll('.doc section').forEach(s => io.observe(s));
})();
