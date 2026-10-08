const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const page = browser.contexts()[0].pages().slice(-1)[0];

  const dialogs = page.locator('[role="dialog"]');

  console.log("DIALOGS FOUND:", await dialogs.count());

  for (let i = 0; i < await dialogs.count(); i++) {
    const d = dialogs.nth(i);

    try {
      const visible = await d.isVisible();
      const text = await d.innerText();

      console.log("\n===== DIALOG", i, "=====");
      console.log("VISIBLE:", visible);
      console.log(text.slice(0, 1500));
    } catch (e) {
      console.log("\nDIALOG", i, "- unreadable");
    }
  }

  process.exit();
})();