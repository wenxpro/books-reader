// markdown.js — 解析 books-zh 分回 Markdown（纯函数，可在 Node 中测试）
// 章节文件结构：
//   # 第一回　标题 标题
//
//   > 《金瓶梅》崇祯本（绣像本） · 第 1 回
//
//   诗曰：
//
//   正文段落……
//
//   ---
//
//   [目录](../README.md) · ...      ← 导航，不进入正文

export function parseChapterMarkdown(markdown) {
  const text = String(markdown || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n');
  const lines = text.split('\n');

  let title = '';
  let start = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (line.startsWith('# ')) {
      title = line.slice(2).trim();
      start = i + 1;
    }
    break;
  }

  const paragraphs = [];
  let buf = [];
  for (let i = start; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t === '---') break;
    if (t.startsWith('>')) continue; // 顶部的版本行不进入正文
    if (!t) {
      if (buf.length) {
        paragraphs.push(buf.join('\n'));
        buf = [];
      }
      continue;
    }
    buf.push(t);
  }
  if (buf.length) paragraphs.push(buf.join('\n'));

  return { title, paragraphs };
}

// 把 "第一回　西门庆热结十弟兄　武二郎冷遇亲哥嫂" 拆成 label + name
export function splitChapterTitle(title) {
  const t = String(title || '').trim();
  const i = t.indexOf('\u3000');
  if (i < 0) return { label: '', name: t };
  return { label: t.slice(0, i), name: t.slice(i + 1).trim() };
}
