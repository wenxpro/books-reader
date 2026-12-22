// fetch-gz.js — 拉取 JSON 数据文件，优先同名 .gz 压缩副本并解压，失败回退原 JSON。
// 内容目录由 build-data 生成 data/*.json.gz 旁路文件；移动端 www 只打包压缩版，
// Web / DSH 宿主则两份共存。无 DecompressionStream（旧 Safari）的环境直接跳过 .gz。
// 纯逻辑（fetch 可注入），无 DOM 依赖。

async function fetchJsonRaw(fetchImpl, url) {
  const res = await fetchImpl(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

/** 直接读取一个 .gz 压缩的 JSON 文件（不存在原 JSON 回退）；无 DecompressionStream 时抛错。 */
export async function fetchGzJson(url, fetchImpl) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前系统不支持解压 .gz');
  const doFetch = fetchImpl || ((...args) => fetch(...args));
  const res = await doFetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
  return JSON.parse(text);
}

export async function fetchJsonGz(url, fetchImpl) {
  const doFetch = fetchImpl || ((...args) => fetch(...args));
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const res = await doFetch(url + '.gz', { cache: 'no-cache' });
      if (res.ok && res.body) {
        const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
        return JSON.parse(text);
      }
    } catch {
      // .gz 不存在 / 解压或解析失败：回退原 JSON，不抛错
    }
  }
  return fetchJsonRaw(doFetch, url);
}
