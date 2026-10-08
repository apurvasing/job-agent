const { chromium } = require("playwright");
const fs = require("fs");

(async () => {

  const browser = await chromium.connectOverCDP(
    "http://" + "127.0.0.1:9222"
  );

  const pages = browser.contexts()[0].pages();
  const page = pages[pages.length - 1];

  console.log("\n=== JOB DESCRIPTION EXTRACTOR ===");
  console.log("Page:", await page.title());

  // Close Easy Apply modal if it is open.
  // We only close it if a visible dismiss button exists.
  const dismiss = page.getByRole(
    "button",
    { name: /dismiss/i }
  );

  for (let i = 0; i < await dismiss.count(); i++) {
    const button = dismiss.nth(i);

    if (
      await button.isVisible().catch(() => false)
    ) {
      console.log("Easy Apply/modal appears open.");
      console.log(
        "Please close it manually if the JD is hidden."
      );
      break;
    }
  }

  // ------------------------------------------------
  // TITLE
  // ------------------------------------------------

  let jobTitle = "";

  const h1s = page.locator("h1");

  for (let i = 0; i < await h1s.count(); i++) {

    const h1 = h1s.nth(i);

    if (
      await h1.isVisible().catch(() => false)
    ) {
      const text =
        (await h1.innerText().catch(() => "")).trim();

      if (text) {
        jobTitle = text;
        break;
      }
    }
  }

  // Page title is a useful fallback.
  if (!jobTitle) {
    const pageTitle = await page.title();

    jobTitle =
      pageTitle.split("|")[0].trim();
  }

  // ------------------------------------------------
  // COMPANY
  // ------------------------------------------------

  let company = "";

  const companySelectors = [
    ".job-details-jobs-unified-top-card__company-name",
    ".jobs-unified-top-card__company-name",
    '[class*="top-card"] a'
  ];

  for (const selector of companySelectors) {

    const candidates = page.locator(selector);

    for (
      let i = 0;
      i < await candidates.count();
      i++
    ) {

      const el = candidates.nth(i);

      if (
        await el.isVisible().catch(() => false)
      ) {

        const text =
          (await el.innerText()
            .catch(() => "")).trim();

        if (text) {
          company = text;
          break;
        }
      }
    }

    if (company) break;
  }

  // Company fallback from browser title:
  // "Role | Company | LinkedIn"
  if (!company) {

    const parts =
      (await page.title())
        .split("|")
        .map(x => x.trim());

    if (parts.length >= 2) {
      company = parts[1];
    }
  }

  // ------------------------------------------------
  // TRY KNOWN JD CONTAINERS FIRST
  // ------------------------------------------------

  let description = "";

  const jdSelectors = [
    "#job-details",
    ".jobs-description-content__text",
    ".jobs-box__html-content",
    '[class*="jobs-description"]'
  ];

  for (const selector of jdSelectors) {

    const candidates =
      page.locator(selector);

    for (
      let i = 0;
      i < await candidates.count();
      i++
    ) {

      const el = candidates.nth(i);

      if (
        !(await el.isVisible()
          .catch(() => false))
      ) {
        continue;
      }

      const text =
        (await el.innerText()
          .catch(() => "")).trim();

      if (
        text.length > description.length
      ) {
        description = text;
      }
    }
  }

  // ------------------------------------------------
  // FALLBACK: FIND "ABOUT THE JOB"
  // ------------------------------------------------

  if (description.length < 100) {

    console.log(
      "Standard JD container not found."
    );

    console.log(
      'Trying visible "About the job" section...'
    );

    const bodyText =
      await page.locator("body")
        .innerText()
        .catch(() => "");

    const lower =
      bodyText.toLowerCase();

    const marker =
      lower.indexOf("about the job");

    if (marker !== -1) {

      let extracted =
        bodyText.slice(marker);

      // Remove common content that appears
      // after the job description.
      const endMarkers = [
        "\nAbout the company",
        "\nSet alert for similar jobs",
        "\nPeople also viewed",
        "\nSimilar jobs"
      ];

      for (const endMarker of endMarkers) {

        const pos =
          extracted
            .toLowerCase()
            .indexOf(
              endMarker.toLowerCase(),
              20
            );

        if (pos !== -1) {
          extracted =
            extracted.slice(0, pos);
        }
      }

      description = extracted.trim();
    }
  }

  // ------------------------------------------------
  // VALIDATION
  // ------------------------------------------------

  if (description.length < 100) {

    console.log(
      "\nCould not safely isolate the JD."
    );

    console.log(
      "Make sure the LinkedIn job page is visible"
    );

    console.log(
      "and the Easy Apply popup is closed."
    );

    console.log(
      "\nSTOPPED - JOB DESCRIPTION NOT SAVED"
    );

    process.exit(1);
  }

  // ------------------------------------------------
  // CLEAN JD
  // ------------------------------------------------

  description = description
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // ------------------------------------------------
  // SAVE
  // ------------------------------------------------

  const job = {
    title: jobTitle || "Unknown",
    company: company || "Unknown",
    url: page.url(),
    description,
    extractedAt:
      new Date().toISOString()
  };

  fs.writeFileSync(
    "current_job.json",
    JSON.stringify(job, null, 2)
  );

  console.log("\n=== EXTRACTED ===");
  console.log("Title:", job.title);
  console.log("Company:", job.company);
  console.log(
    "JD characters:",
    description.length
  );

  console.log(
    "\nJD PREVIEW:"
  );

  console.log(
    description.slice(0, 500)
  );

  console.log(
    "\nSAVED: current_job.json"
  );

  process.exit(0);

})().catch(error => {

  console.error("\nEXTRACTION ERROR:");
  console.error(error);

  process.exit(1);

});