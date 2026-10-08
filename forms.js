const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const page = browser.contexts()[0].pages().slice(-1)[0];

  const forms = page.locator("form");

  console.log("FORMS FOUND:", await forms.count());

  for (let i = 0; i < await forms.count(); i++) {
    const f = forms.nth(i);

    try {
      if (!(await f.isVisible())) continue;

      const text = await f.innerText();

      console.log("\n===== VISIBLE FORM", i, "=====");
      console.log(text.slice(0, 3000));
    } catch (e) {}
  }

  process.exit();
})();
