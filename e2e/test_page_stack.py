import os, sys
from playwright.sync_api import sync_playwright

BASE = os.environ.get("READER_E2E_BASE", "http://127.0.0.1:8790/reader/index.html")
BOOK = "#/book/hongloumeng/huijiao"
READ = "#/read/hongloumeng/huijiao/"
results = []
def check(name, cond, extra=""):
    results.append((name, bool(cond), extra))
    print(("PASS " if cond else "FAIL ") + name + ((" | " + str(extra)) if extra else ""))

def hash_of(page):
    return page.evaluate("() => location.hash")

def wait_book(page):
    page.wait_for_selector(".book-page", timeout=8000)
    page.wait_for_timeout(150)

def wait_reader(page, n=None):
    page.wait_for_selector(".chapter-body p[data-p]", timeout=8000)
    if n is not None:
        page.wait_for_function("(n) => location.hash.includes('/read/hongloumeng/huijiao/' + n)", arg=n, timeout=8000)
    page.wait_for_timeout(200)

def wait_shelf(page):
    page.wait_for_selector(".view--shelf .book-card", timeout=8000)
    page.wait_for_timeout(150)

def back(page, ms=500):
    try:
        page.go_back()
    except Exception:
        pass
    page.wait_for_timeout(ms)

def fresh(browser, start="#/", state=None):
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, device_scale_factor=1, is_mobile=False, has_touch=False)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.goto(BASE + start)
    if start == "#/":
        wait_shelf(page)
    if state is not None:
        page.evaluate("(s) => { localStorage.setItem('books-zh:reader:v1', JSON.stringify(s)); }", state)
        page.reload()
        wait_shelf(page)
    return ctx, page, errors

with sync_playwright() as p:
    browser = p.webkit.launch()

    # ---------- 1) 书架 → 书页 → 正文 → 翻章 → 系统返回 ----------
    ctx, page, errors = fresh(browser)
    page.locator('.book-card[href="#/book/hongloumeng"]').click()
    wait_book(page)
    check("S1 书架点书进入书页并规范化为带版本 URL", hash_of(page) == BOOK, hash_of(page))
    page.locator(".book-page .primary-cta").click()
    wait_reader(page, 1)
    check("S2 书页进入正文", hash_of(page) == READ + "1", hash_of(page))
    page.locator('a.rnav[rel="next"]').click()
    wait_reader(page, 2)
    check("S3 正文点「下一回」替换当前历史条目（URL 第 2 回）", hash_of(page) == READ + "2", hash_of(page))
    back(page)
    check("S4 系统返回从第 2 回直接回到书页（不经过第 1 回）", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    back(page)
    check("S5 书页系统返回回到书架", hash_of(page) in ("#/", "") and page.locator(".view--shelf").count() == 1, hash_of(page))
    back(page)
    check("S6 书架再返回不会回到文章", "/read/" not in page.url and ("about:blank" in page.url or page.locator(".view--shelf").count() == 1), page.url)
    check("S7 无页面错误", len(errors) == 0, errors[:2])
    ctx.close()

    # ---------- 2) 正文「返回目录」按钮弹出父级 ----------
    ctx, page, errors = fresh(browser)
    page.locator('.book-card[href="#/book/hongloumeng"]').click(); wait_book(page)
    page.locator(".book-page .primary-cta").click(); wait_reader(page, 1)
    page.locator('.reader-top a[aria-label="返回目录"]').click()
    wait_book(page)
    check("S8 正文返回目录回到书页", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    back(page)
    check("S9 从书页返回书架（不回到文章）", hash_of(page) in ("#/", "") and page.locator(".view--shelf").count() == 1, hash_of(page))
    back(page)
    check("S10 书架再返回仍不回到文章", "/read/" not in page.url and ("about:blank" in page.url or page.locator(".view--shelf").count() == 1), page.url)
    ctx.close()

    # ---------- 3) 书页「返回书架」按钮（不留下重复书页） ----------
    ctx, page, errors = fresh(browser)
    page.locator('.book-card[href="#/book/hongloumeng"]').click(); wait_book(page)
    page.locator('.topbar a[aria-label="返回书架"]').click(); wait_shelf(page)
    check("S11 书页返回书架", hash_of(page) in ("#/", "") and page.locator(".view--shelf").count() == 1, hash_of(page))
    back(page)
    check("S12 返回书架后系统返回不再回到书页", "/book/" not in page.url and "/read/" not in page.url and ("about:blank" in page.url or page.locator(".view--shelf").count() == 1), page.url)
    ctx.close()

    # ---------- 4) 书架「继续阅读」直达正文 → 返回目录 → 返回书架 ----------
    ctx, page, errors = fresh(browser)
    # 先走一遍书页→正文→返回书架，写入 last 进度并让书架出现「继续阅读」
    page.locator('.book-card[href="#/book/hongloumeng"]').click(); wait_book(page)
    page.locator(".book-page .primary-cta").click(); wait_reader(page, 1)
    page.locator('.reader-top a[aria-label="返回目录"]').click(); wait_book(page)
    page.locator('.topbar a[aria-label="返回书架"]').click(); wait_shelf(page)
    check("S13 准备继续阅读卡片", page.locator(".continue-card").count() == 1, hash_of(page))
    page.locator(".continue-card").click(); wait_reader(page, 1)
    check("S14 继续阅读直达正文", hash_of(page) == READ + "1", hash_of(page))
    page.locator('.reader-top a[aria-label="返回目录"]').click()
    wait_book(page)
    check("S15 直达正文后返回目录（替换为书页）", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    back(page)
    check("S16 书页返回书架（不回到直达的正文）", hash_of(page) in ("#/", "") and page.locator(".view--shelf").count() == 1, hash_of(page))
    back(page)
    check("S17 书架再返回仍不回到文章", "/read/" not in page.url and ("about:blank" in page.url or page.locator(".view--shelf").count() == 1), page.url)
    ctx.close()

    # ---------- 5) 深链直达正文 → 返回目录 → 返回书架 ----------
    ctx, page, errors = fresh(browser, start="#/read/hongloumeng/huijiao/3")
    wait_reader(page, 3)
    page.locator('.reader-top a[aria-label="返回目录"]').click(); wait_book(page)
    check("S18 深链正文返回目录为书页", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    page.locator('.topbar a[aria-label="返回书架"]').click(); wait_shelf(page)
    check("S19 深链书页返回书架", hash_of(page) in ("#/", "") and page.locator(".view--shelf").count() == 1, hash_of(page))
    back(page)
    check("S20 深链返回书架后系统返回不再回到文章", "/read/" not in page.url, page.url)
    ctx.close()

    # ---------- 6) 书页切换版本：同层替换，不堆历史 ----------
    ctx, page, errors = fresh(browser)
    page.locator('.book-card[href="#/book/hongloumeng"]').click(); wait_book(page)
    page.locator('.edition-tab[href="#/book/hongloumeng/chengjia-hejiao"]').click()
    page.wait_for_function("() => location.hash === '#/book/hongloumeng/chengjia-hejiao'", timeout=8000)
    page.wait_for_timeout(200)
    check("S21 书页切换版本替换 URL", hash_of(page) == "#/book/hongloumeng/chengjia-hejiao", hash_of(page))
    back(page)
    check("S22 切换版本后返回直接回书架", hash_of(page) in ("#/", "") and page.locator(".view--shelf").count() == 1, hash_of(page))
    ctx.close()

    # ---------- 7) 正文目录跳转 / 键盘翻章：同层替换 ----------
    ctx, page, errors = fresh(browser)
    page.locator('.book-card[href="#/book/hongloumeng"]').click(); wait_book(page)
    page.locator(".book-page .primary-cta").click(); wait_reader(page, 1)
    page.locator('.reader-nav [data-action="toc"]').click()
    page.wait_for_selector(".sheet--toc .toc-row", timeout=5000)
    page.locator(".sheet--toc .toc-row").nth(2).click()
    page.wait_for_function("() => /\\/read\\/hongloumeng\\/huijiao\\/\\d+$/.test(location.hash) && !location.hash.endsWith('/1')", timeout=8000)
    page.wait_for_timeout(250)
    ch_after_toc = hash_of(page)
    try:
        page.wait_for_function("() => { const m=document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }", timeout=1500)
    except Exception:
        pass
    check("S23 目录跳转到另一回并关闭面板", ch_after_toc.startswith(READ) and not ch_after_toc.endswith("/1") and page.evaluate("() => { const m=document.querySelector('ion-modal'); return !m || !m.classList.contains('show-modal'); }"), ch_after_toc)
    back(page)
    check("S24 目录跳章后系统返回直接回书页（不经过第 1 回）", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    # 键盘方向键翻章也替换（书页 CTA 会继续到上次读到的第 3 回，再右翻到第 4 回）
    page.locator(".book-page .primary-cta").click(); wait_reader(page, 3)
    page.keyboard.press("ArrowRight")
    wait_reader(page, 4)
    check("S25 键盘方向键翻到第 4 回", hash_of(page) == READ + "4", hash_of(page))
    back(page)
    check("S26 键盘翻章后系统返回直接回书页", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    ctx.close()

    # ---------- 8) 原地列表跳段（阅读设置→笔记与划线）同层替换 ----------
    seed = {
        "settings": {}, "progress": {}, "last": None, "offline": {}, "bookmarks": [],
        "annotations": [
            {"id": "n1", "bookId": "hongloumeng", "editionId": "huijiao", "chapter": 1, "paragraph": 2, "start": 0, "end": 5, "exact": "一日，正当", "note": "", "color": "amber", "createdAt": 1, "updatedAt": 1},
        ],
    }
    ctx, page, errors = fresh(browser, state=seed)
    page.locator('.book-card[href="#/book/hongloumeng"]').click(); wait_book(page)
    page.locator(".book-page .primary-cta").click(); wait_reader(page, 1)
    page.locator('.text-btn[data-action="settings"]').first.click(); page.wait_for_timeout(250)
    page.locator('[data-action="open-annotations"]').click(); page.wait_for_timeout(300)
    page.locator(".ann-card").first.click()
    page.wait_for_function("() => location.hash.includes('?p=2')", timeout=8000)
    page.wait_for_timeout(400)
    check("S27 正文内笔记列表跳段 URL 带 p=2", hash_of(page).startswith(READ + "1?p=2"), hash_of(page))
    back(page)
    check("S28 跳段后系统返回回书页（不留在阅读页/不堆同回条目）", hash_of(page) == BOOK and page.locator(".book-page").count() == 1, hash_of(page))
    ctx.close()

    browser.close()

failed = [r for r in results if not r[1]]
print("\nTOTAL", len(results), "FAILED", len(failed))
sys.exit(1 if failed else 0)
