"""真实启动模块和 CSP。所有 HTTP 请求都由浏览器测试拦截，使用虚构记录。"""
import json
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
SITE = "https://local.invalid/"
PASS = "example-only-1234"


def test_browser():
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={"width": 390, "height": 844})
        failures = []
        page.on("pageerror", lambda e: failures.append(str(e)))

        def handle(route):
            url = route.request.url
            if not url.startswith(SITE):
                if url.startswith("https://api.github.com/"):
                    return route.fulfill(status=404, json={"message": "fixture"})
                return route.abort()
            name = urlsplit(url).path.strip("/") or "index.html"
            file = ROOT / name
            if not file.is_file() or ROOT not in file.resolve().parents:
                return route.abort()
            route.fulfill(path=file)

        page.route("**/*", handle)
        page.goto(SITE)
        expect(page.locator("dialog")).to_be_visible()
        page.evaluate("""() => {
          localStorage.setItem('story-queue', JSON.stringify({repo:'test/story-data',items:[{id:'example-only'}]}));
          localStorage.setItem('life-night-draft', 'example-only');
          localStorage.setItem('unrelated', 'keep');
        }""")
        page.get_by_label("设备口令", exact=True).fill(PASS)
        page.get_by_label("确认设备口令").fill(PASS)
        page.get_by_text("加密并继续").click()
        expect(page.get_by_text("立即锁定")).to_be_visible()
        assert page.evaluate("!JSON.stringify(localStorage).includes('example-only')")
        assert page.evaluate("""async () => {
          const v = await import('./js/vault.js');
          if (v.enabled('bridge') || v.enabled('ai') || v.enabled('profile')) return false;
          try { v.checkRepo('other/private'); return false; } catch {}
          const k = await v.derive('example-password', v.randomSalt());
          const box = await v.seal(k,'test','ok');
          if (await v.openBox(k,'test',box) !== 'ok') return false;
          try { await v.openBox(k,'wrong',box); return false; } catch {}
          return true;
        }""")
        assert page.evaluate("""async () => {
          const { GitHub } = await import('./js/github.js');
          const gh = new GitHub({repo: 'test/public', token: 'fixture'});
          let calls = 0;
          gh.request = async (method) => {
            calls++;
            if (method !== 'GET') throw Error('unexpected write');
            return {private:false, full_name:'test/public'};
          };
          try { await gh.createBlob(''); } catch (err) { return err.status === 403 && calls === 1; }
          return false;
        }""")
        page.get_by_text("立即锁定").click()
        page.get_by_label("设备口令", exact=True).fill("wrong password")
        page.get_by_text("解锁", exact=True).click()
        expect(page.locator("dialog [role=alert]")).to_contain_text("不正确")
        page.reload()
        page.get_by_label("设备口令", exact=True).fill(PASS)
        page.get_by_text("解锁", exact=True).click()
        expect(page.get_by_text("立即锁定")).to_be_visible()
        dialogs = []
        def respond(d):
            dialogs.append(d.message)
            d.accept()
        page.on("dialog", respond)
        page.get_by_text("退出本浏览器的四个网站").click()
        expect(page.get_by_text("立即锁定")).to_be_visible()
        page.wait_for_timeout(200)
        assert dialogs and "未上传" in dialogs[-1]
        page.evaluate("""async () => {
          const v = await import('./js/vault.js');
          v.storage.setItem('story-queue', JSON.stringify({items:[]}));
          await v.flush();
        }""")
        page.get_by_text("退出本浏览器的四个网站").click()
        expect(page.get_by_text("加密并继续")).to_be_visible()
        assert page.evaluate("Object.keys(localStorage).join() === 'unrelated'")
        assert not failures, failures
        browser.close()


if __name__ == "__main__":
    test_browser()
    print("设备口令、加密迁移、权限、锁定、退出检查通过")
