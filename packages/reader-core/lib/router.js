// router.js — 阅读器的 hash 路由（纯函数，可在 Node 中测试）
// 路由：
//   #/                               书架
//   #/book/<bookId>                  书页（默认版本）
//   #/book/<bookId>/<editionId>      书页（指定版本）
//   #/read/<bookId>/<editionId>/<n>        阅读器第 n 回
//   #/read/<bookId>/<editionId>/<n>?p=<p>  并定位到第 p 段（p 从 0 开始，跨书跳转用）
// 其它 → notfound

export function parseRoute(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const qIdx = raw.indexOf('?');
  const pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
  const queryPart = qIdx >= 0 ? raw.slice(qIdx + 1) : '';
  const segs = pathPart
    .split('/')
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });

  if (segs.length === 0) return { name: 'shelf' };
  if (segs[0] === 'book' && segs[1] && segs.length <= 3) {
    return { name: 'book', bookId: segs[1], editionId: segs[2] || null };
  }
  if (segs[0] === 'read' && segs[1] && segs[2] && segs[3] && segs.length === 4) {
    const n = Number(segs[3]);
    if (Number.isInteger(n) && n >= 1) {
      const route = { name: 'read', bookId: segs[1], editionId: segs[2], n };
      if (queryPart) {
        const pRaw = new URLSearchParams(queryPart).get('p');
        const p = Number(pRaw);
        if (pRaw !== null && Number.isInteger(p) && p >= 0) route.paragraph = p;
      }
      return route;
    }
  }
  return { name: 'notfound' };
}

export function shelfHash() {
  return '#/';
}

export function bookHash(bookId, editionId) {
  return '#/book/' + encodeURIComponent(bookId) + (editionId ? '/' + encodeURIComponent(editionId) : '');
}

export function readHash(bookId, editionId, n, paragraph) {
  let h = '#/read/' + encodeURIComponent(bookId) + '/' + encodeURIComponent(editionId) + '/' + Number(n);
  if (Number.isInteger(paragraph) && paragraph >= 0) h += '?p=' + paragraph;
  return h;
}
