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

// 页面的语义父级（用于「返回目录 / 返回书架」与历史栈回退）：
//   read → 对应版本的 book 页；book → shelf；shelf → 无。
export function parentHashForRoute(route) {
  if (!route || typeof route !== 'object') return null;
  if (route.name === 'read' && route.bookId && route.editionId) return bookHash(route.bookId, route.editionId);
  if (route.name === 'book') return shelfHash();
  return null;
}

// 站内链接的页面栈策略：
//   replace — 同一层页面（翻章 / 目录跳转 / 切版本 / 列表跳段落）替换当前历史条目，不堆栈；
//   up      — 回到语义父级（书页→书架、阅读页→书页），优先 history.back() 弹出；
//   push    — 进入更深一层（书架→书页/阅读页、书页→阅读页）压入一条历史。
export function routeLinkMode(fromRoute, toRoute) {
  const a = fromRoute && fromRoute.name;
  const b = toRoute && toRoute.name;
  if (a === 'notfound') return 'replace';
  if (a && a === b) return 'replace';
  if ((a === 'book' && b === 'shelf') || (a === 'read' && b === 'book')) return 'up';
  return 'push';
}
