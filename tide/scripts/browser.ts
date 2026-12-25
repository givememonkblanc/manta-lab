import { testTabs } from "../../fin/scripts/test-tabs";
import { mkdtempSync, rmSync } from "node:fs";
import assert from "node:assert/strict";
const dir = mkdtempSync("/dev/shm/tide-ui-");
const b = await testTabs(dir),
  [tab] = b.tabs;
const run = (expr: string) => b.evaluate<any>(tab, expr);
async function wait(expr: string) {
  for (let i = 0; i < 450; i++) {
    try {
      if (await run(expr)) return;
    } catch {}
    await Bun.sleep(130);
  }
  throw Error(expr);
}
const click = async (selector: string) => {
  const node = "document.querySelector(" + JSON.stringify(selector) + ")";
  await wait(node);
  await run(node + ".click()");
  await Bun.sleep(140);
};
async function viewport(width: number, height: number, name: string) {
  await tab.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await Bun.sleep(350);
  const d = await run("[document.documentElement.scrollWidth, document.body.innerText.slice(0,60)]");
  console.log(width, d[0], d[1]);
  assert(d[0] <= width);
  const shot = await tab.send("Page.captureScreenshot", { format: "png" });
  await Bun.write(
    (process.env.TIDE_SCREEN_DIR || dir) + "/" + name + ".png",
    Buffer.from(shot.data as string, "base64"),
  );
}
async function checkUI() {
  await tab.send("Page.bringToFront");
  await tab.send("Page.navigate", { url: "http://127.0.0.1:8342/#ecosystem" });
  await wait(
    "document.querySelector('[data-act=\"service:office\"]') && document.querySelector('[data-act=\"service:db\"]') && document.querySelectorAll('.ci').length===5",
  );
  for (const [key, port] of [["office", 8365], ["db", 8346], ["mlops", 29541]]) {
    await click(`[data-act="service:${key}"]`);
    await wait(`document.querySelector('dialog[open] a[href^="http://127.0.0.1:${port}"]')`);
    await click('dialog [data-act="close"]');
  }
  await viewport(1440, 990, "fleet");
  await viewport(375, 835, "fleet-mobile");
  await viewport(1024, 900, "fleet-tablet");
  if (Bun.argv.includes("--fleet")) return;
  await click('a[href="#home"]');
  await wait("document.querySelector('.graph')");
  await viewport(1440, 950, "overview");
  await click('[data-act="period:200"]');
  await wait("document.querySelector('.segment .on').innerText.includes('200')");
  await click('[data-act="period:0"]');
  await click('[data-act="sync"]');
  await wait("document.querySelector('#toast.show')");
  await click('[data-act="issue:consecutive_empty"]');
  await wait("document.querySelector('.samples a')");
  await click('[data-act="scope:2"]');
  assert(
    await run(
      'document.querySelectorAll(".samples a:not([hidden])").length>0 && [...document.querySelectorAll(".samples a:not([hidden])")].every(a=>a.dataset.scope==="2")',
    ),
  );
  const first = await run('document.querySelector(".samples a").href');
  assert(/#runs\?id=\d{4}$/.test(first));
  const reef = b.tabs[1];
  await reef.send("Page.navigate", { url: first });
  for (let n = 0; n < 80; n++) {
    if (await b.evaluate(reef, 'document.getElementById("count")?.textContent==="1"')) break;
    await Bun.sleep(120);
  }
  assert(await b.evaluate(reef, 'document.getElementById("count")?.textContent==="1"'));
  await click('[data-act="new:consecutive_empty"]');
  await click("input[value=codex]");
  assert(await run('document.querySelector("[data-act=start]").disabled'));
  await click("#consent input");
  assert(!(await run('document.querySelector("[data-act=start]").disabled')));
  await click("input[value=check]");
  if (Bun.argv.includes("start")) {
    await click("[data-act=start]");
    await wait("document.querySelector('.timeline')");
    console.log("check started");
  }
  await click("dialog .bare");
  await click('a[href="#issues"]');
  await run(
    'document.querySelector(".search input").value="승인"; document.querySelector(".search input").dispatchEvent(new Event("input"))',
  );
  assert((await run('document.querySelectorAll("#rows button").length')) > 0);
  await click('a[href="#runs"]');
  await click('a[href="#reviews"]');
  await click('a[href="#settings"]');
  await wait("document.querySelector('.settings')");
  await click('a[href="#home"]');
  await viewport(860, 900, "tablet");
  await viewport(375, 854, "phone");
  await click("[data-act=menu]");
  await wait('getComputedStyle(document.querySelector("#side")).display==="flex"');
  await click('a[href="#runs"]');
  await wait('document.querySelector(".job")');
  await click(".job");
  await wait('document.querySelector("dialog .tag.checked,dialog .tag.failed")');
  console.log(await run('document.querySelector(".inside").innerText.slice(-350)'));
  assert(await run('document.querySelector("dialog .tag.checked")!==null'));
  await viewport(375, 812, "job");
}
try {
  await checkUI();
} catch (e) {
  console.log(await run("document.body.innerText.slice(-550)"));
  throw e;
} finally {
  await b.close();
  rmSync(dir, { recursive: true, force: true });
}
