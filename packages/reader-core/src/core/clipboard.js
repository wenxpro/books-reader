// 剪贴板与文件导出辅助

function copyTextFallback(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

// 统一剪贴板写入：优先异步 Clipboard API，失败或无 API 时退回 execCommand('copy')。
export function copyTextToClipboard(text, done, failed) {
  const onDone = typeof done === 'function' ? done : function () {};
  const onFailed = typeof failed === 'function' ? failed : function () {};
  const fallback = function () {
    if (copyTextFallback(text)) onDone();
    else onFailed();
  };
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    navigator.clipboard.writeText(text).then(onDone).catch(fallback);
  } else {
    fallback();
  }
}
