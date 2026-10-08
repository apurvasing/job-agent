const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const page = browser.contexts()[0].pages().slice(-1)[0];

  const buttons = page.locator("button");

  console.log("\n=== ALL VISIBLE NEXT BUTTONS ===");

  let found = 0;

  for (let i = 0; i < await buttons.count(); i++) {
    const b = buttons.nth(i);

    try {
      if (!(await b.isVisible())) continue;

      const text = (await b.innerText()).trim();

      if (text !== "Next") continue;

      found++;

      const info = await b.evaluate(el => {
        const rect = el.getBoundingClientRect();

        let p = el.parentElement;
        let surrounding = "";

        for (let x = 0; x < 5 && p; x++) {
          const txt = (p.innerText || "").trim();

          if (txt.length > surrounding.length) {
            surrounding = txt;
          }

          p = p.parentElement;
        }

        return {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          html: el.outerHTML.slice(0, 1000),
          surrounding: surrounding.slice(0, 2500)
        };
      });

      console.log("\n===== NEXT #" + found + " =====");
      console.log("POSITION:", info.x, info.y);
      console.log("SIZE:", info.width, info.height);
      console.log("HTML:", info.html);
      console.log("\nSURROUNDING TEXT:");
      console.log(info.surrounding);

    } catch {}
  }

  console.log("\nTOTAL VISIBLE NEXT:", found);
  process.exit();
})();