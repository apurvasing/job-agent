const fs = require("fs");
const OpenAI = require("openai");

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function main() {
  console.log("\n=== CV FACTUAL AUDITOR ===\n");

  if (!fs.existsSync("master_cv.txt")) {
    throw new Error("master_cv.txt not found");
  }

  if (!fs.existsSync("tailored_cv.json")) {
    throw new Error("tailored_cv.json not found");
  }

  const masterCV = fs.readFileSync("master_cv.txt", "utf8");

  const tailoredCV = JSON.parse(
    fs.readFileSync("tailored_cv.json", "utf8")
  );

  // IMPORTANT:
  // Only candidate-facing content is sent for factual auditing.
  // Internal ATS scores, gaps and audit metadata are intentionally excluded.
  const candidateCV = {
    headline: tailoredCV.headline,
    profile: tailoredCV.profile,
    coreSkills: tailoredCV.coreSkills,
    experience: tailoredCV.experience,
    education: tailoredCV.education,
    certifications: tailoredCV.certifications,
    projects: tailoredCV.projects,
    github: tailoredCV.github,
  };

  console.log("Auditing candidate-facing CV against master CV...\n");

  const instructions = `
You are a strict factual auditor for a job candidate's tailored CV.

The MASTER CV is the sole factual source of truth.

Your task is NOT to improve ATS score.
Your task is NOT to make the candidate sound better.
Your task is ONLY to determine whether every candidate-facing claim
in the tailored CV is factually supported by the MASTER CV.

IMPORTANT ROLE INTERPRETATION:

Evaluate claims from a Product Management perspective.

Normal semantic equivalence is allowed.

Examples:

- Roadmaps + prioritization + PRDs + Agile/Scrum delivery can support
  backlog ownership, requirements management and product execution.

- AI/GenAI/LLM product ownership can support AI/ML product management,
  AI/ML product requirements, AI feature delivery and AI product
  evaluation.

- SQL, Python, dashboards, experimentation, A/B testing and cohort
  analysis can support data-driven product management.

- Revenue, retention, conversion, adoption, CX, efficiency and other
  measurable outcomes can support product KPI/metrics ownership.

However, semantic equivalence must NOT create a materially different
capability.

For example:

- AI product management does NOT prove the candidate personally trained,
  fine-tuned, coded or deployed ML models.

- Engineering collaboration does NOT automatically prove collaboration
  with data scientists unless the MASTER CV supports that.

- General industry experience does NOT establish telecom experience.

- Customer discovery does NOT automatically establish global market scans.

- Documented scale must not be increased.

STRICT RULES:

1. Never invent facts.

2. Every employer, title, date, education item, qualification,
   certification and internship must remain supported by the MASTER CV.

3. Every numerical claim must be supported by the MASTER CV.

4. Inspect:
   - headline
   - profile
   - core skills
   - every experience bullet
   - education
   - certifications
   - every GitHub project name and description
   - GitHub profile URL

5. For each questionable claim classify it as:

   SUPPORTED
   SEMANTICALLY_SUPPORTED
   UNSUPPORTED

6. SUPPORTED means directly evidenced in the MASTER CV.

7. SEMANTICALLY_SUPPORTED means the wording is a reasonable Product
   Management interpretation of documented experience without adding
   a materially different capability.

8. UNSUPPORTED means the candidate-facing CV introduces a capability,
   responsibility, technology, industry, metric, relationship or
   achievement that the MASTER CV does not support.

9. Pay particular attention to newly introduced phrases such as:
   data science collaboration, machine learning, model training,
   model deployment, telecom, global research, team sizes,
   customer scale, technologies and methodologies.

10. Do NOT reject legitimate rewriting merely because the exact words
    differ from the MASTER CV.

11. Do NOT audit or discuss ATS scores, ATS gaps, unsupported-JD lists,
    tailoring metadata, prompts or other internal information.
    Only candidate-facing CV content is being audited.

12. Return JSON only.

Return exactly this structure:

{
  "status": "PASS",
  "supportedClaims": [],
  "semanticallySupportedClaims": [],
  "unsupportedClaims": [
    {
      "claim": "",
      "reason": "",
      "suggestedReplacement": ""
    }
  ],
  "summary": ""
}

The status must be either "PASS" or "FAIL".

PASS only when there are ZERO unsupported candidate-facing claims.

If even one unsupported candidate-facing claim exists,
status MUST be "FAIL".

For suggestedReplacement:

- provide wording that is supported by the MASTER CV, OR
- use an empty string if the unsupported wording should simply be removed.

Do not suggest a replacement that introduces another unsupported claim.
`;

  const input = `
MASTER CV:

${masterCV}

----------------------------------------

CANDIDATE-FACING TAILORED CV:

${JSON.stringify(candidateCV, null, 2)}
`;

  const response = await client.responses.create({
    model: "gpt-6-luna",
    reasoning: { effort: "medium" },
    instructions,
    input,
  });

  const raw = response.output_text.trim();

  let audit;

  try {
    audit = JSON.parse(raw);
  } catch (error) {
    console.error("Auditor did not return valid JSON.\n");
    console.error(raw);
    process.exit(1);
  }

  // Basic response structure protection
  if (
    !audit ||
    !["PASS", "FAIL"].includes(audit.status) ||
    !Array.isArray(audit.unsupportedClaims)
  ) {
    console.error(
      "Auditor returned JSON, but the audit structure is invalid."
    );
    console.error(JSON.stringify(audit, null, 2));
    process.exit(1);
  }

  // Safety override:
  // Luna cannot accidentally PASS when unsupported claims exist.
  if (audit.unsupportedClaims.length > 0) {
    audit.status = "FAIL";
  }

  fs.writeFileSync(
    "cv_audit.json",
    JSON.stringify(audit, null, 2)
  );

  console.log("=== FACTUAL AUDIT RESULT ===\n");
  console.log("Status:", audit.status);

  if (audit.unsupportedClaims.length > 0) {
    console.log("\nUnsupported claims:");

    for (const item of audit.unsupportedClaims) {
      console.log("\n- Claim:", item.claim);
      console.log("  Reason:", item.reason);

      if (item.suggestedReplacement) {
        console.log(
          "  Safe replacement:",
          item.suggestedReplacement
        );
      }
    }
  } else {
    console.log("\nNo unsupported candidate-facing claims detected.");
  }

  if (
    audit.semanticallySupportedClaims &&
    audit.semanticallySupportedClaims.length > 0
  ) {
    console.log(
      "\nSemantically supported claims:",
      audit.semanticallySupportedClaims.length
    );
  }

  if (audit.summary) {
    console.log("\nSummary:");
    console.log(audit.summary);
  }

  console.log("\nSAVED: cv_audit.json");

  if (audit.status !== "PASS") {
    console.log(
      "\n❌ FACTUAL AUDIT FAILED — DO NOT GENERATE OR UPLOAD CV"
    );
    process.exitCode = 2;
  } else {
    console.log(
      "\n✅ FACTUAL AUDIT PASSED — SAFE FOR HARD VALIDATION"
    );
  }
}

main().catch((error) => {
  console.error("\nERROR:", error.message);
  process.exit(1);
});