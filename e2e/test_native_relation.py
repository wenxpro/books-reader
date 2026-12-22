import gzip, json, os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html")
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(extra)) if extra else ""))

# 用两条同锚点关联（路由拦截 relations.json）验证多关联气泡切换
REL_A = {
    "id": "rel-test-a", "kind": "textual", "label": "第一条解读", "note": "",
    "source": {"bookId": "bianxingji", "editionId": "main", "chapter": 1, "paragraph": 0, "start": 22, "end": 41, "exact": "发现自己已经在床上变成了一只巨大的害虫"},
    "target": {"bookId": "bianxingji-daodu", "editionId": "main", "chapter": 2, "paragraph": 0, "start": None, "end": None, "exact": None, "text": "第一条解读正文，讲的是已经变成了害虫。"},
}
REL_B = json.loads(json.dumps(REL_A))
REL_B["id"] = "rel-test-b"
REL_B["label"] = "第二条解读"
REL_B["note"] = "另一条注释"
REL_B["target"]["chapter"] = 3
REL_B["target"]["paragraph"] = 1
REL_B["target"]["text"] = "第二条解读正文，讲的是不同的段落。"

NATIVE_STUB = """
window.__nativeCalls = []; window.__nativeListeners = {};
let __realCap = null;
Object.defineProperty(window, 'Capacitor', {
  configurable: true,
  get: () => __realCap,
  set: (v) => {
    __realCap = v; if (!v) return;
    v.isNativePlatform = () => true;
    v.isPluginAvailable = (name) => name === 'NativeTts' || name === 'SelectionMenu';
    v.Plugins = v.Plugins || {};
    v.Plugins.SelectionMenu = { getStatus: () => Promise.resolve({ installed: true, actionsEnabled: true }), setActionsEnabled: () => Promise.resolve() };
    v.Plugins.NativeTts = {
      addListener: (ev, fn) => { window.__nativeListeners[ev] = fn; return { remove() {} }; },
      getVoices: () => Promise.resolve([{ voiceURI: 'v1', name: '测试音色', lang: 'zh-CN', localService: true }]),
      getState: () => Promise.resolve({ state: 'idle' }),
      start: (opts) => { window.__nativeCalls.push(['start', JSON.parse(opts.payload)]); return Promise.resolve(); },
      stop: () => { window.__nativeCalls.push(['stop']); return Promise.resolve(); },
      setRate: () => Promise.resolve(), setVoice: () => Promise.resolve(),
      pause: () => Promise.resolve(), resume: () => Promise.resolve(),
      nextParagraph: () => Promise.resolve(), prevParagraph: () => Promise.resolve(),
      previewVoice: () => Promise.resolve()
    };
  }
});
"""

with sync_playwright() as p:
    browser = p.webkit.launch()

    # ---------- 多关联气泡 ----------
    ctx = browser.new_context(viewport={"width": 1180, "height": 820})
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    _rels_body = json.dumps({"relations": [REL_A, REL_B]})
    page.route("**/data/relations.json", lambda route: route.fulfill(status=200, content_type="application/json", body=_rels_body))
    # 阅读器优先拉 relations.json.gz 并手动解压，拦截需返回 gzip 字节（不加 Content-Encoding）
    page.route("**/data/relations.json.gz", lambda route: route.fulfill(status=200, content_type="application/gzip", body=gzip.compress(_rels_body.encode())))
    page.goto(BASE + "#/read/bianxingji/main/1")
    page.wait_for_selector(".chapter-body p[data-p]", timeout=10000); page.wait_for_timeout(450)
    multi = page.locator('mark.xref[data-rels*=","]')
    check("R1 同锚点多条关联合并为一个 xref 标记", multi.count() == 1)
    multi.first.click(); page.wait_for_timeout(300)
    info = page.evaluate("""() => { const pop = document.getElementById('rel-pop'); if (!pop) return null; const dots = pop.querySelectorAll('.rel-dot'); const r = pop.getBoundingClientRect(); return { dots: dots.length, count: document.getElementById('rel-pop-count')?.textContent || '', active: document.querySelector('.rel-slide.is-active .rel-slide-title')?.textContent || '', foot: !!pop.querySelector('.rel-pop-foot'), rect: [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)], vw: innerWidth, vh: innerHeight }; }""")
    check("R2 多关联气泡显示分页点与计数", info is not None and info["dots"] == 2 and info["count"] == "1 / 2" and info["active"] == "第一条解读" and info["foot"], info)
    check("R3 气泡位置保持在视口内", info is not None and info["rect"][0] >= 0 and info["rect"][1] >= 0 and info["rect"][2] <= info["vw"] and info["rect"][3] <= info["vh"], info)
    page.locator("#rel-pop .rel-dot").nth(1).click(); page.wait_for_timeout(350)
    check("R4 点分页点切换关联卡片", page.locator("#rel-pop-count").text_content() == "2 / 2" and page.locator(".rel-slide.is-active .rel-slide-title").text_content() == "第二条解读" and page.locator(".rel-slide.is-active .rel-slide-note").text_content() == "另一条注释")
    page.keyboard.press("ArrowLeft"); page.wait_for_timeout(300)
    check("R5 键盘左方向键回到上一条", page.locator("#rel-pop-count").text_content() == "1 / 2")
    page.keyboard.press("ArrowRight"); page.wait_for_timeout(300)
    page.keyboard.press("ArrowRight"); page.wait_for_timeout(300)
    check("R6 键盘右方向键切到下一条且不越界", page.locator("#rel-pop-count").text_content() == "2 / 2")
    page.locator(".rel-pop-backdrop").click(position={"x": 5, "y": 5}); page.wait_for_timeout(200)
    check("R7 点遮罩关闭气泡", page.evaluate("() => document.getElementById('popover-root').hidden"))
    check("RZ 气泡场景无页面错误", len(errors) == 0, errors[:2])
    ctx.close()

    # ---------- 原生 TTS 桩 ----------
    ctx = browser.new_context(viewport={"width": 1180, "height": 820})
    page = ctx.new_page()
    page.add_init_script(NATIVE_STUB)
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.goto(BASE + "#/"); page.wait_for_selector(".book-card", timeout=10000)
    page.evaluate("() => localStorage.clear()")
    page.goto(BASE + "#/read/bianxingji/main/1")
    page.wait_for_selector(".chapter-body p[data-p]", timeout=10000); page.wait_for_timeout(500)
    page.locator("#tts-top-btn").click(); page.wait_for_timeout(1200)
    started = page.evaluate("""() => { const start = window.__nativeCalls.find(c => c[0] === 'start'); return start ? { chapters: start[1].chapters.map(c => c.n), segs: start[1].chapters.map(c => c.segments.length), rate: start[1].rate } : null; }""")
    check("N1 原生朗读一次提交当前章到全书末尾的队列", started is not None and started["chapters"] == [1, 2, 3] and all(n > 0 for n in started["segs"]) and started["rate"] == 1, started)
    page.evaluate("""() => window.__nativeListeners.state({ state: 'playing', chapter: { bookId: 'bianxingji', editionId: 'main', n: 1, title: '第一章' }, paragraph: 0, paragraphOrdinal: 0, paragraphTotal: 30, chapterIndex: 0 })""")
    page.wait_for_timeout(300)
    st = page.evaluate("""() => ({ barHidden: document.getElementById('tts-bar').hidden, status: document.getElementById('tts-status').textContent, reading: [...document.querySelectorAll('.chapter-body .is-reading')].map(e => e.dataset.p), hasTts: document.body.classList.contains('has-tts'), topOn: document.getElementById('tts-top-btn').classList.contains('is-on') })""")
    check("N2 原生朗读状态驱动朗读条与当前段高亮", not st["barHidden"] and st["status"].startswith("朗读 1 / 30 段") and st["reading"] == ["0"] and st["hasTts"] and st["topOn"], st)
    page.evaluate("""() => window.__nativeListeners.state({ state: 'playing', chapter: { bookId: 'bianxingji', editionId: 'main', n: 2, title: '第二章' }, paragraph: 0, paragraphOrdinal: 0, paragraphTotal: 29, chapterIndex: 1 })""")
    page.wait_for_timeout(1500)
    after = page.evaluate("""() => ({ hash: location.hash, calls: window.__nativeCalls.map(c => c[0]), chapterLabel: document.querySelector('.chapter-label')?.textContent, barHidden: document.getElementById('tts-bar').hidden, status: document.getElementById('tts-status').textContent, hasTts: document.body.classList.contains('has-tts') })""")
    check("N3 原生跨章事件自动跟页且不停止朗读", after["hash"] == "#/read/bianxingji/main/2" and "stop" not in after["calls"] and after["chapterLabel"] == "第二章" and not after["barHidden"] and after["hasTts"] and after["status"].startswith("朗读 1 / 29 段"), after)
    page.evaluate("""() => window.__nativeListeners.state({ state: 'idle', chapter: null, paragraph: -1, paragraphOrdinal: 0, paragraphTotal: 0, chapterIndex: -1 })""")
    page.wait_for_timeout(250)
    check("N4 原生朗读结束回到空闲态", page.locator("#tts-bar").evaluate("el => el.hidden") and page.locator("#tts-top-btn").get_attribute("aria-pressed") == "false")
    check("NZ 原生 TTS 场景无页面错误", len(errors) == 0, errors[:2])
    ctx.close()

    browser.close()

failed = [r for r in results if not r[1]]
print("\nTOTAL", len(results), "FAILED", len(failed))
sys.exit(1 if failed else 0)
