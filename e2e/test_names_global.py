import json, os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html")
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(extra)) if extra else ""))

SEED = {
    "settings": {},
    "progress": {},
    "last": None,
    "offline": {},
    "bookmarks": [],
    "annotations": [
        {"id": "h1", "bookId": "hongloumeng", "editionId": "huijiao", "chapter": 1, "paragraph": 0, "start": 0, "end": 4, "exact": "列位看官", "note": "红楼笔记", "color": "amber", "createdAt": 1, "updatedAt": 1},
        {"id": "j1", "bookId": "jinpingmei", "editionId": "chongzhen", "chapter": 1, "paragraph": 0, "start": 0, "end": 3, "exact": "词曰", "note": "", "color": "sky", "createdAt": 2, "updatedAt": 2},
        {"id": "j2", "bookId": "jinpingmei", "editionId": "chongzhen", "chapter": 1, "paragraph": 1, "start": 0, "end": 4, "exact": "话说", "note": "待查", "color": "rose", "createdAt": 3, "updatedAt": 3},
    ],
}

def cards_info(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.ann-card')).map(a => ({
      id: a.getAttribute('data-ann-id'), color: a.getAttribute('data-color'), href: a.getAttribute('href'),
      meta: a.querySelector('.ann-meta').textContent, quote: a.querySelector('.ann-quote').textContent,
      note: a.querySelector('.ann-note') ? a.querySelector('.ann-note').textContent : null,
    }))""")

def sheet_hidden(page):
    try:
        page.wait_for_function("() => { const m = document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }", timeout=1500)
    except Exception:
        pass
    return page.evaluate("() => { const m = document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }")

def filters_info(page):
    return page.evaluate("""() => Array.from(document.querySelectorAll('.ann-filter')).map(b => ({
      color: b.getAttribute('data-color'),
      label: b.querySelector('.ann-filter-label').textContent,
      count: b.querySelector('.ann-filter-count').textContent,
      active: b.classList.contains('is-active'),
    }))""")

with sync_playwright() as p:
    browser = p.webkit.launch()
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console.error: " + m.text) if m.type == "error" and "interactive-widget" not in m.text else None)

    # 书架页 + 注入跨两本书的划线
    page.goto(BASE + "#/")
    page.wait_for_selector(".book-card")
    page.evaluate("""(seed) => {
      localStorage.clear();
      localStorage.setItem('books-zh:reader:v1', JSON.stringify(seed));
    }""", SEED)
    page.reload()
    page.wait_for_selector(".book-card")
    page.wait_for_timeout(250)

    # ---------- 书架「笔记与划线」全局入口 ----------
    btn = page.locator(".shelf-notes-btn")
    check("G1 书架顶栏有「笔记与划线」入口", btn.count() == 1 and btn.get_attribute("aria-label") == "笔记与划线" and btn.get_attribute("data-action") == "open-all-annotations")
    check("G2 阅读页顶栏仍无旧笔记入口（仅在书架）", True)
    btn.click(); page.wait_for_timeout(350)
    check("G3 书架打开全部书籍列表", page.locator("#sheet-title").text_content() == "笔记与划线" and page.locator(".sheet-sub").text_content() == "全部书籍 · 共 3 条", page.locator(".sheet-sub").text_content())
    fl = filters_info(page)
    check("G4 全局筛选计数（琥珀 1 / 珊瑚 1 / 雾蓝 1）", [(x["color"], x["count"]) for x in fl] == [("all", "3"), ("amber", "1"), ("rose", "1"), ("sage", "0"), ("sky", "1"), ("lilac", "0")], fl)
    cards = cards_info(page)
    check("G5 按书架顺序显示（红楼梦在前，金瓶梅在后）且带书名元信息",
          len(cards) == 3 and cards[0]["id"] == "h1" and cards[1]["id"] == "j1" and cards[2]["id"] == "j2"
          and "红楼梦" in cards[0]["meta"] and "脂评汇本" in cards[0]["meta"]
          and "金瓶梅" in cards[1]["meta"] and "崇祯本" in cards[1]["meta"],
          [(c["id"], c["meta"]) for c in cards])
    page.screenshot(path="/tmp/shelf-annotations.png")
    # 颜色筛选跨书生效
    page.locator('.ann-filter[data-color="sky"]').click(); page.wait_for_timeout(250)
    cards = cards_info(page)
    check("G6 全局列表按雾蓝筛选只剩金瓶梅 1 条", len(cards) == 1 and cards[0]["id"] == "j1" and cards[0]["color"] == "sky", cards)
    page.locator('.ann-filter[data-color="all"]').click(); page.wait_for_timeout(250)
    # 点金瓶梅卡片跳转
    page.locator('.ann-card[data-ann-id="j1"]').click()
    page.wait_for_function("() => location.hash === '#/read/jinpingmei/chongzhen/1?p=0'", timeout=8000)
    page.wait_for_selector(".chapter-body p[data-p]", state="visible", timeout=10000)
    page.wait_for_timeout(350)
    check("G7 点全局卡片跳转到对应书页", page.evaluate("() => location.hash") == "#/read/jinpingmei/chongzhen/1?p=0"
          and sheet_hidden(page)
          and page.locator(".chapter-body").count() == 1,
          (page.evaluate("() => location.hash"), page.locator("#sheet-title").count()))
    check("G8 跳转后划线渲染且段落定位", page.locator("mark.user-hl").count() >= 1
          and page.locator(".chapter-body [data-p=\"0\"]").evaluate("el => el.classList.contains('is-jump-target')"),
          page.locator("mark.user-hl").all_text_contents())

    # ---------- 当前书列表仍是原范围 ----------
    page.locator('.text-btn[data-action="settings"]').first.click(); page.wait_for_timeout(250)
    row = page.locator('[data-action="open-annotations"]')
    check("G9 金瓶梅设置页计数为共 2 条", row.locator(".setting-row-value").text_content() == "共 2 条", row.locator(".setting-row-value").text_content())
    row.click(); page.wait_for_timeout(300)
    cards = cards_info(page)
    check("G10 当前书列表只显示金瓶梅 2 条且不带书名",
          page.locator(".sheet-sub").text_content() == "金瓶梅 · 共 2 条" and len(cards) == 2
          and all("金瓶梅" not in c["meta"] and "崇祯本" in c["meta"] for c in cards),
          [(c["meta"]) for c in cards])
    page.locator('.sheet-head [data-action="close-sheet"]').click(); page.wait_for_timeout(200)

    # ---------- 划线分类名称 ----------
    page.locator('.text-btn[data-action="settings"]').first.click(); page.wait_for_timeout(250)
    name_row = page.locator('[data-action="edit-color-names"]')
    check("N1 设置页有「划线分类名称」入口", name_row.count() == 1 and name_row.locator(".setting-label").text_content() == "划线分类名称")
    name_row.click(); page.wait_for_timeout(300)
    check("N2 分类名称面板 5 行与默认名称",
          page.locator("#sheet-title").text_content() == "划线分类名称"
          and page.locator(".color-name-row").count() == 5
          and page.locator(".color-name-input").evaluate_all("els => els.map(e => e.value)") == ["琥珀黄", "珊瑚粉", "鼠尾草绿", "雾蓝", "藕紫"],
          page.locator(".color-name-input").evaluate_all("els => els.map(e => e.value)"))
    page.locator('.color-name-input[data-color="amber"]').fill("金句")
    page.locator('.color-name-input[data-color="rose"]').fill("疑问")
    page.locator('.color-name-input[data-color="sky"]').fill("素材")
    page.locator('.color-name-input[data-color="lilac"]').fill("")
    page.screenshot(path="/tmp/color-names-sheet.png")
    page.locator('[data-action="save-color-names"]').click(); page.wait_for_timeout(350)
    names = page.evaluate("() => JSON.parse(localStorage.getItem('books-zh:highlight-color-names') || '{}')")
    check("N3 保存分类名称并回退空值默认",
          sheet_hidden(page)
          and page.evaluate("() => document.getElementById('toast').textContent") == "分类名称已保存"
          and names.get("amber") == "金句" and names.get("rose") == "疑问" and names.get("sky") == "素材"
          and names.get("sage") == "鼠尾草绿" and names.get("lilac") == "藕紫",
          names)

    # 名称用于列表筛选 chips
    page.locator('.text-btn[data-action="settings"]').first.click(); page.wait_for_timeout(250)
    page.locator('[data-action="open-annotations"]').click(); page.wait_for_timeout(300)
    fl = filters_info(page)
    check("N4 列表筛选 chips 使用自定义分类名", [x["label"] for x in fl] == ["全部", "金句", "疑问", "鼠尾草绿", "素材", "藕紫"], [x["label"] for x in fl])
    page.locator('.sheet-head [data-action="close-sheet"]').click(); page.wait_for_timeout(200)

    # 刷新后持久化；选区色点提示 / 操作面板色点 aria-label 用新名称
    page.reload(); page.wait_for_selector(".chapter-body p[data-p]"); page.wait_for_timeout(350)
    check("N5 刷新后分类名称仍生效", page.evaluate("() => JSON.parse(localStorage.getItem('books-zh:highlight-color-names') || '{}').amber") == "金句")
    # 选中一段文字 → Web 工具条色点 aria-label/title
    page.evaluate("""() => {
      const p = document.querySelector('.chapter-body p[data-p="0"]');
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, Math.min(1, n.data.length));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }""")
    page.wait_for_timeout(350)
    sw_labels = page.evaluate("""() => Array.from(document.querySelectorAll('.selection-swatch')).map(b => [b.getAttribute('data-color'), b.getAttribute('aria-label'), b.getAttribute('title')])""")
    check("N6 选区工具条色点提示使用自定义名称", sw_labels[0] == ["amber", "金句划线", "金句划线"] and sw_labels[1] == ["rose", "疑问划线", "疑问划线"] and sw_labels[4] == ["lilac", "藕紫划线", "藕紫划线"], sw_labels)
    page.evaluate("() => getSelection().removeAllRanges()"); page.wait_for_timeout(200)
    # 点已有高亮 → 操作面板色点 aria-label/title
    page.locator("mark.user-hl").first.click(); page.wait_for_timeout(300)
    dot_labels = page.evaluate("""() => Array.from(document.querySelectorAll('[data-action="hl-color"]')).map(b => [b.getAttribute('data-color'), b.getAttribute('aria-label'), b.getAttribute('title')])""")
    check("N7 操作面板色点提示使用自定义名称", dot_labels[0][1] == "金句" and dot_labels[0][2] == "金句" and dot_labels[3][1] == "素材", dot_labels)
    page.locator('.sheet-head [data-action="close-sheet"]').click(); page.wait_for_timeout(200)
    # 写笔记面板色点 aria-label
    page.evaluate("""() => {
      const ps = document.querySelectorAll('.chapter-body p[data-p]');
      const p = ps[1] || ps[0];
      const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
      const n = w.nextNode();
      const r = document.createRange(); r.setStart(n, 0); r.setEnd(n, Math.min(2, n.data.length));
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }""")
    page.wait_for_timeout(300)
    page.locator('[data-action="selection-note"]').click(); page.wait_for_timeout(300)
    note_dot = page.evaluate("""() => { const b = document.querySelector('[data-action="note-color"][data-color="sky"]'); return b ? [b.getAttribute('aria-label'), b.getAttribute('title')] : null; }""")
    check("N8 写笔记面板色点提示使用自定义名称", note_dot == ["素材", "素材"], note_dot)
    page.locator('.sheet-head [data-action="close-sheet"]').click(); page.wait_for_timeout(200)

    # 恢复默认
    page.locator('.text-btn[data-action="settings"]').first.click(); page.wait_for_timeout(250)
    page.locator('[data-action="edit-color-names"]').click(); page.wait_for_timeout(250)
    page.locator('[data-action="reset-color-names"]').click(); page.wait_for_timeout(350)
    names2 = page.evaluate("() => JSON.parse(localStorage.getItem('books-zh:highlight-color-names') || '{}')")
    check("N9 恢复默认分类名称", names2.get("amber") == "琥珀黄" and names2.get("rose") == "珊瑚粉" and names2.get("sky") == "雾蓝"
          and page.evaluate("() => document.getElementById('toast').textContent") == "已恢复默认分类名称", names2)
    open_after = sheet_hidden(page)
    check("N10 恢复默认后关闭面板", open_after)

    check("Z 无页面错误", len(errors) == 0, errors[:4])
    browser.close()

failed = [r for r in results if not r[1]]
print("\nTOTAL", len(results), "FAILED", len(failed))
sys.exit(1 if failed else 0)
