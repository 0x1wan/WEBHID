"""Run with Python Playwright and its full Chromium build installed."""
import argparse
import hashlib
import json
import shutil
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


def check_device_fixture(playwright, extension, fixtures, origin, demo):
    with TemporaryDirectory() as temp:
        root = Path(temp)
        copy = root / "extension"
        shutil.copytree(extension, copy)
        for name in ("fake-hid.js","reference.html","reference.js"):
            shutil.copy(fixtures / name, copy)
        descriptor = [{"usagePage": 65364, "usage": 1, "children": [],
                       "inputReports": [{"reportId": 2}], "outputReports": [{"reportId": 2}],
                       "featureReports": [{"reportId": 3}]},
                      {"usagePage": 65376, "usage": 97, "children": [],
                       "inputReports": [{"reportId": 0}], "outputReports": [{"reportId": 0}],
                       "featureReports": []}]
        boot = {"usagePage":1, "usage":6, "children":[], "featureReports":[]}
        for kind in ("inputReports","outputReports"):
            descriptor[1][kind][0]["items"] = [{"reportSize":8,"reportCount":32}]
            boot[kind] = [{"reportId":0,"items":[{"reportSize":8,"reportCount":8}]}]
        descriptor.append(boot)
        canonical = json.dumps(descriptor, separators=(",", ":"), sort_keys=True).encode()
        digest = hashlib.sha256(canonical).hexdigest()
        profile = {"vendorId": 1003, "productId": 65281, "collectionHash": digest,
                   "protocol": "VIA", "usagePage": 65376, "usage": 97, "reportId": 0,
                   "evidence": "simulated fixture only", "facts": {"confirmedViaChannel": True,
                   "confirmedProtocolVersion": 13, "deviceKind": "keyboard", "standardViaHandler": True}}
        (copy / "profiles.json").write_text(json.dumps([profile]), encoding="utf-8")
        manifest_path = copy / "manifest.json"
        manifest = json.loads(manifest_path.read_bytes())
        main = next(script for script in manifest["content_scripts"] if script["world"] == "MAIN")
        main["js"].insert(0, "fake-hid.js")
        manifest_path.write_text(json.dumps(manifest), encoding="utf-8")
        context = playwright.chromium.launch_persistent_context(
            root / "profile", channel="chromium", headless=not demo,
            args=[f"--disable-extensions-except={copy}", f"--load-extension={copy}"],
        )
        try:
            worker = next(iter(context.service_workers), None) or context.wait_for_event("serviceworker")
            page = context.new_page()
            page.goto(origin + "/get-devices.html")
            value = page.evaluate("""async () => {
              const [device] = await navigator.hid.requestDevice({ filters: [{ vendorId: 1003 }] });
              await navigator.hid.getDevices();
              function signal(name) {
                navigator.hid.dispatchEvent(Object.assign(new Event(name), {device}));
              }
              signal("connect");
              await device.open();
              const slice = new Uint8Array(new ArrayBuffer(8), 2, 3);
              await device.sendReport(2, slice);
              const query = new Uint8Array(32);
              query[0] = 17; // Passive decoder test: layer-count query on fake device.
              await device.sendReport(0, query);
              await device.sendFeatureReport(3, slice);
              const response = await device.receiveFeatureReport(3);
              await device.close();
              signal("disconnect");
              try { await device.sendReport(2, slice); } catch (error) {
                return [response.byteLength, error.name];
              }
            }""")
            assert value == [4, "InvalidStateError"]
            viewer = context.new_page()
            viewer.goto(worker.url.rsplit("/", 1)[0] + "/log.html")
            viewer.wait_for_function("""() => {
              if (document.querySelectorAll("article").length === 13) return true;
              document.querySelector("#refresh").click();
              return false;
            }""")
            viewer.locator("#site").select_option(origin)
            rows = [json.loads(text) for text in viewer.locator("pre").all_text_contents()]
            assert {row["method"] for row in rows} == {
                "connect", "disconnect", "requestDevice", "getDevices", "open", "close",
                "inputreport", "sendReport", "sendFeatureReport", "receiveFeatureReport",
            }
            assert next(r for r in rows if r["method"] == "requestDevice")["requestOptions"] == {
                "filters": [{"vendorId": 1003}]}
            for row in rows:
                if "direction" in row:
                    expected = (65376, 97) if row["reportId"] == 0 else (65364, 1)
                    assert row["channels"] == [{"usagePage": expected[0], "usage": expected[1]}]
            for row in rows:
                for device in row.get("devices", [row.get("device")]):
                    assert device["collectionHash"] == digest
            expect(viewer.locator("#volume")).to_contain_text("수신 39 B · 송신 38 B")
            panel = viewer.locator("#assessment")
            expect(panel).to_contain_text("L1 식별 1건 · 추정 0건 · 미상 2건")
            expect(panel).to_contain_text("dynamic keymap get layer count")
            expect(panel).to_contain_text("읽기 정상 · 쓰기 의심")
            details = viewer.locator("article").filter(has_text="getDevices()").locator("details")
            details.locator("summary").click()
            expect(details).to_contain_text("Wooting One old firmware (analogsense)")
            # Change only the synthetic device. The new enumeration should link
            # the L2 observation to the original record and raise the write axis.
            page.evaluate("""async () => {
              const [device] = await navigator.hid.getDevices();
              device.productName = "HIDVIEW fixture (changed)";
              await navigator.hid.getDevices();
            }""")
            viewer.wait_for_function("""() => {
              if (document.querySelector("#assessment").textContent.includes("쓰기 위험")) return true;
              document.querySelector("#refresh").click();
              return false;
            }""")
            expect(panel).to_contain_text("동일 문서의 장치 객체에서 식별 정보 변화")
            # Use synthetic wall times and harmless alternating values in the
            # fixture. The reference page receives trusted Space key presses.
            trial = context.new_page()
            trial.goto(worker.url.rsplit("/", 1)[0] + "/reference.html")
            trial.bring_to_front()
            start_ms = int(time.time() * 1000) - 88500
            trial.evaluate("t => { window.fixtureTime = t; Date.now = () => window.fixtureTime; }", start_ms)
            page.evaluate("""async () => {
              const [device] = await navigator.hid.getDevices();
              const now = Date.now;
              window.fixtureSample = ([time, value]) => {
                Date.now = () => time;
                try {
                  const bytes = new Uint8Array(32);
                  bytes[0] = value;
                  device.dispatchEvent(Object.assign(new Event("inputreport"), {reportId: 0,
                    data: new DataView(bytes.buffer)}));
                } finally { Date.now = now; }
              };
            }""")
            page.evaluate("args => fixtureSample(args)", [start_ms, 0])
            trial.locator("#start").click()
            for i in range(48):
                mark = start_ms + 260 + i*1700 + i*i*719 % 941
                trial.evaluate("t => window.fixtureTime = t", mark)
                trial.keyboard.press("Space")
                page.evaluate("args => fixtureSample(args)", [mark + 9, 1 + i % 2])
            trial.evaluate("t => window.fixtureTime = t", start_ms + 87000)
            trial.locator("#end").click()
            expect(trial.get_by_role("status")).to_contain_text("저장했습니다")
            viewer.locator("#refresh").click()
            expect(panel).to_contain_text("읽기 위험 · 쓰기 위험")
            expect(panel).to_contain_text("시간 상관 48/48")
            expect(panel.locator("svg[aria-label='읽기 근거 그래프']")).to_be_visible()
            expect(panel.locator("svg[aria-label='쓰기 근거 그래프']")).to_be_visible()
            edge = panel.locator("figure details").first
            edge.locator("summary").click()
            edge.get_by_role("button").first.click()
            expect(panel.locator(".flow-evidence:focus")).to_have_count(1)
            assert worker.evaluate("chrome.declarativeNetRequest.getDynamicRules()") == []
            page.bring_to_front()
            # Activate the website tab and allow the worker to repaint its badge.
            viewer.wait_for_function("""async () => {
              const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
              return tab && await chrome.action.getBadgeText({tabId:tab.id}) === "위험";
            }""")
            print("PASS: fixture L0 → wave-07 L1 → L2 evidence → L3 popup and tab badge")
            await_candidate = """async () => {
              const [d] = await navigator.hid.getDevices();
              d.vendorId = 13364; d.productId = 672; // wave-07 VIA candidate, no fixture profile
              await d.open();
              const query = new Uint8Array(32);
              query[0] = 17;
              await d.sendReport(0, query);
            }"""
            page.evaluate(await_candidate)
            viewer.wait_for_function("""() => {
              if (document.querySelector("#assessment").textContent.includes("dynamic keymap get layer count (추정 · 미확인)")) return true;
              document.querySelector("#refresh").click();
              return false;
            }""")
            expect(viewer.locator("#current strong")).to_have_text("위험")
            expect(viewer.locator("#history")).to_contain_text("동일 문서의 장치 객체")
            if demo:
                viewer.bring_to_front()
                input("Demo with simulated HID data. Press Enter to close. ")
            probe = """async () => {
              const [d] = await navigator.hid.getDevices();
              await d.open();
              const result = [];
              for (const fn of ["sendReport","sendFeatureReport"]) {
                try { await d[fn](2, Uint8Array.of(0)); result.push("sent"); }
                catch (e) { result.push(e.name); }
              }
              return [...result, (await d.receiveFeatureReport(3)).byteLength];
            }"""
            viewer.locator("#site").select_option(origin)
            viewer.locator("#restrict-write").click()
            expect(viewer.locator("#restrict-write")).to_have_attribute("aria-pressed", "true")
            assert page.evaluate(probe) == ["NotAllowedError", "NotAllowedError", 4]
            page.reload()
            assert page.evaluate(probe) == ["NotAllowedError", "NotAllowedError", 4]
            other = origin.replace("127.0.0.1", "localhost") + "/get-devices.html"
            page.evaluate("""url => {
              const f = document.createElement("iframe"); f.src = url; document.body.append(f);
            }""", other)
            page.frame_locator("iframe").get_by_role("button").wait_for()
            assert page.frames[1].evaluate(probe) == ["NotAllowedError", "NotAllowedError", 4]
            control = context.new_page()
            control.goto(other)
            assert control.evaluate(probe) == ["sent", "sent", 4]
            viewer.locator("#restrict-write").click()
            expect(viewer.locator("#restrict-write")).to_have_attribute("aria-pressed", "false")
            assert page.evaluate(probe) == ["sent", "sent", 4]
            page.bring_to_front()
            print("PASS: live output/feature restriction, reload, child frame, unrelated origin, reads and release")
            # Exercise both expiration boundaries without altering the real profile.
            await_eviction = """async () => {
              const {append, latest} = await import('./db.js');
              const incident = (await latest('incidents'))[0];
              for (let i=0; i<501; i++) await append({
                method:'getDevices', outcome:'error', wallTime:Date.now(), origin:incident.origin
              });
              const raw = await latest();
              const windowRows = await latest("window");
              return raw.length === 500 && raw.every(row => !incident.evidence.includes(row.id)) &&
                windowRows.some(row => row.summary && incident.evidence.includes(row.id));
            }"""
            assert viewer.evaluate(await_eviction)
            viewer.reload()
            expect(viewer.locator("#current strong")).to_have_text("위험")
            expect(viewer.locator("#history")).to_contain_text("동일 문서의 장치 객체")
            assert viewer.evaluate("""async () => {
              const {frameStatus} = await import('./status.js');
              const {latest} = await import('./db.js');
              const {analyze} = await import('./analysis.js');
              const saved = await latest('incidents');
              const grants = await latest('grants');
              return frameStatus(grants,saved,[],[],analyze,[],[]).level === 3 &&
                frameStatus([],saved,[],[],analyze,[],[]).level === 0;
            }""")
            print("PASS: red incident survives loss of raw records and popup reopening")
            page.goto(origin + "/get-devices.html")
            page.evaluate("""async () => {
              [window.fixture] = await navigator.hid.getDevices();
              await fixture.open();
              window.sample = ([n,v]) => {
                const a = new Uint8Array(n); a[0] = v;
                fixture.dispatchEvent(Object.assign(new Event("inputreport"), {reportId:0,data:new DataView(a.buffer)}));
              };
              sample([8,1]); sample([32,0]);
            }""")
            control.goto(other)
            control.bring_to_front()
            control.wait_for_timeout(500)
            # Keep the receiver background in headless Chromium as on a real tab switch.
            page.evaluate("Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>false})")
            for i in range(48):
                control.wait_for_timeout(640 + i*i*719 % 587)
                control.keyboard.press("Space")
                page.evaluate("args => sample(args)", [32,(i*i+7*i)%251])
            control.wait_for_timeout(100)
            diagnostics = viewer.evaluate("""async () => {
              const refs = await chrome.runtime.sendMessage({type:"hidview-references"});
              const {latest} = await import("./db.js");
              const {echo} = await import("./analysis.js");
              const rows = (await latest()).filter(r => r.method==="inputreport" && r.reportId===0 && r.byteLength===32);
              if (!refs.some(r=>r.kind==='activityBins' && r.bins.length>=6)) throw Error('missing activity bins');
              return refs.filter(r=>r.kind==='tabTiming').map(ref => ({n:ref.marks.length, source:ref.tabId, dest:rows[0]?.tabId,
                changes:rows.filter(r=>r.changed).length, score:echo(ref,rows)}));
            }""")
            print("Ordinary-tab fixture:", diagnostics)
            control.bring_to_front()
            viewer.wait_for_function("""async () => {
              const refs = await chrome.runtime.sendMessage({type:"hidview-references"});
              const source = refs.find(r => r.kind==="activityBins" && r.origin.startsWith("http://localhost:"));
              if (!source) return false;
              return await chrome.action.getBadgeText({tabId:source.tabId}) === "의심" &&
                (await chrome.action.getTitle({tabId:source.tabId})).includes("장치 채널과 상관됨");
            }""",timeout=15000)
            viewer.evaluate("document.querySelector('#refresh').click()")
            expect(viewer.locator("#current")).to_contain_text("키 유출 의심")
            print("PASS: source document badge and current-tab popup show S2 warning")

            viewer.locator("#refresh").click()
            expect(panel).to_contain_text("다른 탭 입력", timeout=10000)
            expect(panel).to_contain_text("입력량·수신량 상관", timeout=10000)
            viewer.wait_for_function("""async () => {
              const {latest}=await import("./db.js");
              return (await latest("incidents")).some(i=>i.axis==="read" && i.text.includes("http://localhost:"));
            }""")
            page.evaluate("delete document.hasFocus")
            assert viewer.evaluate("""async () => {
              const {latest} = await import('./db.js');
              const rows = await latest();
              return rows.some(r => r.method==="inputreport" && r.byteLength===8 &&
                r.channels[0]?.usagePage===1 && r.changed===undefined) &&
                rows.some(r => r.byteLength===32 && r.channelResolution==="length" && r.changed);
            }""")
            # Replay foreground/background metadata on the same mixed descriptor.
            # Only this temporary fake-device page changes its test clock and focus.
            phase_start = page.evaluate("""() => {
              const clock = Date.now, start = Math.floor((clock()-48000)/2000)*2000;
              let stamp = start, foreground = true;
              Object.defineProperty(document,'hasFocus',{configurable:true,value:()=>foreground});
              Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>foreground?'visible':'hidden'});
              try {
                Date.now = () => stamp;
                for (let i=0;i<=21;i++) {
                  foreground = i<21;
                  [10,100,220,700].forEach((offset,j) => {
                    stamp = start+i*2000+offset;
                    sample([32,foreground ? 10+j : 20+j%2]);
                  });
                }
              } finally {
                Date.now = clock;
                delete document.hasFocus;
                delete document.visibilityState;
              }
              return start;
            }""")
            viewer.wait_for_function("""async start => {
              const {latest} = await import('./db.js');
              const {analyze} = await import('./analysis.js');
              const rows = (await latest()).filter(r => r.channelResolution==="length" && r.symbolStats &&
                r.wallTime>=start && r.wallTime<start+44000 && r.wallTime%2000===700);
              const doc = rows.find(r=>r.wallTime===start+42700)?.documentId;
              if (!doc) return false;
              const offsets = [10,100,220,700];
              const replay = (await latest()).filter(r => r.documentId===doc && offsets.includes(r.wallTime%2000)
                && r.wallTime>=start && r.wallTime<start+44000);
              const site=analyze(replay,[],[],[],start+45000)[0];
              return site?.read===1 && site.observations.some(o=>o.text.includes('입력 패턴 이상'));
            }""", arg=phase_start)
            page.evaluate("""() => {
              const clock = Date.now, start = clock()-500;
              Object.defineProperty(document,"hasFocus",{configurable:true,value:()=>false});
              try {
                for (let i=0;i<70;i++) {
                  Date.now = () => start+i*5;
                  sample([32,30+i%2]);
                }
              } finally {
                Date.now = clock;
                delete document.hasFocus;
              }
            }""")
            viewer.locator("#refresh").click()
            expect(panel).to_contain_text("입력 처리량", timeout=15000)
            expect(panel).to_contain_text("주기적 입력", timeout=15000)
            assert viewer.evaluate("""async () => {
              const {latest}=await import("./db.js");
              return (await latest()).some(r=>r.predictionStats?.predicted>=10 &&
                !("delta" in r.predictionStats) && !("payload" in r));
            }""")
            print("PASS: P5 activity envelope, aggregate prediction counts and ambient incident persistence")
            page.evaluate("""async () => {
              fixture.collections.at(-1).inputReports[0].items[0].reportCount = 32;
              await navigator.hid.getDevices();
              sample([32,7]);
            }""")
            viewer.wait_for_function("""async () => {
              const {latest} = await import('./db.js');
              return (await latest()).some(r => r.method==="inputreport" && r.channelResolution==="unresolved" &&
                !r.channels.length && r.changed===undefined && r.symbolStats===undefined);
            }""")
            print("PASS: ordinary tabs, mixed report ID 0, ambiguous channel exclusion")
        finally:
            context.close()


def check(demo=False):
    fixtures = Path(__file__).resolve().parent
    extension = fixtures.parent / "extension"
    handler = partial(SimpleHTTPRequestHandler, directory=str(fixtures))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, TemporaryDirectory() as profile:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        origin = f"http://127.0.0.1:{server.server_port}"
        try:
            with sync_playwright() as playwright:
                def launch():
                    return playwright.chromium.launch_persistent_context(
                        profile, channel="chromium", headless=True,
                        args=[f"--disable-extensions-except={extension}", f"--load-extension={extension}"],
                    )

                context = launch()
                worker = next(iter(context.service_workers), None) or context.wait_for_event("serviceworker")
                viewer_url = worker.url.rsplit("/", 1)[0] + "/log.html"
                page = context.new_page()
                page.goto(origin + "/get-devices.html")
                page.get_by_role("button").click()
                expect(page.get_by_role("status")).to_have_text("성공 · 장치 0개")
                viewer = context.new_page()
                viewer.goto(viewer_url)
                # Refresh until the worker commits the asynchronous write.
                viewer.wait_for_function("""() => {
                  if (document.querySelector("article")) return true;
                  document.querySelector("#refresh").click();
                  return false;
                }""")
                row = json.loads(viewer.locator("pre").text_content())
                assert (row["origin"], row["frameId"], row["outcome"], row["devices"]) == (
                    origin, 0, "success", [])
                expect(viewer.locator("#current strong")).to_have_text("대기")
                page.evaluate("""() => {
                  const frame = document.createElement("iframe");
                  frame.allow = "hid 'none'";
                  frame.src = location.origin.replace("127.0.0.1", "localhost") + "/get-devices.html";
                  document.body.append(frame);
                }""")
                frame = page.frame_locator("iframe")
                page.bring_to_front()
                frame.get_by_role("button").evaluate("el => document.readyState === 'loading' ? new Promise(done => document.addEventListener('DOMContentLoaded', done, {once:true})) : true")
                frame.get_by_role("button").click()
                expect(frame.get_by_role("status")).to_contain_text("SecurityError")
                viewer.wait_for_function("""() => {
                  document.querySelector("#refresh").click();
                  return document.querySelectorAll("article").length === 2;
                }""")
                viewer.locator("#site").select_option(origin)
                viewer.get_by_role("button", name="WebHID 차단", exact=True).click()
                expect(viewer.locator("#policy")).to_have_text("WebHID 차단 해제")
                context.close()
                context = launch()
                viewer = context.new_page()
                viewer.goto(viewer_url)
                expect(viewer.locator("article")).to_have_count(2)
                failed = json.loads(viewer.locator("pre").first.text_content())
                assert failed["outcome"] == "error" and failed["errorName"] == "SecurityError"
                child_origin = origin.replace("127.0.0.1", "localhost")
                assert failed["frameId"] > 0 and failed["origin"] == child_origin
                assert failed["topOrigin"] == origin
                summary = viewer.locator("article").first.locator(":scope > div").first
                expect(summary).to_contain_text(f"iframe {child_origin}")
                expect(summary).not_to_contain_text(origin)
                page = context.new_page()
                page.goto(origin + "/get-devices.html")
                page.get_by_role("button").click()
                expect(page.get_by_role("status")).to_contain_text("SecurityError")
                page.goto(origin.replace("127.0.0.1", "localhost") + "/get-devices.html")
                page.get_by_role("button").click()
                expect(page.get_by_role("status")).to_have_text("성공 · 장치 0개")
                viewer.locator("#site").select_option(origin)
                viewer.get_by_role("button", name="WebHID 차단 해제").click()
                expect(viewer.locator("#policy")).to_have_text("WebHID 차단")
                page.goto(origin + "/get-devices.html")
                page.get_by_role("button").click()
                expect(page.get_by_role("status")).to_have_text("성공 · 장치 0개")
                context.close()
                print("PASS: manual per-origin WebHID policy, restart persistence, unblock and iframe rejection")
                check_device_fixture(playwright, extension, fixtures, origin, demo)
        finally:
            server.shutdown()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--demo", action="store_true", help="keep the simulated device viewer open")
    check(parser.parse_args().demo)
