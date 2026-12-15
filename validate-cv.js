const fs = require("fs");

console.log("\n=== CV SAFETY VALIDATOR ===\n");

const MASTER_FILE = "master_cv.txt";
const TAILORED_FILE = "tailored_cv.json";

function fail(message) {
  console.error("❌ FAIL:", message);
  process.exit(1);
}

function pass(message) {
  console.log("✅", message);
}

// --------------------------------------------------
// 1. Required files
// --------------------------------------------------

if (!fs.existsSync(MASTER_FILE)) {
  fail("master_cv.txt not found.");
}

if (!fs.existsSync(TAILORED_FILE)) {
  fail("tailored_cv.json not found.");
}

const master = fs.readFileSync(MASTER_FILE, "utf8");
let cv;

try {
  cv = JSON.parse(fs.readFileSync(TAILORED_FILE, "utf8"));
} catch {
  fail("tailored_cv.json is not valid JSON.");
}

pass("Required files found");

// --------------------------------------------------
// 2. Required structure
// --------------------------------------------------

if (!cv.profile || !cv.headline) {
  fail("Headline or profile missing.");
}

if (!Array.isArray(cv.experience) || !cv.experience.length) {
  fail("Experience section missing.");
}

if (!Array.isArray(cv.education) || !cv.education.length) {
  fail("Education section missing.");
}

if (!Array.isArray(cv.certifications)) {
  fail("Certifications section missing.");
}

if (!Array.isArray(cv.projects)) {
  fail("GitHub Projects section missing. Master CV projects must never be dropped.");
}

if (!cv.projects.length) {
  fail("GitHub Projects section is empty.");
}

pass("CV structure valid");

// --------------------------------------------------
// 3. Locked-field validation
// --------------------------------------------------

const lockedValues = [];

for (const item of cv.experience) {
  lockedValues.push(
    ["Company", item.company],
    ["Job title", item.title],
    ["Employment dates", item.dates]
  );
}

for (const item of cv.education) {
  lockedValues.push(
    ["Education degree", item.degree],
    ["Education institution", item.institution],
    ["Education dates", item.dates]
  );
}

for (const certification of cv.certifications) {
  lockedValues.push(["Certification", certification]);
}

const lockedFailures = [];

for (const [type, value] of lockedValues) {
  const normalize = text =>
  String(text)
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

if (!value || !normalize(master).includes(normalize(value))) {
    lockedFailures.push(`${type}: ${value}`);
  }
}

if (lockedFailures.length) {
  console.error("\nLOCKED FIELD MISMATCHES:");

  for (const item of lockedFailures) {
    console.error("-", item);
  }

  fail("One or more locked fields were changed or are unsupported.");
}

pass("Companies, titles and employment dates verified");
pass("Education verified against master CV");
pass("Certifications verified against master CV");

// --------------------------------------------------
// 3A. Master CV completeness gate
// --------------------------------------------------

const requiredEmployers = [
  "Junglee Games",
  "Amadeus (Outpayce)",
  "SpiceJet Airlines (SpiceTech)",
  "Bare Anatomy (Onesto Labs)",
  "ezkarma (formerly Zenten)",
  "Pandora IT Solutions"
];

const tailoredExperienceText = JSON.stringify(cv.experience).toLowerCase();
const missingEmployers = requiredEmployers.filter(name =>
  !master.toLowerCase().includes(name.toLowerCase()) ||
  !tailoredExperienceText.includes(name.toLowerCase())
);
if (missingEmployers.length) {
  fail("Master experience coverage incomplete. Missing employers: " + missingEmployers.join(", "));
}

const minimumBullets = {
  "Junglee Games": 8,
  "Amadeus (Outpayce)": 1,
  "SpiceJet Airlines (SpiceTech)": 3,
  "Bare Anatomy (Onesto Labs)": 1,
  "ezkarma (formerly Zenten)": 1,
  "Pandora IT Solutions": 1
};
for (const [employer, minimum] of Object.entries(minimumBullets)) {
  const role = cv.experience.find(item =>
    String(item.company || "").toLowerCase() === employer.toLowerCase()
  );
  if (!role || !Array.isArray(role.bullets) || role.bullets.length < minimum) {
    fail(`Experience content for ${employer} is incomplete: expected at least ${minimum} source bullets.`);
  }
}

const requiredProjects = [
  "Relevant Job Finder",
  "Data Extraction & Analytics",
  "Form Filler Bots"
];
const projectText = JSON.stringify(cv.projects).toLowerCase();
const missingProjects = requiredProjects.filter(name =>
  !master.toLowerCase().includes(name.toLowerCase()) ||
  !projectText.includes(name.toLowerCase())
);
if (missingProjects.length) {
  fail("GitHub Projects coverage incomplete. Missing: " + missingProjects.join(", "));
}

const requiredEducation = [
  "Masters with Specialisation in Global Management",
  "B.Tech, Computer Science"
];
const educationText = JSON.stringify(cv.education).toLowerCase();
const missingEducation = requiredEducation.filter(item =>
  master.toLowerCase().includes(item.toLowerCase()) &&
  !educationText.includes(item.toLowerCase())
);
if (missingEducation.length) {
  fail("Master education omitted: " + missingEducation.join(", "));
}

const requiredCertifications = [
  "Duke University Product Management",
  "Google Analytics",
  "Google Digital Marketing",
  "Six Sigma Yellow Belt"
];
const certificationText = JSON.stringify(cv.certifications).toLowerCase();
const missingCertifications = requiredCertifications.filter(name =>
  master.toLowerCase().includes(name.toLowerCase()) &&
  !certificationText.includes(name.toLowerCase())
);
if (missingCertifications.length) {
  fail("Master certifications omitted: " + missingCertifications.join(", "));
}

if (!String(cv.github || "").includes("github.com/apurvasing")) {
  fail("GitHub profile link missing from tailored CV.");
}

pass("All six master employers retained");
pass("All three GitHub projects retained");
pass("All master education entries retained");
pass("All master certifications retained");
pass("GitHub profile link retained");

// --------------------------------------------------
// 4. Candidate-facing text
// --------------------------------------------------

const candidateFacing = {
  headline: cv.headline,
  profile: cv.profile,
  coreSkills: cv.coreSkills || [],
  experience: cv.experience,
  education: cv.education,
  certifications: cv.certifications,
  projects: cv.projects,
  github: cv.github
};

const candidateText = JSON.stringify(candidateFacing).toLowerCase();

// --------------------------------------------------
// 5. Prohibited internal/AI disclosure text
// --------------------------------------------------

const prohibitedPatterns = [
  "ai generated",
  "ai-generated",
  "generated by ai",
  "generated by gpt",
  "chatgpt",
  "llm-generated",
  "ats score",
  "ats alignment",
  "hallucination audit",
  "unsupported requirements",
  "tailoring notes",
  "language model",
  "model name"
];

const prohibitedFound = prohibitedPatterns.filter(term =>
  candidateText.includes(term)
);

if (prohibitedFound.length) {
  console.error("\nPROHIBITED CANDIDATE-FACING TEXT:");

  for (const item of prohibitedFound) {
    console.error("-", item);
  }

  fail("Internal AI/ATS information leaked into candidate-facing CV.");
}

pass("No prohibited AI-generation/internal audit text detected");

// --------------------------------------------------
// 6. Numerical claim safety check
// --------------------------------------------------

function extractNumbers(text) {
  return text.match(
    /(?:₹|inr|\$)?\s*\d+(?:\.\d+)?(?:\s*(?:cr|crore|m|million|k|%|\+))?/gi
  ) || [];
}

const masterNumbers = extractNumbers(master.toLowerCase())
  .map(x => x.replace(/\s+/g, ""));

const candidateNumbers = extractNumbers(candidateText)
  .map(x => x.replace(/\s+/g, ""));

const unsupportedNumbers = [...new Set(candidateNumbers)].filter(number =>
  !masterNumbers.includes(number)
);

if (unsupportedNumbers.length) {
  console.error("\nNUMERICAL CLAIMS NOT FOUND VERBATIM IN MASTER CV:");

  for (const number of unsupportedNumbers) {
    console.error("-", number);
  }

  fail("Potential unsupported numerical claims detected.");
}

pass("Numerical claims verified against master CV");

// --------------------------------------------------
// 7. ATS information
// --------------------------------------------------

const score = Number(cv.atsAlignmentScore);

console.log("\n=== ATS AUDIT ===");

if (Number.isFinite(score)) {
  console.log("Internal ATS alignment:", score + "%");

  if (score > 90) {
    console.log("✅ ATS TARGET ACHIEVED (>90%)");
  } else {
    console.log("⚠️ ATS TARGET NOT ACHIEVED (>90%)");
    console.log("This does NOT authorize fabrication.");
  }
} else {
  console.log("⚠️ No valid ATS score returned.");
}

if (Array.isArray(cv.atsGapAnalysis) && cv.atsGapAnalysis.length) {
  console.log("\nATS gaps:");

  for (const gap of cv.atsGapAnalysis) {
    console.log("-", gap);
  }
}

// --------------------------------------------------
// 8. Unsupported requirements
// --------------------------------------------------

if (
  Array.isArray(cv.unsupportedJDRequirements) &&
  cv.unsupportedJDRequirements.length
) {
  console.log("\nUnsupported JD requirements:");

  for (const requirement of cv.unsupportedJDRequirements) {
    console.log("-", requirement);
  }
}

// --------------------------------------------------
// 9. Final result
// --------------------------------------------------

console.log("\n================================");
console.log("CV VALIDATION: PASS");
console.log("================================");

console.log("\nSafe to proceed to PDF generation.");
console.log("ATS/audit information must remain internal.");