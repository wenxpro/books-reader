import os, sys
from playwright.sync_api import sync_playwright
BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html")
FAKE = """
(() => {
  const voices = [{ voiceURI: 'zh-cn-test', name: '测试中文', lang: 'zh-CN', localService: true, default: true }];
  window.__fakeUtter = null;
  window.__fakeEnd = () => { const u = window.__fakeUtter; window.__fakeUtter = null; if (u && typeof u.onend === 'function') u.onend(); return !!u; };
  window.__fakeError = (code) => { const u = window.__fakeUtter; window.__fakeUtter = null; if (u && typeof u.onerror === 'function') u.onerror({ error: code }); };
  function FakeUtterance(text) { this.text = text; this.onend = null; this.onerror = null; }
  Object.defineProperty(window, 'SpeechSynthesisUtterance', { configurable: true, writable: true, value: FakeUtterance });
  const synth = {
    speaking: false, pending: false, paused: false,
    getVoices: () => voices,
    speak(u) { window.__fakeUtter = u; this.speaking = true; },
    cancel() { window.__fakeUtter = null; this.speaking = false; },
    pause() { this.paused = true; }, resume() { this.paused = false; },
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, get: () => synth });
  window.__fakeSynth = synth;
})();
"""
results=[]
def check(name, cond, extra=""):
    results.append((name,bool(cond),extra)); print(("PASS " if cond else "FAIL ")+name+((" | "+str(extra)) if extra else ""))
with sync_playwright() as p:
    b=p.webkit.launch(); ctx=b.new_context(viewport={"width":1180,"height":820}); page=ctx.new_page()
    page.add_init_script(FAKE)
    errs=[]
    page.on("pageerror", lambda e: errs.append("PAGEERROR "+str(e)))
    page.on("console", lambda m: errs.append("CONSOLE "+m.text) if m.type=="error" and "interactive" not in m.text else None)
    page.goto(BASE+"#/"); page.wait_for_selector(".book-card", timeout=10000)
    page.evaluate("() => localStorage.clear()")
    page.goto(BASE+"#/read/bianxingji/main/1"); page.wait_for_selector(".chapter-body p[data-p]", timeout=10000); page.wait_for_timeout(450)
    print("chapter paras", page.locator(".chapter-body p[data-p]").count())
    # click tts top
    page.locator("#tts-top-btn").click(); page.wait_for_timeout(300)
    bar = page.evaluate("""() => { const bar=document.getElementById('tts-bar'); const top=document.getElementById('tts-top-btn'); return {hidden:bar.hidden, cls:bar.className, status:document.getElementById('tts-status').textContent, topOn:top.classList.contains('is-on'), topAria:top.getAttribute('aria-pressed'), topLabel:top.getAttribute('aria-label'), hasTts:document.body.classList.contains('has-tts'), reading:[...document.querySelectorAll('.chapter-body .is-reading')].map(e=>e.dataset.p), play: !!window.__fakeUtter, rate:document.getElementById('tts-rate-label').textContent}; }""")
    check("T1 点击顶栏朗读出现朗读条与当前段高亮", bar["hidden"]==False and "is-playing" in bar["cls"] and bar["status"].startswith("朗读 1 / ") and bar["topOn"] and bar["topAria"]=="true" and bar["topLabel"]=="暂停朗读" and bar["hasTts"] and bar["reading"]==["0"] and bar["play"] and bar["rate"]=="1×", bar)
    page.screenshot(path="/tmp/tts-playing.png")
    # rate menu
    page.locator("#tts-rate-btn").click(); page.wait_for_timeout(150)
    check("T2 语速菜单打开", page.locator("#tts-rate-menu").is_visible() and page.locator("#tts-rate-btn").get_attribute("aria-expanded")=="true")
    page.locator('#tts-rate-menu [data-action="set-tts-rate"][data-value="1.5"]').click(); page.wait_for_timeout(200)
    check("T3 选择语速 1.5 后关闭菜单并记住", not page.locator("#tts-rate-menu").is_visible() and page.locator("#tts-rate-label").text_content()=="1.5×" and page.evaluate("() => JSON.parse(localStorage.getItem('books-zh:reader:v1')).settings.ttsRate")==1.5)
    # pause
    page.locator("#tts-play-btn").click(); page.wait_for_timeout(200)
    paused = page.evaluate("() => ({hid:document.getElementById('tts-bar').hidden, cls:document.getElementById('tts-bar').className, status:document.getElementById('tts-status').textContent, label:document.getElementById('tts-play-btn').getAttribute('aria-label'), topLabel:document.getElementById('tts-top-btn').getAttribute('aria-label')})")
    check("T4 暂停朗读", not paused["hid"] and "is-paused" in paused["cls"] and paused["status"].startswith("已暂停 1 / ") and paused["label"]=="继续朗读" and paused["topLabel"]=="继续朗读", paused)
    page.locator("#tts-play-btn").click(); page.wait_for_timeout(200)
    check("T5 继续朗读", page.locator("#tts-status").text_content().startswith("朗读 1 / ") and "is-playing" in page.locator("#tts-bar").get_attribute("class") and page.evaluate("() => !!window.__fakeUtter"))
    # next paragraph
    page.locator('[data-action="tts-next"]').click(); page.wait_for_timeout(250)
    st = page.evaluate("() => ({status:document.getElementById('tts-status').textContent, reading:[...document.querySelectorAll('.chapter-body .is-reading')].map(e=>e.dataset.p)})")
    check("T6 下一段", st["status"].startswith("朗读 2 / ") and st["reading"]==["1"], st)
    page.locator('[data-action="tts-prev"]').click(); page.wait_for_timeout(250)
    st = page.evaluate("() => ({status:document.getElementById('tts-status').textContent, reading:[...document.querySelectorAll('.chapter-body .is-reading')].map(e=>e.dataset.p)})")
    check("T7 上一段", st["status"].startswith("朗读 1 / ") and st["reading"]==["0"], st)
    # stop
    page.locator('[data-action="tts-stop"]').click(); page.wait_for_timeout(250)
    stopped = page.evaluate("() => ({hid:document.getElementById('tts-bar').hidden, hasTts:document.body.classList.contains('has-tts'), topAria:document.getElementById('tts-top-btn').getAttribute('aria-pressed'), reading:document.querySelectorAll('.chapter-body .is-reading').length})")
    check("T8 停止朗读", stopped["hid"] and not stopped["hasTts"] and stopped["topAria"]=="false" and stopped["reading"]==0, stopped)
    # finish chapter auto next
    page.locator("#tts-top-btn").click(); page.wait_for_timeout(300)
    loops = page.evaluate("""() => { let i=0; while (window.__fakeUtter && i < 3000) { window.__fakeEnd(); i++; } return i; }""")
    page.wait_for_timeout(1500)
    after = page.evaluate("""() => ({hash:location.hash, toast:document.getElementById('toast').textContent, barHidden:document.getElementById('tts-bar').hidden, status:document.getElementById('tts-status').textContent, hasTts:document.body.classList.contains('has-tts'), focus: !!window.__fakeUtter, read: (JSON.parse(localStorage.getItem('books-zh:reader:v1')||'{}').progress||{})['bianxingji:main']})""")
    check("T9 读完本章自动连播下一章并续播", loops > 0 and after["hash"]=="#/read/bianxingji/main/2" and not after["barHidden"] and after["hasTts"] and after["focus"] and after["status"].startswith("朗读 1 / ") and after["read"] and after["read"]["read"]==[1], (loops, after))
    page.screenshot(path="/tmp/tts-autonext.png")
    # stop final
    page.locator('[data-action="tts-stop"]').click(); page.wait_for_timeout(200)
    check("Z 无页面错误", len(errs)==0, errs[:4])
    b.close()
failed=[r for r in results if not r[1]]
print("\nTOTAL", len(results), "FAILED", len(failed))
sys.exit(1 if failed else 0)
