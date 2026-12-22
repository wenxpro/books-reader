import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html") + "#/read/hongloumeng/huijiao/1"
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(extra)) if extra else ""))

STUB = """
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } }
});
"""

FIND = """(pNum, needle) => {
  const p = document.querySelector('.chapter-body [data-p="' + pNum + '"]');
  if (!p) return null;
  const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
  const entries = []; let full = ''; let n;
  while ((n = w.nextNode())) { entries.push({ node: n, start: full.length, end: full.length + n.data.length }); full += n.data; }
  const i = full.indexOf(needle);
  if (i < 0) return null;
  function pointAt(idx) {
    for (const e of entries) if (idx >= e.start && idx <= e.end) return { node: e.node, offset: idx - e.start };
    const last = entries[entries.length - 1];
    return { node: last.node, offset: last.node.data.length };
  }
  return { a: pointAt(i), b: pointAt(i + needle.length) };
}"""

def select_range(page, p1, n1, p2, n2):
    return page.evaluate("""([p1, n1, p2, n2]) => {
      const locate = %s;
      const x = locate(p1, n1); const y = locate(p2, n2);
      if (!x || !y) return { ok: false, x, y };
      const r = document.createRange(); r.setStart(x.a.node, x.a.offset); r.setEnd(y.b.node, y.b.offset);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      return { ok: true, text: s.toString() };
    }""" % FIND, [p1, n1, p2, n2])

def annotations(page):
    return page.evaluate("() => (JSON.parse(localStorage.getItem('books-zh:reader:v1') || '{}').annotations || [])")

def open_settings(page):
    page.locator('.text-btn[data-action="settings"]').first.click()
    page.wait_for_timeout(250)

def close_sheet(page):
    if page.evaluate("() => !!document.querySelector('ion-modal.show-modal')"):
        page.locator('.sheet-head [data-action="close-sheet"]').click()
        page.wait_for_timeout(200)

def open_list_from_settings(page):
    open_settings(page)
    page.locator('[data-action="open-annotations"]').click()
    page.wait_for_timeout(300)

def filter_texts(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.ann-filter')).map(b => ({
      color: b.getAttribute('data-color'),
      label: b.querySelector('.ann-filter-label').textContent,
      count: b.querySelector('.ann-filter-count').textContent,
      pressed: b.getAttribute('aria-pressed'),
      active: b.classList.contains('is-active'),
      empty: b.classList.contains('is-empty'),
      dot: !!b.querySelector('.ann-filter-dot'),
    }))""")

def sheet_hidden(page):
    try:
        page.wait_for_function("() => { const m = document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }", timeout=1500)
    except Exception:
        pass
    return page.evaluate("() => { const m = document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }")

def cards_info(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.ann-card')).map(a => ({
      id: a.getAttribute('data-ann-id'),
      color: a.getAttribute('data-color'),
      href: a.getAttribute('href'),
      meta: a.querySelector('.ann-meta').textContent,
      quote: a.querySelector('.ann-quote').textContent,
      note: a.querySelector('.ann-note') ? a.querySelector('.ann-note').textContent : null,
      dotColor: a.querySelector('.ann-dot') ? a.querySelector('.ann-dot').getAttribute('data-color') : null,
      quoteColor: a.querySelector('.ann-quote') ? a.querySelector('.ann-quote').getAttribute('data-color') : null,
    }))""")

with sync_playwright() as p:
    browser = p.webkit.launch()
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, device_scale_factor=2, is_mobile=True, has_touch=True)
    ctx.add_init_script(STUB)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" and "interactive-widget" not in m.text else None)
    page.goto(BASE)
    page.wait_for_selector(".chapter-body p[data-p]")
    page.evaluate("() => { localStorage.removeItem('books-zh:reader:v1'); localStorage.removeItem('books-zh:highlight-color'); localStorage.removeItem('books-zh:selection-menu'); }")
    page.reload(); page.wait_for_selector(".chapter-body p[data-p]"); page.wait_for_timeout(350)

    # ---------- 空列表 & 设置入口 ----------
    check("A0 顶栏仍无旧笔记/划线入口", page.locator(".note-top-btn").count() == 0 and page.locator("#mark-top-btn").count() == 0)
    open_settings(page)
    row = page.locator('[data-action="open-annotations"]')
    check("A1 设置页有「笔记与划线」入口且空态显示暂无",
          row.count() == 1 and row.locator(".setting-label").text_content() == "笔记与划线" and row.locator(".setting-row-value").text_content() == "暂无")
    row.click(); page.wait_for_timeout(300)
    check("A2 空态列表面板", page.locator("#sheet-title").text_content() == "笔记与划线"
          and page.locator(".sheet-sub").text_content() == "红楼梦 · 共 0 条"
          and page.locator(".ann-filter").count() == 0 and page.locator(".ann-card").count() == 0
          and "还没有划线或笔记" in page.locator(".ann-empty").text_content(),
          (page.locator(".sheet-sub").text_content(), page.locator(".ann-empty").text_content()))
    close_sheet(page)

    # ---------- 创建 4 条记录（3 组）----------
    # 1) 琥珀黄单段无笔记
    select_range(page, 0, "你道此书", 0, "你道此书"); page.wait_for_timeout(300)
    page.locator('.selection-swatch[data-color="amber"]').click(); page.wait_for_timeout(350)
    # 2) 珊瑚粉单段 + 笔记（在写笔记面板里选色）
    select_range(page, 0, "说起根由", 0, "说起根由"); page.wait_for_timeout(300)
    page.locator('[data-action="selection-note"]').click(); page.wait_for_timeout(300)
    page.locator('[data-action="note-color"][data-color="rose"]').click(); page.wait_for_timeout(150)
    page.locator("#note-text textarea").fill("疑问待查")
    page.locator('[data-action="save-note"]').click(); page.wait_for_timeout(400)
    # 3) 雾蓝跨段 3 段 + 笔记（先划线再写笔记）
    select_range(page, 0, "待在下将", 2, "远远而来"); page.wait_for_timeout(300)
    page.locator('.selection-swatch[data-color="sky"]').click(); page.wait_for_timeout(400)
    page.locator('mark.user-hl[data-color="sky"]').first.click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-edit-note"]').click(); page.wait_for_timeout(300)
    page.locator("#note-text textarea").fill("跨段摘录")
    page.locator('[data-action="save-note"]').click(); page.wait_for_timeout(400)
    a = annotations(page)
    check("B1 准备数据：3 组 5 条记录", len(a) == 5 and sum(1 for x in a if x.get("groupId")) == 3, [(x.get("paragraph"), x.get("color"), x.get("note"), x.get("groupId")) for x in a])

    # ---------- 列表打开 / 分组 / 排序 ----------
    open_settings(page)
    row = page.locator('[data-action="open-annotations"]')
    check("B2 设置页入口显示共 3 条", row.locator(".setting-row-value").text_content() == "共 3 条", row.locator(".setting-row-value").text_content())
    row.click(); page.wait_for_timeout(350)
    check("B3 列表标题与总数", page.locator("#sheet-title").text_content() == "笔记与划线" and page.locator(".sheet-sub").text_content() == "红楼梦 · 共 3 条", page.locator(".sheet-sub").text_content())
    fl = filter_texts(page)
    check("B4 颜色筛选 chips 与计数", len(fl) == 6
          and [x["color"] for x in fl] == ["all", "amber", "rose", "sage", "sky", "lilac"]
          and [x["label"] for x in fl] == ["全部", "琥珀黄", "珊瑚粉", "鼠尾草绿", "雾蓝", "藕紫"]
          and [x["count"] for x in fl] == ["3", "1", "1", "0", "1", "0"]
          and fl[0]["active"] and fl[0]["pressed"] == "true"
          and fl[1]["dot"] and fl[2]["dot"] and fl[3]["dot"] and fl[4]["dot"] and fl[5]["dot"]
          and fl[3]["empty"] and fl[5]["empty"], fl)
    cards = cards_info(page)
    check("B5 列表 3 条：跨段合并为一条且按章/段/起点排序",
          len(cards) == 3
          and cards[0]["quote"] == "你道此书" and cards[0]["color"] == "amber"
          and cards[1]["quote"] == "说起根由" and cards[1]["color"] == "rose" and cards[1]["note"] == "疑问待查"
          and cards[2]["color"] == "sky" and cards[2]["note"] == "跨段摘录"
          and cards[2]["quote"].startswith("待在下将此来历注明") and "远远而来" in cards[2]["quote"] and "\n" in cards[2]["quote"],
          [(c["color"], c["quote"][:16], c["note"]) for c in cards])
    check("B6 卡片元信息含版本/回目/段落范围", "脂评汇本" in cards[0]["meta"] and "第 1 段" in cards[0]["meta"] and "第 1–3 段" in cards[2]["meta"], [c["meta"] for c in cards])
    check("B7 卡片颜色点与引用色一致", all(c["dotColor"] == c["color"] and c["quoteColor"] == c["color"] for c in cards))
    page.screenshot(path="/tmp/ann-list-ipad.png")

    # ---------- 按颜色筛选 ----------
    page.locator('.ann-filter[data-color="rose"]').click(); page.wait_for_timeout(300)
    fl = filter_texts(page)
    cards = cards_info(page)
    check("B8 筛选珊瑚粉：1 条且选中态", len(cards) == 1 and cards[0]["quote"] == "说起根由" and cards[0]["note"] == "疑问待查"
          and fl[2]["active"] and fl[2]["pressed"] == "true" and not fl[0]["active"], (cards, fl[2]))
    page.locator('.ann-filter[data-color="sky"]').click(); page.wait_for_timeout(300)
    cards = cards_info(page)
    check("B9 筛选雾蓝：跨段组合并一条", len(cards) == 1 and cards[0]["color"] == "sky" and cards[0]["note"] == "跨段摘录" and "第 1–3 段" in cards[0]["meta"], cards)
    page.locator('.ann-filter[data-color="sage"]').click(); page.wait_for_timeout(300)
    check("B10 筛选鼠尾草绿（0 条）：空提示", page.locator(".ann-card").count() == 0 and "这个颜色还没有划线" in page.locator(".ann-empty").text_content())
    page.locator('.ann-filter[data-color="all"]').click(); page.wait_for_timeout(300)
    check("B11 切回全部：3 条", len(cards_info(page)) == 3)

    # ---------- 点击卡片跳转正文并定位段落 ----------
    page.locator('.ann-filter[data-color="amber"]').click(); page.wait_for_timeout(300)
    card = cards_info(page)[0]
    page.locator(".ann-card").first.click()
    page.wait_for_timeout(700)
    check("C1 点击卡片关闭面板并跳到对应段落", sheet_hidden(page)
          and "p=0" in page.evaluate("() => location.hash") and len(cards_info(page)) == 0 or page.locator(".ann-card").count() == 0,
          page.evaluate("() => location.hash"))
    check("C2 跳转后段落有定位提示且高亮仍在",
          page.locator('.chapter-body [data-p="0"]').count() == 1 and page.locator('.chapter-body [data-p="0"]').evaluate("el => el.classList.contains('is-jump-target')")
          and page.locator("mark.user-hl").count() > 0, page.locator("mark.user-hl").count())
    check("C3 URL 带 p=0 且同章原位", "#/read/hongloumeng/huijiao/1?p=0" in page.evaluate("() => location.hash"))

    # ---------- 删除一条后计数同步 ----------
    page.locator("mark.user-hl").first.click(); page.wait_for_timeout(300)
    page.locator('[data-action="hl-delete"]').click(); page.wait_for_timeout(350)
    # 不点撤销：删除刚划的琥珀黄
    check("C4 删除琥珀黄后剩 2 组", len(annotations(page)) == 4, len(annotations(page)))
    open_settings(page)
    row = page.locator('[data-action="open-annotations"]')
    check("C5 设置页计数随删除更新为共 2 条", row.locator(".setting-row-value").text_content() == "共 2 条", row.locator(".setting-row-value").text_content())
    row.click(); page.wait_for_timeout(300)
    check("C6 列表剩 2 条且琥珀黄 0", len(cards_info(page)) == 2 and filter_texts(page)[1]["count"] == "0")
    page.screenshot(path="/tmp/ann-list-ipad-2.png")

    # ---------- 窄屏（390）布局不溢出 ----------
    page.set_viewport_size({"width": 390, "height": 844}); page.wait_for_timeout(300)
    lay = page.evaluate("""() => {
      const sheet = document.querySelector('.sheet--annotations').getBoundingClientRect();
      const cards = Array.from(document.querySelectorAll('.ann-card')).map(c => { const r = c.getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width }; });
      const filters = document.querySelector('.ann-filters');
      return { sheetL: sheet.left, sheetR: sheet.right, cards, docOverflow: document.documentElement.scrollWidth - innerWidth, filterScrollable: filters.scrollWidth >= filters.clientWidth };
    }""")
    check("C7 390 宽列表卡片不溢出", lay["docOverflow"] <= 0 and all(c["l"] >= lay["sheetL"] - 0.5 and c["r"] <= lay["sheetR"] + 0.5 for c in lay["cards"]), lay)
    page.screenshot(path="/tmp/ann-list-mobile.png")

    check("Z 无页面错误", len(errors) == 0, errors[:4])
    browser.close()

failed = [r for r in results if not r[1]]
print("\nTOTAL", len(results), "FAILED", len(failed))
sys.exit(1 if failed else 0)
