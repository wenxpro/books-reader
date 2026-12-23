import gzip, json, os, re, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html")
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(extra)) if extra else ""))

ALICE = {"id": "alice", "name": "Alice 示例"}
BOB = {"id": "bob", "name": "Bob 示例", "url": "https://example.com/bob"}

def ann(id_, p, start, end, exact, note, color, contributor, excerpt=None, spoiler=False):
    out = {
        "id": id_, "bookId": "hongloumeng", "editionId": "huijiao", "chapter": 1, "paragraph": p,
        "start": start, "end": end, "exact": exact, "note": note, "color": color,
        "spoiler": spoiler, "createdAt": "2026-12-23T00:00:00+09:00", "updatedAt": "2026-12-23T00:00:00+09:00",
        "contributor": contributor,
    }
    if excerpt:
        out["excerpt"] = excerpt
    return out

# 锚点与 books-zh 红楼梦·脂评汇本 第一回一致
PUB_A1 = ann("pub-a1", 24, 257, 261, "通灵宝玉", "甲戌侧批：通灵宝玉的来历。", "sky", ALICE,
             excerpt="上面字迹分明，镌着“通灵宝玉”四字")
PUB_A2 = ann("pub-a2", 24, 257, 261, "通灵宝玉", "（剧透）这块玉后文还会丢。", "rose", BOB,
             excerpt="上面字迹分明，镌着“通灵宝玉”四字", spoiler=True)
# 第 24 段内不在跨书关联锚点上的句子（关联 xref 优先于公共层，见 chapter-render 优先级）
PUB_B1 = ann("pub-b1", 24, 38, 43, "二仙师请了", "", "amber", BOB, excerpt="笑问道：“二仙师请了。”")
PUB_B2 = ann("pub-b2", 24, 38, 43, "二仙师请了", "（剧透）这句问话后文还有呼应。", "sage", ALICE,
             excerpt="笑问道：“二仙师请了。”", spoiler=True)
PUB_BM1 = {
    "id": "pub-bm1", "bookId": "hongloumeng", "editionId": "huijiao", "chapter": 1, "paragraph": 24,
    "text": "却说甄士隐俱听得明白，但不知所云“蠢物”系何东西。", "createdAt": "2026-12-23T00:00:00+09:00",
    "contributor": ALICE,
}
ALL_PACK = {"annotations": [PUB_A1, PUB_A2, PUB_B1, PUB_B2], "bookmarks": [PUB_BM1]}
CURATED_PACK = {"annotations": [PUB_A1], "bookmarks": []}
MANIFEST = {
    "schemaVersion": 1, "booksCommit": "test", "generatedAt": "2026-12-23T00:00:00Z",
    "books": {"hongloumeng": {
        "annotations": "test-public.json.gz", "annotationsCount": 4, "bookmarksCount": 1,
        "curatedAnnotations": "test-public.curated.json.gz", "curatedAnnotationsCount": 1, "curatedBookmarksCount": 0,
        "contributors": [{"id": "alice", "name": "Alice 示例", "annotations": 2, "bookmarks": 1},
                         {"id": "bob", "name": "Bob 示例", "annotations": 2, "bookmarks": 0}],
    }},
}

def handle_route(route):
    url = route.request.url
    if url.endswith("/data/public-notes/manifest.json"):
        route.fulfill(status=200, content_type="application/json", body=json.dumps(MANIFEST, ensure_ascii=False))
    elif url.endswith("/test-public.curated.json.gz"):
        route.fulfill(status=200, content_type="application/gzip", body=gzip.compress(json.dumps(CURATED_PACK, ensure_ascii=False).encode()))
    elif url.endswith("/test-public.json.gz"):
        route.fulfill(status=200, content_type="application/gzip", body=gzip.compress(json.dumps(ALL_PACK, ensure_ascii=False).encode()))
    else:
        route.fulfill(status=404, body="not found")

def annotations(page):
    return page.evaluate("() => (JSON.parse(localStorage.getItem('books-zh:reader:v1') || '{}').annotations || [])")

def settings(page):
    return page.evaluate("() => (JSON.parse(localStorage.getItem('books-zh:reader:v1') || '{}').settings || {})")

def open_settings(page):
    page.locator('.text-btn[data-action="settings"]').first.click()
    page.wait_for_selector(".sheet--settings", timeout=5000)
    page.wait_for_timeout(200)

def close_sheet(page):
    if page.evaluate("() => !!document.querySelector('ion-modal.show-modal')"):
        page.locator('.sheet-head [data-action="close-sheet"]').click()
        page.wait_for_timeout(250)

with sync_playwright() as p:
    browser = p.webkit.launch()
    # 屏蔽 Service Worker：本用例用页面路由拦截注入公共笔记包，SW 接管后 WebKit 下请求会绕过 page.route
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, service_workers="block")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: errors.append("console: " + m.text) if m.type == "error" else None)
    page.route(re.compile(r"/data/public-notes/"), handle_route)

    page.goto(BASE + "#/read/hongloumeng/huijiao/1")
    page.wait_for_selector(".chapter-body p[data-p]", timeout=15000)
    page.wait_for_timeout(500)

    # 1) 默认设置：公共笔记关闭，正文不叠加公共层
    check("N1 默认关闭：无公共划线标记", page.locator("mark.public-hl").count() == 0 and settings(page).get("publicNotes") == "off", settings(page).get("publicNotes"))

    # 2) 设置开启「精选」：正文出现公共虚线层与署名角标
    open_settings(page)
    row = page.locator('.sheet--settings [data-action="set-public-notes"]')
    check("N2 设置页出现公共笔记三档", row.count() == 3
          and page.locator('.sheet--settings [data-action="set-public-notes"][data-value="off"]').get_attribute("aria-pressed") == "true",
          row.count())
    page.locator('.sheet--settings [data-action="set-public-notes"][data-value="curated"]').click()
    page.wait_for_timeout(200)
    check("N3 选精选后设置持久化", settings(page).get("publicNotes") == "curated")
    close_sheet(page)
    page.wait_for_selector("mark.public-hl", timeout=10000)
    marks = page.evaluate("""() => Array.from(document.querySelectorAll('mark.public-hl')).map(m => ({
      text: m.textContent, by: m.getAttribute('data-by'), color: m.getAttribute('data-color'),
      pub: m.getAttribute('data-pub'), dashed: getComputedStyle(m).borderBottomStyle,
      bg: getComputedStyle(m).backgroundColor,
    }))""")
    check("N4 精选层只渲染通灵宝玉一条且标 Alice",
          len(marks) == 1 and marks[0]["text"] == "通灵宝玉" and marks[0]["by"] == "Alice 示例"
          and marks[0]["color"] == "sky" and marks[0]["dashed"] == "dashed" and marks[0]["bg"] == "rgba(0, 0, 0, 0)",
          marks)
    check("N5 本地无划线时不覆盖公共层", page.locator("mark.user-hl").count() == 0)

    # 3) 点公共划线打开面板；查看署名、摘录、笔记；抄入我的笔记
    page.locator("mark.public-hl").first.click()
    page.wait_for_selector(".sheet--public-note", timeout=5000)
    page.wait_for_timeout(250)
    card = page.evaluate("""() => {
      const s = document.querySelector('.sheet--public-note');
      const c = s.querySelector('.pub-note-card');
      return c ? {
        cards: s.querySelectorAll('.pub-note-card').length,
        name: c.querySelector('.pub-name').textContent,
        quote: c.querySelector('.pub-quote').textContent,
        note: c.querySelector('.pub-note').textContent,
        copyBtn: !!c.querySelector('[data-action="copy-public-annotation"]'),
        sub: s.querySelector('.sheet-sub').textContent,
      } : null;
    }""")
    check("N6 公共笔记面板显示署名/摘录/笔记/抄入按钮",
          card is not None and card["cards"] == 1 and card["name"] == "Alice 示例"
          and card["quote"] == "上面字迹分明，镌着“通灵宝玉”四字" and card["note"] == "甲戌侧批：通灵宝玉的来历。"
          and card["copyBtn"] and "共 1 条公共笔记" in card["sub"], card)
    page.locator('.sheet--public-note [data-action="copy-public-annotation"]').click()
    page.wait_for_function("() => !document.querySelector('.sheet--public-note') && !!document.querySelector('mark.user-hl')", timeout=5000)
    page.wait_for_timeout(350)
    anns = annotations(page)
    check("N7 抄入生成我的划线并保留出处行",
          len(anns) == 1 and anns[0]["exact"] == "通灵宝玉" and anns[0]["color"] == "sky"
          and anns[0]["note"].endswith("— Alice 示例（公共笔记）") and anns[0]["note"].startswith("甲戌侧批"),
          anns)
    check("N8 本地划线与公共层重叠处本地优先", page.locator("mark.public-hl").count() == 0 and page.locator("mark.user-hl").count() == 1)
    page.locator("mark.user-hl").first.click()
    page.wait_for_selector(".sheet--hl-actions", timeout=5000)
    page.wait_for_timeout(200)
    check("N9 抄入的笔记在划线操作面板可继续管理", "Alice 示例" in page.locator(".sheet--hl-actions").inner_text())
    close_sheet(page)

    # 4) 切到「全部投稿」：另一锚点合并多条公共划线（含剧透折叠）
    open_settings(page)
    page.locator('.sheet--settings [data-action="set-public-notes"][data-value="all"]').click()
    page.wait_for_timeout(200)
    close_sheet(page)
    page.wait_for_function("() => document.querySelectorAll('mark.public-hl').length === 1", timeout=10000)
    merged = page.evaluate("""() => { const m = document.querySelector('mark.public-hl'); return m ? { text: m.textContent, by: m.getAttribute('data-by'), multi: m.classList.contains('is-multi'), color: m.getAttribute('data-color') } : null; }""")
    check("N10 同锚点多条合并为一条公共标记并标 +1", merged is not None and merged["text"] == "二仙师请了" and merged["multi"] and merged["by"] == "Bob 示例 +1", merged)
    page.screenshot(path="/tmp/public-notes-layer.png")
    page.locator("mark.public-hl").first.click()
    page.wait_for_selector(".sheet--public-note", timeout=5000)
    page.wait_for_timeout(250)
    multi = page.evaluate("""() => { const s = document.querySelector('.sheet--public-note'); return {
      cards: s.querySelectorAll('.pub-note-card').length,
      names: Array.from(s.querySelectorAll('.pub-name')).map(x => x.textContent),
      spoilers: s.querySelectorAll('[data-action="reveal-spoiler"]').length,
      texts: Array.from(s.querySelectorAll('.pub-note')).map(x => x.textContent),
    }; }""")
    check("N11 多贡献者同锚点面板列出全部条目并折叠剧透",
          multi["cards"] == 2 and multi["names"] == ["Bob 示例", "Alice 示例"] and multi["spoilers"] == 1 and any("仅划线" in t for t in multi["texts"]), multi)
    page.locator('.sheet--public-note [data-action="reveal-spoiler"]').first.click()
    page.wait_for_timeout(200)
    check("N12 点显示剧透后展开笔记正文", "后文还有呼应" in page.locator(".sheet--public-note").inner_text())
    close_sheet(page)

    # 5) 笔记与划线面板：默认「我的」，切「广场」按精选→全部、筛选、跳转
    open_settings(page)
    page.locator('.sheet--settings [data-action="open-annotations"]').click()
    page.wait_for_selector(".sheet--annotations", timeout=5000)
    page.wait_for_timeout(300)
    tabs = page.evaluate("""() => Array.from(document.querySelectorAll('.sheet--annotations .ann-tab')).map(b => ({tab: b.getAttribute('data-tab'), text: b.textContent, active: b.classList.contains('is-active')}))""")
    check("P1 笔记与划线面板有「我的 / 广场」两 tab，默认我的", len(tabs) == 2 and tabs[0]["text"] == "我的" and tabs[0]["active"] and tabs[1]["text"] == "广场", tabs)
    mine_cards = page.evaluate("() => Array.from(document.querySelectorAll('.sheet--annotations .ann-card[data-ann-id]')).map(a => a.textContent)")
    check("P2 我的 tab 显示抄入的条目", len(mine_cards) == 1 and "通灵宝玉" in mine_cards[0] and "Alice 示例" in mine_cards[0], mine_cards)
    page.locator('.sheet--annotations [data-action="annotations-tab"][data-tab="plaza"]').click()
    page.wait_for_selector(".sheet--annotations .pub-card", timeout=10000)
    page.wait_for_timeout(250)
    curated_ids = page.evaluate("() => Array.from(document.querySelectorAll('.sheet--annotations .pub-card')).map(a => a.getAttribute('data-pub-id'))")
    sub = page.locator(".sheet--annotations .sheet-sub").text_content()
    check("P3 广场默认精选层只列精选条目", curated_ids == ["pub-a1"] and "精选" in sub and "共 1 条" in sub, (curated_ids, sub))
    page.locator('.sheet--annotations [data-action="plaza-scope"][data-value="all"]').click()
    page.wait_for_function("() => document.querySelectorAll('.sheet--annotations .pub-card').length === 5", timeout=10000)
    page.wait_for_timeout(200)
    all_ids = page.evaluate("() => Array.from(document.querySelectorAll('.sheet--annotations .pub-card')).map(a => a.getAttribute('data-pub-id'))")
    check("P4 全部投稿包含笔记与书签共 5 条", all_ids == ["pub-a1", "pub-a2", "pub-b1", "pub-b2", "pub-bm1"], all_ids)
    page.screenshot(path="/tmp/public-notes-plaza.png")

    styles = page.evaluate("""() => {
      const cs = (s) => { const el = document.querySelector(s); return el ? getComputedStyle(el) : null; };
      const sel = cs('#plaza-book'); const sel2 = cs('#plaza-contributor');
      const search = cs('.pub-search'); const query = cs('#plaza-query');
      const item = cs('.pub-item'); const card = cs('.pub-item .pub-card'); const btn = cs('.pub-item .pub-copy-btn');
      const tabs = cs('.ann-tabs'); const body = document.querySelector('.sheet--annotations .sheet-body');
      return {
        selAppearance: [sel.appearance, sel2.appearance],
        selArrow: sel.backgroundImage.startsWith('url("data:image/svg+xml'),
        selH: [sel.height, sel2.height], searchH: search.height,
        queryBorder: query.borderTopWidth, searchRadius: search.borderRadius,
        itemBg: item.backgroundColor, itemRadius: item.borderRadius,
        cardBg: card.backgroundColor, cardShadow: card.boxShadow, btnAlign: btn.alignSelf,
        tabsRadius: tabs.borderRadius, bodyOverflow: body.scrollWidth > body.clientWidth + 1,
      };
    }""")
    check("P4b 广场工具条统一控件：自定义下拉、搜索框同高同圆角、tab 同款圆角",
          styles["selAppearance"] == ["none", "none"] and styles["selArrow"]
          and styles["searchH"] == styles["selH"][0] == styles["selH"][1] == "36px"
          and styles["queryBorder"] == "0px" and styles["searchRadius"] == "10px"
          and styles["tabsRadius"] == "9px" and styles["bodyOverflow"] is False, styles)
    check("P4c 广场卡片与抄入按钮收在同一卡片容器",
          styles["itemBg"] == "rgb(255, 255, 255)" and styles["itemRadius"] == "14px"
          and styles["cardBg"] == "rgba(0, 0, 0, 0)" and styles["cardShadow"] == "none"
          and styles["btnAlign"] == "flex-end",
          {k: styles[k] for k in ("itemBg", "itemRadius", "cardBg", "cardShadow", "btnAlign")})

    page.locator("#plaza-contributor").select_option("bob")
    page.wait_for_timeout(250)
    bob_ids = page.evaluate("() => Array.from(document.querySelectorAll('.sheet--annotations .pub-card')).map(a => a.getAttribute('data-pub-id'))")
    check("P5 按贡献者筛选 Bob 2 条", bob_ids == ["pub-a2", "pub-b1"], bob_ids)
    page.locator("#plaza-contributor").select_option("")
    page.locator("#plaza-query").fill("请了")
    page.wait_for_timeout(300)
    q_ids = page.evaluate("() => Array.from(document.querySelectorAll('.sheet--annotations .pub-card')).map(a => a.getAttribute('data-pub-id'))")
    check("P6 关键词搜索命中摘录/笔记", q_ids == ["pub-b1", "pub-b2"], q_ids)
    page.locator("#plaza-query").fill("")
    page.locator('.sheet--annotations [data-action="plaza-color"][data-color="amber"]').click()
    page.wait_for_timeout(250)
    amber_ids = page.evaluate("() => Array.from(document.querySelectorAll('.sheet--annotations .pub-card')).map(a => a.getAttribute('data-pub-id'))")
    check("P7 按颜色筛选琥珀只留纯划线条目", amber_ids == ["pub-b1"], amber_ids)
    page.locator('.sheet--annotations [data-action="plaza-color"][data-color="all"]').click()
    page.locator("#plaza-query").fill("不存在的词")
    page.wait_for_timeout(250)
    check("P8 无匹配时显示空态", page.locator(".sheet--annotations .ann-empty").count() == 1 and "没有符合筛选" in page.locator(".sheet--annotations .ann-empty").text_content())
    page.locator("#plaza-query").fill("")
    page.wait_for_timeout(200)

    # 广场卡片跳转正文定位（从书架打开全部书籍列表，避免当前已在同一章）
    close_sheet(page)
    page.goto(BASE + "#/")
    page.wait_for_selector(".book-card", timeout=15000)
    page.locator('[data-action="open-all-annotations"]').click()
    page.wait_for_selector(".sheet--annotations", timeout=5000)
    page.locator('.sheet--annotations [data-action="annotations-tab"][data-tab="plaza"]').click()
    page.locator('.sheet--annotations [data-action="plaza-scope"][data-value="all"]').click()
    page.wait_for_selector(".sheet--annotations .pub-card[data-pub-id='pub-b1']", timeout=10000)
    page.locator(".sheet--annotations .pub-card[data-pub-id='pub-b1']").click()
    page.wait_for_function("() => location.hash === '#/read/hongloumeng/huijiao/1?p=24'", timeout=10000)
    page.wait_for_selector(".chapter-body p[data-p='24']", timeout=10000)
    page.wait_for_function("() => !document.querySelector('.sheet--annotations')", timeout=5000)
    check("P9 广场卡片跳回正文对应章节段落", page.evaluate("() => location.hash") == "#/read/hongloumeng/huijiao/1?p=24",
          page.evaluate("() => location.hash"))

    # 6) 广场卡片上的抄入按钮（直接抄入书签/笔记）
    page.goto(BASE + "#/")
    page.wait_for_selector(".book-card", timeout=15000)
    page.locator('[data-action="open-all-annotations"]').click()
    page.wait_for_selector(".sheet--annotations", timeout=5000)
    page.locator('.sheet--annotations [data-action="annotations-tab"][data-tab="plaza"]').click()
    page.locator('.sheet--annotations [data-action="plaza-scope"][data-value="all"]').click()
    page.wait_for_selector(".sheet--annotations .pub-card[data-pub-id='pub-bm1']", timeout=10000)
    page.locator(".sheet--annotations .pub-item:has(.pub-card[data-pub-id='pub-bm1']) [data-action='copy-public-bookmark']").click()
    page.wait_for_timeout(400)
    bm = page.evaluate("() => (JSON.parse(localStorage.getItem('books-zh:reader:v1') || '{}').bookmarks || [])")
    check("P10 广场抄入公共书签为本地书签", len(bm) == 1 and bm[0]["chapter"] == 1 and bm[0]["paragraph"] == 24 and "甄士隐俱听得明白" in bm[0]["text"], bm)

    # books-zh 目录未重生成 .gz 时 relations/search-index 探测会记录 404（阅读器已回退原 JSON），不属本用例错误
    real_errors = [e for e in errors if "favicon" not in e and "interactive-widget" not in e
                   and not ("Failed to load resource" in e and "404" in e)]
    check("Z 无页面错误", not real_errors, real_errors)
    page.screenshot(path="/tmp/public-notes-final.png")

    # 7) 390 夜间：广场工具条 / 卡片跟随深色令牌、无横向溢出
    mctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=1, is_mobile=True, has_touch=True, service_workers="block")
    mp = mctx.new_page()
    merrors = []
    mp.on("pageerror", lambda e: merrors.append("pageerror: " + str(e)))
    mp.on("console", lambda m: merrors.append("console: " + m.text) if m.type == "error" else None)
    mp.route(re.compile(r"/data/public-notes/"), handle_route)
    mp.goto(BASE + "#/read/hongloumeng/huijiao/1")
    mp.wait_for_selector(".chapter-body p[data-p]", timeout=15000)
    mp.wait_for_timeout(400)
    mp.locator('.text-btn[data-action="settings"]').first.click()
    mp.wait_for_selector(".sheet--settings", timeout=5000)
    mp.locator('.sheet--settings [data-action="set-public-notes"][data-value="curated"]').click()
    mp.wait_for_timeout(150)
    mp.locator('.sheet--settings [data-action="set-theme"][data-value="night"]').click()
    mp.wait_for_timeout(150)
    mp.locator('.sheet--settings [data-action="open-annotations"]').click()
    mp.wait_for_selector(".sheet--annotations", timeout=5000)
    mp.wait_for_timeout(200)
    mp.locator('.sheet--annotations [data-action="annotations-tab"][data-tab="plaza"]').click()
    mp.wait_for_selector(".sheet--annotations .pub-card", timeout=10000)
    mp.wait_for_timeout(300)
    mob = mp.evaluate("""() => {
      const body = document.querySelector('.sheet--annotations .sheet-body');
      const rect = (s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right), Math.round(r.height)]; };
      const cs = (s) => getComputedStyle(document.querySelector(s));
      const b = body.getBoundingClientRect();
      return {
        docOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        bodyOverflow: body.scrollWidth > body.clientWidth + 1,
        book: rect('#plaza-book'), contributor: rect('#plaza-contributor'), toolbar: rect('.pub-toolbar'),
        bodyLeft: Math.round(b.left), bodyRight: Math.round(b.right),
        selAppearance: cs('#plaza-book').appearance,
        itemBg: cs('.pub-item').backgroundColor, itemShadow: cs('.pub-item').boxShadow,
        cardBg: cs('.pub-item .pub-card').backgroundColor,
        iosTheme: document.documentElement.dataset.iosTheme,
      };
    }""")
    mob_errors = [e for e in merrors if "favicon" not in e and "interactive-widget" not in e
                  and not ("Failed to load resource" in e and "404" in e)]
    check("P11 390 夜间广场无横向溢出且控件贴合面板",
          mob["docOverflow"] is False and mob["bodyOverflow"] is False
          and mob["book"][0] >= mob["bodyLeft"] and mob["contributor"][1] <= mob["bodyRight"] + 1
          and mob["toolbar"][0] >= mob["bodyLeft"] and mob["toolbar"][1] <= mob["bodyRight"] + 1
          and mob["selAppearance"] == "none" and not mob_errors, (mob, mob_errors))
    check("P12 390 夜间广场卡片跟随深色令牌",
          mob["iosTheme"] == "dark" and mob["itemBg"] == "rgb(28, 28, 30)" and mob["itemShadow"] == "none"
          and mob["cardBg"] == "rgba(0, 0, 0, 0)", mob)
    mp.screenshot(path="/tmp/public-notes-plaza-mobile.png")
    mp.close()
    mctx.close()
    browser.close()

failed = [r for r in results if not r[1]]
print(f"\nTOTAL {len(results)} FAILED {len(failed)}")
sys.exit(1 if failed else 0)
