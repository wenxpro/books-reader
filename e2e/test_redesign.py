import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html") + "#/read/hongloumeng/huijiao/1"
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(extra)) if extra else ""))

CLIP = """
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }
});
"""

NATIVE_STUB = """
window.__menuStatusCalls = 0;
window.__actionsEnabledCalls = [];
let __realCap = null;
Object.defineProperty(window, 'Capacitor', {
  configurable: true,
  get: () => __realCap,
  set: (v) => {
    __realCap = v;
    if (!v) return;
    v.isNativePlatform = () => true;
    const orig = typeof v.isPluginAvailable === 'function' ? v.isPluginAvailable.bind(v) : () => false;
    v.isPluginAvailable = (name) => name === 'SelectionMenu' || orig(name);
    v.Plugins = v.Plugins || {};
    v.Plugins.SelectionMenu = {
      getStatus: () => { window.__menuStatusCalls += 1; return Promise.resolve({ installed: true, actionsEnabled: true }); },
      setActionsEnabled: (opts) => { window.__actionsEnabledCalls.push(!!opts.enabled); return Promise.resolve(); }
    };
  }
});
"""

NATIVE_FAIL_STUB = """
window.__menuStatusCalls = 0;
window.__actionsEnabledCalls = [];
let __realCap = null;
Object.defineProperty(window, 'Capacitor', {
  configurable: true,
  get: () => __realCap,
  set: (v) => {
    __realCap = v;
    if (!v) return;
    v.isNativePlatform = () => true;
    const orig = typeof v.isPluginAvailable === 'function' ? v.isPluginAvailable.bind(v) : () => false;
    v.isPluginAvailable = (name) => name === 'SelectionMenu' || orig(name);
    v.Plugins = v.Plugins || {};
    v.Plugins.SelectionMenu = {
      getStatus: () => { window.__menuStatusCalls += 1; return Promise.resolve({ installed: false, error: '系统选区菜单方法未找到' }); },
      setActionsEnabled: (opts) => { window.__actionsEnabledCalls.push(!!opts.enabled); return Promise.resolve(); }
    };
  }
});
"""

FIND = """(pNum, needle) => {
  const p = document.querySelector('.chapter-body [data-p="' + pNum + '"]');
  if (!p) return null;
  const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const entries = [];
  let full = '';
  let n;
  while ((n = w.nextNode())) {
    entries.push({ node: n, start: full.length, end: full.length + n.data.length });
    full += n.data;
  }
  const i = full.indexOf(needle);
  if (i < 0) return null;
  function pointAt(idx) {
    for (const e of entries) {
      if (idx >= e.start && idx <= e.end) return { node: e.node, offset: idx - e.start };
    }
    const last = entries[entries.length - 1];
    return { node: last.node, offset: last.node.data.length };
  }
  return { a: pointAt(i), b: pointAt(i + needle.length), full: full.slice(i, i + needle.length) };
}"""

def select_range(page, p1, n1, p2, n2):
    return page.evaluate("""([p1, n1, p2, n2]) => {
      const locate = %s;
      const x = locate(p1, n1);
      const y = locate(p2, n2);
      if (!x || !y) return { ok: false, x, y };
      const r = document.createRange();
      r.setStart(x.a.node, x.a.offset); r.setEnd(y.b.node, y.b.offset);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return { ok: true, text: s.toString() };
    }""" % FIND, [p1, n1, p2, n2])

def annotations(page):
    return page.evaluate("() => (JSON.parse(localStorage.getItem('books-zh:reader:v1') || '{}').annotations || [])")

def clear_data(page):
    page.evaluate("() => { localStorage.removeItem('books-zh:reader:v1'); localStorage.removeItem('books-zh:selection-menu'); localStorage.removeItem('books-zh:highlight-color'); }")
    page.reload()
    page.wait_for_selector(".chapter-body p[data-p]")
    page.wait_for_timeout(350)

def toast_text(page):
    return page.evaluate("() => document.getElementById('toast').textContent")

def toast_action(page):
    return page.evaluate("() => document.getElementById('toast').classList.contains('is-action')")

def sheet_hidden(page):
    try:
        page.wait_for_function("() => { const m = document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }", timeout=1600)
    except Exception:
        pass
    return page.evaluate("() => { const m = document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }")

def note_value(page):
    return page.evaluate("() => { const t = document.querySelector('#note-text textarea'); return t ? t.value : ''; }")

def bar_visible(page):
    return page.evaluate("() => { const b = document.getElementById('selection-bar'); return !!b && !b.hidden; }")

def bar_text(page):
    return page.evaluate("() => { const el = document.getElementById('selection-bar-status'); return el ? el.textContent : ''; }")

def click_toast(page):
    page.locator("#toast").click()
    page.wait_for_timeout(350)

def click_swatch(page, color="amber"):
    page.locator('.selection-swatch[data-color="' + color + '"]').click()

def run_web(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLIP)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" and "interactive-widget" not in m.text else None)
    page.goto(BASE)
    page.wait_for_selector(".chapter-body p[data-p]")
    clear_data(page)

    # ---------- 入口移除 / 无模式 ----------
    check("W1 顶栏已无划线模式按钮和旧笔记入口",
          page.locator("#mark-top-btn").count() == 0 and page.locator(".mark-top-btn").count() == 0
          and page.locator(".note-top-btn").count() == 0 and page.locator('[data-action="annotations"]').count() == 0)
    check("W2 无底部模式条（选区前）", page.locator("#mark-bar").count() == 0 and not bar_visible(page))
    page.locator(".text-btn[data-action='settings']").first.click()
    page.wait_for_timeout(250)
    check("W3 设置页已无旧「划线系统菜单」开关", page.locator('[data-action="set-selection-menu"]').count() == 0 and page.locator("#selection-menu-status").count() == 0)
    page.locator('.sheet-head [data-action="close-sheet"]').click()
    page.wait_for_timeout(200)

    # ---------- 普通阅读选区 → 底部工具条 ----------
    sel = select_range(page, 0, "你道此书", 0, "你道此书")
    page.wait_for_timeout(350)
    check("W4 选中文字出现底部工具条", sel["ok"] and bar_visible(page) and bar_text(page) == "已选：“你道此书”", (sel, bar_text(page)))
    check("W5 工具条 5 个色点 + 复制/写笔记可用",
          page.locator(".selection-swatches .selection-swatch").count() == 5
          and page.locator(".selection-swatches .selection-swatch").evaluate_all("els => els.map(e => e.getAttribute('aria-label'))") == ["琥珀黄划线", "珊瑚粉划线", "鼠尾草绿划线", "雾蓝划线", "藕紫划线"]
          and page.locator(".selection-bar-actions .selection-btn").all_text_contents() == ["复制", "写笔记"]
          and page.locator('[data-action="selection-hl"]:not([disabled])').count() == 5
          and not page.locator('[data-action="selection-copy"]').is_disabled()
          and not page.locator('[data-action="selection-note"]').is_disabled())
    page.locator('[data-action="selection-copy"]').click()
    page.wait_for_timeout(250)
    check("W6 复制写入剪贴板且保留选区和工具条", page.evaluate("() => window.__copied") == "你道此书" and bar_visible(page) and page.evaluate("() => !getSelection().isCollapsed"), page.evaluate("() => window.__copied"))
    check("W7 复制 toast 不遮挡工具条", toast_text(page) == "已复制所选文字" and not toast_action(page) and page.evaluate("""() => { const t = document.getElementById('toast').getBoundingClientRect(); const b = document.getElementById('selection-bar').getBoundingClientRect(); return t.bottom <= b.top + 1; }"""))
    check("W8 工具条打开时正文底部留白", page.evaluate("() => document.body.classList.contains('selection-bar-open')"))

    # 写笔记（新建）保存可撤销
    page.locator('[data-action="selection-note"]').click()
    page.wait_for_timeout(300)
    check("W9 选区写笔记打开面板并隐藏工具条", page.locator("#sheet-title").text_content() == "写笔记" and page.locator(".note-quote").text_content() == "你道此书" and not bar_visible(page))
    check("W9b 写笔记面板也有 5 色点（默认琥珀黄）",
          page.locator('[data-action="note-color"]').count() == 5
          and page.locator(".note-quote").get_attribute("data-color") == "amber"
          and page.locator('[data-action="note-color"][data-color="amber"]').get_attribute("aria-pressed") == "true")
    page.locator('[data-action="note-color"][data-color="rose"]').click(); page.wait_for_timeout(150)
    check("W9c 写笔记面板内选珊瑚粉预览", page.locator(".note-quote").get_attribute("data-color") == "rose" and page.locator('[data-action="note-color"][data-color="rose"]').get_attribute("aria-pressed") == "true" and annotations(page) == [])
    page.locator("#note-text textarea").fill("单段笔记")
    page.locator('[data-action="save-note"]').click()
    page.wait_for_timeout(350)
    a = annotations(page)
    check("W10 写笔记保存为单条划线（面板所选珊瑚粉）", len(a) == 1 and a[0]["note"] == "单段笔记" and a[0]["exact"] == "你道此书" and a[0]["color"] == "rose" and "groupId" not in a[0] and page.locator("mark.user-hl.has-note").count() == 1 and page.locator("mark.user-hl").get_attribute("data-color") == "rose", a)
    check("W11 写笔记保存 toast 可撤销", toast_text(page) == "笔记已保存 · 点此撤销" and toast_action(page), toast_text(page))
    click_toast(page)
    check("W12 撤销清除划线", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 划线（新建）保存可撤销
    select_range(page, 0, "你道此书", 0, "你道此书")
    page.wait_for_timeout(300)
    click_swatch(page, "amber")
    page.wait_for_timeout(350)
    a = annotations(page)
    check("W13 划线保存成功并隐藏工具条（默认琥珀黄）", len(a) == 1 and a[0]["exact"] == "你道此书" and a[0]["color"] == "amber" and "groupId" not in a[0] and not bar_visible(page) and page.locator("mark.user-hl").count() == 1 and page.locator("mark.user-hl").get_attribute("data-color") == "amber", a)
    check("W14 划线 toast 可撤销", toast_text(page) == "已划线 · 点此撤销" and toast_action(page), toast_text(page))
    click_toast(page)
    check("W15 撤销后清除", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 工具条点色点直接用该颜色划线（玫瑰粉）
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(300)
    click_swatch(page, "rose"); page.wait_for_timeout(350)
    a = annotations(page)
    check("W15b 点色点直接用珊瑚粉划线并记住颜色",
          len(a) == 1 and a[0]["color"] == "rose" and not bar_visible(page)
          and page.locator("mark.user-hl").get_attribute("data-color") == "rose"
          and page.evaluate("() => localStorage.getItem('books-zh:highlight-color')") == "rose", a)
    click_toast(page)
    check("W15c 撤销清除色点划线", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 重复区间：toast 可打开操作面板
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(300)
    click_swatch(page, "amber"); page.wait_for_timeout(350)
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(300)
    click_swatch(page, "amber"); page.wait_for_timeout(350)
    check("W16 重复区间提示点此查看", toast_text(page) == "这段文字已经划线 · 点此查看" and toast_action(page) and len(annotations(page)) == 1, toast_text(page))
    click_toast(page)
    check("W17 点开已有划线操作面板", page.locator("#sheet-title").text_content() == "划线"
          and page.locator(".note-quote").text_content() == "你道此书"
          and page.locator(".note-quote").get_attribute("data-color") == "amber"
          and page.locator(".hl-action-list button").all_text_contents() == ["写笔记", "复制", "删除划线"],
          page.locator("#sheet-title").text_content() if not sheet_hidden(page) else "closed")
    check("W17b 操作面板有 5 个色点且当前琥珀黄选中",
          page.locator(".hl-color-dot").count() == 5
          and page.locator(".hl-color-dot").evaluate_all("els => els.map(e => e.getAttribute('aria-label'))") == ["琥珀黄", "珊瑚粉", "鼠尾草绿", "雾蓝", "藕紫"]
          and page.locator('[data-action="hl-color"][data-color="amber"]').get_attribute("aria-pressed") == "true"
          and page.locator('[data-action="hl-color"][aria-pressed="true"]').count() == 1)
    page.locator('[data-action="hl-color"][data-color="sky"]').click(); page.wait_for_timeout(300)
    a = annotations(page)
    check("W17c 点高亮换色为雾蓝（整组 / 正文 / 引用 / 记住颜色都更新）",
          len(a) == 1 and a[0]["color"] == "sky"
          and page.locator("mark.user-hl").get_attribute("data-color") == "sky"
          and page.locator(".note-quote").get_attribute("data-color") == "sky"
          and page.locator('[data-action="hl-color"][data-color="sky"]').get_attribute("aria-pressed") == "true"
          and page.locator('[data-action="hl-color"][aria-pressed="true"]').count() == 1
          and page.evaluate("() => localStorage.getItem('books-zh:highlight-color')") == "sky"
          and page.locator("#sheet-title").text_content() == "划线", a)
    page.locator('.sheet-head [data-action="close-sheet"]').click(); page.wait_for_timeout(200)

    # ---------- 点已有高亮 → 操作面板（写笔记 / 复制 / 删除） ----------
    page.locator("mark.user-hl").click(); page.wait_for_timeout(300)
    check("W18 普通阅读点高亮打开操作面板", page.locator("#sheet-title").text_content() == "划线")
    page.locator('[data-action="hl-edit-note"]').click(); page.wait_for_timeout(300)
    check("W19 操作面板进入编辑笔记（带颜色点且雾蓝选中）",
          page.locator("#sheet-title").text_content() == "编辑笔记" and note_value(page) == ""
          and page.locator('[data-action="note-color"]').count() == 5
          and page.locator(".note-quote").get_attribute("data-color") == "sky"
          and page.locator('[data-action="note-color"][data-color="sky"]').get_attribute("aria-pressed") == "true")
    page.locator('[data-action="note-color"][data-color="sage"]').click(); page.wait_for_timeout(300)
    a = annotations(page)
    check("W19b 编辑笔记时换色立即生效并整组同步", len(a) == 1 and a[0]["color"] == "sage" and page.locator("mark.user-hl").get_attribute("data-color") == "sage" and page.locator(".note-quote").get_attribute("data-color") == "sage" and page.locator('[data-action="note-color"][data-color="sage"]').get_attribute("aria-pressed") == "true" and page.evaluate("() => localStorage.getItem('books-zh:highlight-color')") == "sage", a)
    page.locator("#note-text textarea").fill("修改笔记")
    page.locator('[data-action="save-note"]').click(); page.wait_for_timeout(350)
    a = annotations(page)
    check("W20 已有划线保存笔记且颜色保持鼠尾草绿", len(a) == 1 and a[0]["note"] == "修改笔记" and a[0]["color"] == "sage" and page.locator("mark.user-hl.has-note").count() == 1 and page.locator("mark.user-hl").get_attribute("data-color") == "sage" and toast_text(page) == "笔记已保存" and not toast_action(page), a)
    page.locator("mark.user-hl").click(); page.wait_for_timeout(300)
    check("W21 操作面板显示已有笔记与编辑按钮", page.locator(".hl-note-preview").text_content() == "修改笔记" and page.locator('[data-action="hl-edit-note"]').text_content() == "编辑笔记")
    page.locator('[data-action="hl-copy"]').click(); page.wait_for_timeout(300)
    check("W22 操作面板复制划线文字", page.evaluate("() => window.__copied") == "你道此书" and sheet_hidden(page) and toast_text(page) == "已复制划线文字", toast_text(page))
    before_del = annotations(page)
    page.locator("mark.user-hl").click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(350)
    check("W23 操作面板删除划线并可撤销", annotations(page) == [] and page.locator("mark.user-hl").count() == 0 and sheet_hidden(page) and toast_text(page) == "已删除划线 · 点此撤销" and toast_action(page), toast_text(page))
    click_toast(page)
    restored = annotations(page)
    core = lambda xs: [{k: x.get(k) for k in ("id", "exact", "note", "color")} for x in xs]
    check("W23a 撤销删除恢复原记录（id / 笔记 / 颜色）", core(restored) == core(before_del) and page.locator("mark.user-hl").count() == 1 and toast_text(page) == "已恢复划线", restored)
    # 再次删除用于后续流程
    page.locator("mark.user-hl").click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(300)

    # 再验证一次工具条色点（藕紫）+ 删除
    select_range(page, 0, "说起根由", 0, "说起根由"); page.wait_for_timeout(300)
    click_swatch(page, "lilac"); page.wait_for_timeout(350)
    a = annotations(page)
    check("W23b 藕紫划线写入 color 并渲染", len(a) == 1 and a[0]["color"] == "lilac" and page.locator("mark.user-hl").get_attribute("data-color") == "lilac", a)
    page.locator("mark.user-hl").click(); page.wait_for_timeout(300)
    check("W23c 操作面板引用显示藕紫", page.locator(".note-quote").get_attribute("data-color") == "lilac" and page.locator('[data-action="hl-color"][data-color="lilac"]').get_attribute("aria-pressed") == "true")
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(300)

    # ---------- 跨段选区（Web 工具条） ----------
    sel = select_range(page, 0, "你道此书", 2, "远远而来")
    page.wait_for_timeout(350)
    check("W24 跨段选区合法", sel["ok"] and bar_visible(page) and bar_text(page).startswith("已选：“"), bar_text(page))
    page.locator('[data-action="selection-copy"]').click(); page.wait_for_timeout(250)
    copied = page.evaluate("() => window.__copied")
    check("W25 跨段复制按段落换行", isinstance(copied, str) and "\n" in copied and "\n\n" not in copied and "道此书" in copied and "远远而来" in copied, copied[:60] if copied else copied)
    click_swatch(page, "sage"); page.wait_for_timeout(400)
    a = annotations(page)
    gids = set(x.get("groupId") for x in a)
    check("W26 跨段划线拆成 3 条共享 groupId 与鼠尾草绿色", len(a) == 3 and [x["paragraph"] for x in a] == [0, 1, 2] and len(gids) == 1 and next(iter(gids)) and all(x["color"] == "sage" for x in a), (len(a), gids, [x.get("color") for x in a]))
    check("W27 跨段划线高亮 3 段且工具条隐藏", page.locator("mark.user-hl").count() == 3 and page.locator("mark.user-hl[data-color=\"sage\"]").count() == 3 and not bar_visible(page))
    click_toast(page)
    check("W28 跨段撤销整组清除", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 跨段写笔记新建 + 撤销
    select_range(page, 0, "你道此书", 2, "远远而来"); page.wait_for_timeout(300)
    page.locator('[data-action="selection-note"]').click(); page.wait_for_timeout(300)
    check("W29 跨段写笔记引用含换行", page.locator("#sheet-title").text_content() == "写笔记" and "\n" in page.locator(".note-quote").text_content())
    page.locator("#note-text textarea").fill("跨段笔记")
    page.locator('[data-action="save-note"]').click(); page.wait_for_timeout(400)
    a = annotations(page)
    check("W30 跨段笔记同步整组（沿用上次鼠尾草绿）", len(a) == 3 and len(set(x.get("groupId") for x in a)) == 1 and all(x["note"] == "跨段笔记" for x in a) and all(x["color"] == "sage" for x in a), [(x.get("color"), x.get("note")) for x in a])
    click_toast(page)
    check("W31 跨段笔记撤销整组", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 跨段已有高亮：操作面板 + 删除整组
    select_range(page, 0, "你道此书", 2, "远远而来"); page.wait_for_timeout(300)
    click_swatch(page, "sky"); page.wait_for_timeout(400)
    a = annotations(page); joined = "\n".join(x["exact"] for x in a)
    check("W31b 跨段组颜色为雾蓝", len(a) == 3 and all(x["color"] == "sky" for x in a))
    page.locator("mark.user-hl").nth(1).click(); page.wait_for_timeout(300)
    check("W32 点跨段任意一段打开整组操作面板", page.locator("#sheet-title").text_content() == "划线" and page.locator(".note-quote").text_content() == joined and page.locator(".note-quote").get_attribute("data-color") == "sky")
    page.locator('[data-action="hl-edit-note"]').click(); page.wait_for_timeout(300)
    page.locator("#note-text textarea").fill("整组笔记")
    page.locator('[data-action="save-note"]').click(); page.wait_for_timeout(400)
    a = annotations(page)
    check("W33 跨段整组笔记保存", len(a) == 3 and all(x["note"] == "整组笔记" for x in a) and page.locator("mark.user-hl.has-note").count() == 3)
    before_group = annotations(page)
    page.locator("mark.user-hl").first.click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(350)
    check("W34 删除跨段整组并提示可撤销", annotations(page) == [] and page.locator("mark.user-hl").count() == 0 and toast_text(page) == "已删除整组划线 · 点此撤销" and toast_action(page), toast_text(page))
    click_toast(page)
    a = annotations(page)
    coreg = lambda xs: [{k: x.get(k) for k in ("id", "paragraph", "start", "end", "exact", "note", "color", "groupId")} for x in xs]
    check("W34a 撤销恢复整组（3 条同 groupId / 同色 / 同笔记）", len(a) == 3 and coreg(a) == coreg(before_group) and page.locator("mark.user-hl").count() == 3 and toast_text(page) == "已恢复整组划线", [(x.get("paragraph"), x.get("color"), x.get("note"), x.get("groupId")) for x in a])
    page.locator("mark.user-hl").first.click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(300)

    # ---------- 白话 / 非正文选区不弹工具条 ----------
    if page.locator('.text-mode-btn[data-value="plain"]').count():
        page.locator('.text-mode-btn[data-value="plain"]').click(); page.wait_for_timeout(300)
        page.evaluate("""() => {
          const p = document.querySelector('.chapter-body p[data-p]');
          const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          let n = w.nextNode();
          const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 4);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        }""")
        page.wait_for_timeout(350)
        check("W35 白话模式选中不显示划线工具条", not bar_visible(page))
        page.locator('.text-mode-btn[data-value="original"]').click(); page.wait_for_timeout(300)
    else:
        check("W35 白话模式选中不显示划线工具条（无白话数据，跳过）", True)
    page.evaluate("""() => {
      const p = document.querySelector('.chapter-title') || document.querySelector('.chapter-meta');
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, Math.min(2, n.data.length));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }""")
    page.wait_for_timeout(350)
    check("W36 正文外选中不显示工具条", not bar_visible(page))
    page.evaluate("() => getSelection().removeAllRanges()")
    page.wait_for_timeout(200)

    # ---------- 窄屏布局 ----------
    page.set_viewport_size({"width": 320, "height": 568}); page.wait_for_timeout(200)
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(300)
    lay = page.evaluate("""() => {
      const bar = document.getElementById('selection-bar');
      const status = document.getElementById('selection-bar-status');
      const actions = bar.querySelector('.selection-bar-actions');
      const br = bar.getBoundingClientRect();
      const btns = Array.from(actions.querySelectorAll('button')).map((b) => { const r = b.getBoundingClientRect(); return { t: b.textContent, l: r.left, r: r.right, sw: b.scrollWidth, cw: b.clientWidth, h: r.height }; });
      return { barL: br.left, barR: br.right, actionsOverflow: actions.scrollWidth - actions.clientWidth, statusOverflow: status.scrollWidth - status.clientWidth, btns, swatches: actions.querySelectorAll('.selection-swatch').length };
    }""")
    check("W37 320 宽工具条 5 色点 + 复制/写笔记不溢出", lay["actionsOverflow"] <= 0 and lay["swatches"] == 5 and len(lay["btns"]) == 7 and all(b["sw"] <= b["cw"] + 1 and b["l"] >= lay["barL"] and b["r"] <= lay["barR"] and b["h"] >= 36 for b in lay["btns"]), lay)
    check("W38 320 宽状态文本不溢出", lay["statusOverflow"] <= 0, lay)
    page.evaluate("() => getSelection().removeAllRanges()"); page.wait_for_timeout(250)
    check("W39 清除选区后工具条隐藏", not bar_visible(page) and not page.evaluate("() => document.body.classList.contains('selection-bar-open')"))

    check("WZ 无页面错误", len(errors) == 0, errors[:4])
    ctx.close()

def run_native(browser):
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLIP + NATIVE_STUB)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" and "interactive-widget" not in m.text else None)
    page.goto(BASE)
    page.wait_for_selector(".chapter-body p[data-p]")
    clear_data(page)
    page.wait_for_timeout(250)

    check("N1 启动时查询原生菜单状态并开启动作", page.evaluate("() => window.__menuStatusCalls") >= 1 and page.evaluate("() => window.__actionsEnabledCalls[window.__actionsEnabledCalls.length - 1]") is True and page.evaluate("() => window.__actionsEnabledCalls").count(True) >= 1, page.evaluate("() => ({s: window.__menuStatusCalls, a: window.__actionsEnabledCalls})"))
    check("N2 原生 App 无顶栏划线模式按钮", page.locator("#mark-top-btn").count() == 0)

    # 原生可用：选中不显示底部工具条
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(400)
    check("N3 原生菜单可用时选中不显示底部工具条", not bar_visible(page))
    page.evaluate("() => window.__selectionMenuAction('highlight')")
    page.wait_for_timeout(350)
    a = annotations(page)
    check("N4 原生菜单「划线」回调保存并清除选区（默认琥珀黄）", len(a) == 1 and a[0]["exact"] == "你道此书" and a[0]["color"] == "amber" and page.locator("mark.user-hl").count() == 1 and page.evaluate("() => getSelection().isCollapsed"), a)
    check("N5 原生划线 toast 可撤销", toast_text(page) == "已划线 · 点此撤销" and toast_action(page), toast_text(page))
    click_toast(page)
    check("N6 撤销清除", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 原生菜单动作前系统先清掉选区（模拟 menu 关闭选区）：800ms 内仍可保存
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(350)
    page.evaluate("() => getSelection().removeAllRanges()")
    page.wait_for_timeout(80)
    page.evaluate("() => window.__selectionMenuAction('highlight')")
    page.wait_for_timeout(350)
    check("N7 选区收起后原生菜单动作仍命中暂存选区", len(annotations(page)) == 1 and annotations(page)[0]["exact"] == "你道此书", annotations(page))
    page.evaluate("() => document.getElementById('toast').click()") if toast_action(page) else None
    page.wait_for_timeout(350)

    # 原生菜单「写笔记」
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(350)
    page.evaluate("() => window.__selectionMenuAction('note')")
    page.wait_for_timeout(300)
    check("N8 原生菜单「写笔记」打开面板", page.locator("#sheet-title").text_content() == "写笔记" and page.locator(".note-quote").text_content() == "你道此书")
    page.locator("#note-text textarea").fill("原生笔记")
    page.locator('[data-action="save-note"]').click(); page.wait_for_timeout(350)
    a = annotations(page)
    check("N9 原生写笔记保存并退出面板", len(a) == 1 and a[0]["note"] == "原生笔记" and sheet_hidden(page) and toast_text(page) == "笔记已保存 · 点此撤销", a)
    click_toast(page)
    check("N10 原生写笔记撤销", annotations(page) == [])

    # 原生重复区间 + 跨段
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(350)
    page.evaluate("() => window.__selectionMenuAction('highlight')"); page.wait_for_timeout(350)
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(350)
    page.evaluate("() => window.__selectionMenuAction('highlight')"); page.wait_for_timeout(350)
    check("N11 原生重复区间提示点此查看", toast_text(page) == "这段文字已经划线 · 点此查看" and toast_action(page) and len(annotations(page)) == 1)
    click_toast(page)
    check("N12 原生重复区间打开操作面板", page.locator("#sheet-title").text_content() == "划线" and page.locator(".hl-action-list button").all_text_contents() == ["写笔记", "复制", "删除划线"])
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(350)
    check("N13 原生操作面板删除划线", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    # 原生菜单默认色 = 上次用过的颜色：先划琥珀黄 → 点高亮换珊瑚粉 → 下一次原生「划线」自动用珊瑚粉
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(350)
    page.evaluate("() => window.__selectionMenuAction('highlight')"); page.wait_for_timeout(350)
    check("N13b 原生划线默认琥珀黄", len(annotations(page)) == 1 and annotations(page)[0]["color"] == "amber")
    page.locator("mark.user-hl").click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-color"][data-color="rose"]').click(); page.wait_for_timeout(300)
    check("N13c 原生操作面板换色为珊瑚粉并记住",
          annotations(page)[0]["color"] == "rose" and page.locator("mark.user-hl").get_attribute("data-color") == "rose"
          and page.evaluate("() => localStorage.getItem('books-zh:highlight-color')") == "rose")
    page.locator('.sheet-head [data-action="close-sheet"]').click(); page.wait_for_timeout(200)
    select_range(page, 0, "细按则深", 0, "细按则深"); page.wait_for_timeout(350)
    page.evaluate("() => window.__selectionMenuAction('highlight')"); page.wait_for_timeout(350)
    a = annotations(page)
    check("N13d 原生菜单下一次划线沿用上次珊瑚粉", len(a) == 2 and any(x["exact"] == "细按则深" and x["color"] == "rose" for x in a), [(x["exact"], x["color"]) for x in a])
    # 清理两条：依次点开操作面板删除（保留 last color = rose）
    for _ in range(2):
        page.locator("mark.user-hl").first.click(); page.wait_for_timeout(300)
        page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(300)
    check("N13e 清理测试划线", annotations(page) == [] and page.locator("mark.user-hl").count() == 0)

    select_range(page, 0, "你道此书", 2, "远远而来"); page.wait_for_timeout(400)
    page.evaluate("() => window.__selectionMenuAction('highlight')"); page.wait_for_timeout(400)
    a = annotations(page)
    check("N14 原生菜单跨段划线拆成 3 条（沿用珊瑚粉）", len(a) == 3 and [x["paragraph"] for x in a] == [0, 1, 2] and len(set(x.get("groupId") for x in a)) == 1 and all(x["color"] == "rose" for x in a), [(x["paragraph"], x["color"]) for x in a])
    page.evaluate("() => document.getElementById('toast').click()") if toast_action(page) else None
    page.wait_for_timeout(350)

    # 白话模式关闭原生动作
    if page.locator('.text-mode-btn[data-value="plain"]').count():
        page.locator('.text-mode-btn[data-value="plain"]').click(); page.wait_for_timeout(350)
        calls = page.evaluate("() => window.__actionsEnabledCalls")
        check("N15 切白话关闭原生菜单划线动作", calls[-1] is False, calls)
        page.evaluate("""() => {
          const p = document.querySelector('.chapter-body p[data-p]');
          const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
          const n = w.nextNode(); const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, 3);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        }""")
        page.wait_for_timeout(300)
        page.evaluate("() => window.__selectionMenuAction('highlight')"); page.wait_for_timeout(250)
        check("N16 白话模式即使触发也提示且不划线", "白话模式不支持划线" in toast_text(page) and annotations(page) == [], toast_text(page))
        page.locator('.text-mode-btn[data-value="original"]').click(); page.wait_for_timeout(350)
        calls = page.evaluate("() => window.__actionsEnabledCalls")
        check("N17 切回原文恢复原生菜单划线动作", calls[-1] is True, calls)
    else:
        check("N15 白话模式关闭原生动作（无白话数据，跳过）", True)
        check("N16 白话模式跳过", True)
        check("N17 白话模式跳过", True)

    # 再次确认原生可用时不显示工具条（即使有选区）
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(350)
    check("N18 原生菜单可用时始终不显示底部工具条", not bar_visible(page))

    check("NZ 无页面错误", len(errors) == 0, errors[:4])
    ctx.close()

def run_native_fallback(browser):
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLIP + NATIVE_FAIL_STUB)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" and "interactive-widget" not in m.text else None)
    page.goto(BASE)
    page.wait_for_selector(".chapter-body p[data-p]")
    clear_data(page)
    page.wait_for_timeout(350)
    check("F1 原生入口安装失败时查询状态", page.evaluate("() => window.__menuStatusCalls") >= 1 and page.evaluate("() => window.__actionsEnabledCalls[window.__actionsEnabledCalls.length - 1]") is True, page.evaluate("() => ({s: window.__menuStatusCalls, a: window.__actionsEnabledCalls})"))
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(400)
    check("F2 原生入口不可用时自动回退底部工具条", bar_visible(page) and bar_text(page) == "已选：“你道此书”" and page.locator('.selection-swatch[data-color="amber"]').is_enabled(), bar_text(page))
    click_swatch(page, "amber"); page.wait_for_timeout(350)
    check("F3 回退工具条划线正常", len(annotations(page)) == 1 and annotations(page)[0]["color"] == "amber" and page.locator("mark.user-hl").count() == 1 and not bar_visible(page))
    check("FZ 无页面错误", len(errors) == 0, errors[:4])
    ctx.close()

with sync_playwright() as p:
    browser = p.webkit.launch()
    run_web(browser)
    run_native(browser)
    run_native_fallback(browser)
    browser.close()

failed = [r for r in results if not r[1]]
print("\nTOTAL", len(results), "FAILED", len(failed))
sys.exit(1 if failed else 0)
