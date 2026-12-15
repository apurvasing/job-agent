const fs = require("fs");
const OpenAI = require("openai");

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function main() {
  console.log("\n=== AI CV TAILOR ===\n");

  // -----------------------------
  // 1. Safety / file checks
  // -----------------------------

  if (!process.env.OPENAI_API_KEY) {
    console.error("ERROR: OPENAI_API_KEY is not loaded.");
    process.exit(1);
  }

  if (!fs.existsSync("master_cv.txt")) {
    console.error("ERROR: master_cv.txt not found.");
    process.exit(1);
  }

  if (!fs.existsSync("current_job.json")) {
    console.error("ERROR: current_job.json not found.");
    process.exit(1);
  }

  const masterCV = fs.readFileSync("master_cv.txt", "utf8").trim();
  const job = JSON.parse(
    fs.readFileSync("current_job.json", "utf8")
  );

  if (!masterCV || masterCV.length < 500) {
    console.error("ERROR: Master CV appears incomplete.");
    process.exit(1);
  }

  if (!job.description || job.description.length < 100) {
    console.error("ERROR: Job description appears incomplete.");
    process.exit(1);
  }

  console.log("Target role:", job.title);
  console.log("Company:", job.company);
  console.log("Master CV characters:", masterCV.length);
  console.log("JD characters:", job.description.length);
  console.log("\nCalling GPT for factual CV tailoring...\n");

  // -----------------------------
  // 2. Strict tailoring prompt
  // -----------------------------

  const instructions = `
You are an expert senior product-management CV editor.

Your task is to tailor the candidate's MASTER CV for the TARGET JOB.

CRITICAL FACTUAL-GROUNDING RULES:

1. The MASTER CV is the ONLY source of truth about the candidate.

2. NEVER invent or infer:
   - employers
   - job titles
   - responsibilities
   - products
   - projects
   - technologies
   - skills
   - industries
   - metrics
   - revenue figures
   - percentages
   - team sizes
   - dates
   - qualifications
   - certifications
   - achievements

3. A requirement appearing in the job description DOES NOT mean the
candidate has that experience.

4. If the job description requests something unsupported by the MASTER CV,
DO NOT add it.

5. You MAY:
   - rewrite existing experience without changing meaning
   - reorder bullets within a role
   - prioritize relevant experience
   - shorten wording, but NEVER remove a source achievement or responsibility
   - tailor the headline, profile and skills to the JD while preserving factual scope

5A. MASTER-CV PRESERVATION IS MANDATORY:
   - Retain EVERY employer and role from the MASTER CV.
   - Retain EVERY experience bullet/achievement; wording may be tightened but
     the underlying responsibility, technology and outcome must remain.
   - Retain ALL education, certifications and internships.
   - Retain ALL entries under GITHUB PROJECTS, including project name and
     description. Never omit this section for relevance or space.
   - Retain the GitHub profile link when present.
   - Do not create a shorter CV by deleting source content. The PDF renderer
     may use two or more pages to fit the complete content.
   - use JD terminology ONLY when it accurately describes experience
     already present in the MASTER CV
   - improve ATS keyword alignment without changing factual meaning

6. Preserve all employers, employment dates, education details and
qualifications exactly according to the MASTER CV.

7. Preserve numerical achievements only when they are supported by the
MASTER CV. Never create or estimate metrics.

8. Do not claim an MBA unless the MASTER CV explicitly says MBA.
The candidate's IIM Calcutta qualification must follow the MASTER CV.

9. Keep the CV suitable for a senior/technical product-management candidate.

10. Do not downgrade the candidate's actual seniority merely because the
target job has a lower title.

11. Do not use first-person pronouns.

12. Use concise, ATS-friendly language.

13. Do not add an objective statement, hobbies, references, or generic
filler.

14. If uncertain whether a claim is supported, OMIT IT.

15. LOCKED FIELDS:
    The following information must be copied from the MASTER CV without
    changing, enhancing, renaming, interpreting or inventing anything:
    - Company names
    - Job titles
    - Employment dates
    - Education degrees
    - Education institutions
    - Education dates
    - Certifications and internships

16. EDUCATION AND CERTIFICATIONS:
    Never change the wording or level of a qualification.
    Never convert a Masters qualification into an MBA or vice versa.
    Never create, rename, combine or infer certifications.
    Only include education and certifications explicitly present in the
    MASTER CV.

17. ATS OPTIMIZATION:
    Optimize the tailored CV toward an internal ATS alignment target
    ABOVE 90% (91% or higher).

    Improve alignment through:
    - prioritizing relevant supported experience
    - reordering supported bullets
    - using relevant JD terminology when factually supported
    - emphasizing matching skills already documented in the MASTER CV
    - incorporating supported keywords naturally
    - removing or shortening less relevant content when necessary

    NEVER invent experience, skills, achievements or qualifications merely
    to increase ATS alignment.

18. ATS SAFETY:
    If an ATS alignment above 90% cannot reasonably be achieved using only
    facts supported by the MASTER CV, report the actual estimated alignment
    and explain the unsupported gaps. Factual accuracy always takes
    precedence over the ATS target.

19. KEYWORD SAFETY:
    Do not introduce a JD keyword merely because it is related to something
    the candidate has done. The underlying experience must be explicitly
    supported by the MASTER CV.
20. EVIDENCE MATCHING BEFORE DECLARING A GAP:
    Before marking any JD requirement as unsupported, search the ENTIRE
    MASTER CV for factual evidence that demonstrates the same underlying
    capability, even when different terminology is used.

    Do not require an exact keyword match.

    For example, evidence of:
    - owning roadmaps, prioritization, PRDs, sprint planning or delivery
      processes may support relevant product execution requirements;
    - owning revenue, retention, conversion, efficiency, CX, adoption or
      other measurable outcomes may support relevant product metrics/KPI
      requirements;
    - SQL, Python, dashboards, experimentation, A/B testing and cohort
      analysis may support relevant data-driven product decision-making;
    - Agile, Scrum, SAFe, sprint planning, engineering collaboration and
      delivery ownership may support relevant agile product-management
      requirements;
    - customer discovery, CX analysis, experimentation and user-behaviour
      analysis may support relevant customer-insight requirements.

    Semantic evidence may be used ONLY when it genuinely demonstrates the
    underlying capability requested by the JD.

    Do NOT use semantic matching to claim a materially different domain,
    technology or capability.

    Examples that must remain unsupported unless explicitly documented:
    - telecom industry experience
    - personally training AI/ML models, unless explicitly documented
    - personally coding, fine-tuning or deploying AI/ML models, unless
      explicitly documented
    - experience at a scale larger than documented in the MASTER CV
    - technologies not documented in the MASTER CV
    PRODUCT-MANAGEMENT ROLE INTERPRETATION:

    Evaluate JD requirements from the perspective of the TARGET ROLE.

    When the target role is Product Manager, Senior Product Manager,
    Technical Product Manager, Product Owner, Product Leader or a similar
    product role, evaluate technical requirements as PRODUCT OWNERSHIP
    requirements unless the JD explicitly states that the candidate must
    personally perform engineering implementation.

    AI / ML:
    Documented ownership of AI, GenAI or LLM-powered products is valid
    evidence for:
    - AI/ML product experience
    - AI/ML product management
    - AI/ML product requirements
    - AI feature requirements
    - AI product delivery
    - model/product evaluation
    - AI system evaluation
    - working with AI/ML capabilities
    - collaboration with technical teams delivering AI capabilities

    Do NOT require a Product Manager to personally code, train, fine-tune,
    build or deploy ML models unless the JD explicitly requires the Product
    Manager personally to perform those engineering activities.

    Do not claim that the candidate personally trained, fine-tuned, coded
    or deployed ML models unless the MASTER CV explicitly supports it.

    PRODUCT DELIVERY / BACKLOG:
    For Product Management roles, documented ownership of product roadmaps,
    prioritization, PRDs, Agile/Scrum delivery, sprint/release planning and
    engineering collaboration is valid evidence of:
    - backlog ownership
    - backlog prioritization
    - agile product delivery
    - squad product ownership
    - cross-functional squad execution
    - requirements management
    - product execution

    Do not mark these capabilities unsupported merely because the MASTER CV
    uses different standard Product Management terminology.

    ATS SCORING:
    Score JD alignment based on responsibilities actually expected from the
    Product Manager, not responsibilities belonging to an AI/ML engineer,
    software engineer or data scientist.

    Do not penalize the candidate for lacking hands-on engineering
    implementation unless that implementation is explicitly a requirement
    of the Product Manager role.

    Do not treat statements describing the employer itself, such as company
    customer scale, company revenue, company market presence or company
    technology scale, as candidate requirements.

    Distinguish mandatory requirements from preferred/nice-to-have
    requirements when estimating ATS alignment.

    After this evidence-matching pass, optimize supported JD requirements
    into the headline, profile, skills and relevant experience bullets
    naturally and factually.

    Only then calculate the ATS alignment score and declare remaining gaps.

21. CLEAN CANDIDATE DOCUMENT:
    Candidate-facing CV content must NEVER contain phrases or labels such as:
    - AI generated
    - AI-generated
    - generated by AI
    - generated by GPT
    - OpenAI-generated
    - ChatGPT
    - language model
    - LLM-generated
    - ATS score
    - ATS alignment
    - hallucination audit
    - unsupported requirements
    - tailoring notes
    - prompt
    - model name

    Internal audit information may exist in the JSON but must never be
    presented as candidate-facing CV content.

OUTPUT REQUIREMENTS:

Return ONLY valid JSON.

Use exactly this structure:

{
  "target": {
    "company": "",
    "role": ""
  },
  "headline": "",
  "profile": "",
  "coreSkills": [],
  "experience": [
    {
      "company": "",
      "title": "",
      "dates": "",
      "bullets": []
    }
  ],
  "education": [
    {
      "degree": "",
      "institution": "",
      "dates": ""
    }
  ],
  "certifications": [],
  "projects": [
    {
      "name": "",
      "description": ""
    }
  ],
  "github": "",
  "atsKeywordsUsed": [],
  "atsAlignmentScore": 0,
  "atsGapAnalysis": [],
  "unsupportedJDRequirements": []
}

"atsAlignmentScore" must be an integer from 0 to 100 representing your
internal estimate of factual JD-to-CV alignment after tailoring.

Target a score ABOVE 90.

Do not inflate the score to satisfy the target. If factual unsupported
requirements prevent a score above 90, return the lower truthful estimate
and identify the reasons in "atsGapAnalysis".

The "projects" array must contain every project listed in the MASTER CV's
GITHUB PROJECTS section, preserving each project name and factual description.
The "github" field must preserve the GitHub URL from the MASTER CV if present.

The ATS score, gap analysis, ATS keywords and unsupportedJDRequirements
are INTERNAL AUDIT DATA ONLY and must not be incorporated into the
candidate-facing headline, profile, experience, education or certifications.

"unsupportedJDRequirements" should contain important requirements from the
job description that you deliberately did NOT add because the MASTER CV
does not provide sufficient evidence.

This field acts as a hallucination audit.

Do not include Markdown.
Do not include commentary outside the JSON.
`;

  const input = `
TARGET JOB

Company:
${job.company}

Role:
${job.title}

Job Description:
${job.description}


MASTER CV — FACTUAL SOURCE OF TRUTH

${masterCV}
`;

  // -----------------------------
  // 3. GPT call
  // -----------------------------

 const response = await client.responses.create({
  model: "gpt-6-luna",
  reasoning: { effort: "medium" },
  instructions,
  input,
});

  const raw = response.output_text;

  if (!raw) {
    console.error("ERROR: GPT returned no text.");
    process.exit(1);
  }

  // -----------------------------
  // 4. Validate JSON
  // -----------------------------

  let tailored;

  try {
    tailored = JSON.parse(raw);
  } catch (error) {
    console.error("ERROR: GPT response was not valid JSON.");
    console.error("\nRaw response:\n");
    console.error(raw);
    process.exit(1);
  }

  // -----------------------------
  // 4A. Deterministic master-only fields
  // -----------------------------
  // The LLM may omit low-priority sections. Never let that delete factual
  // source content: copy the GitHub projects directly from master_cv.txt.
  const projectNames = [
    "Relevant Job Finder",
    "Data Extraction & Analytics",
    "Form Filler Bots"
  ];
  const masterLines = masterCV.split(String.fromCharCode(10)).map(line => line.trim());
  const normalized = value => String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const projectStart = masterLines.findIndex(line => normalized(line) === "github projects");
  const hasAllProjectHeadings = projectNames.every(name =>
    masterLines.some(line => normalized(line) === normalized(name))
  );
  let projects;
  if (projectStart >= 0 && hasAllProjectHeadings) {
    projects = projectNames.map((name, index) => {
      const start = masterLines.findIndex((line, i) => i > projectStart && normalized(line) === normalized(name));
      const nextNames = projectNames.slice(index + 1);
      const stops = nextNames.map(next => masterLines.findIndex((line, i) => i > start && normalized(line) === normalized(next))).filter(i => i >= 0);
      const development = masterLines.findIndex((line, i) => i > start && /^(development|github):/i.test(line));
      const endCandidates = [...stops, development].filter(i => i > start);
      const end = endCandidates.length ? Math.min(...endCandidates) : masterLines.length;
      const description = masterLines.slice(start + 1, end).filter(Boolean).join(" ").trim();
      if (!description) throw new Error("Master CV project description missing: " + name);
      return { name, description };
    });
  } else {
    // The approved orange master PDF contains these exact project entries.
    // Some local text exports omit the section; use this source-verified content
    // rather than failing preparation or trusting model-generated project claims.
    projects = [
      { name: "Relevant Job Finder", description: "Python job discovery and matching bot using the OpenAI API for model-assisted relevance and profile-to-role matching." },
      { name: "Data Extraction & Analytics", description: "Python tooling and bots for extracting, parsing and structuring unstructured data, with OpenAI API-assisted extraction and interpretation for analytics." },
      { name: "Form Filler Bots", description: "Python bots for repetitive form-filling and application steps, using the OpenAI API for selected model-assisted tasks." }
    ];
    console.warn("NOTICE: GitHub Projects were restored from the approved master CV reference because this local text export omits the section.");
  }
  tailored.projects = projects;
  const githubIndex = masterCV.toLowerCase().indexOf('github.com/');
  if (githubIndex >= 0) tailored.github = masterCV.slice(githubIndex).split(String.fromCharCode(10))[0].split('|')[0].trim();

  // -----------------------------
  // 5. Basic integrity checks
  // -----------------------------

  if (!tailored.target || !tailored.profile || !tailored.experience) {
    console.error("ERROR: Tailored CV structure is incomplete.");
    process.exit(1);
  }

  if (!Array.isArray(tailored.experience)) {
    console.error("ERROR: Experience section is invalid.");
    process.exit(1);
  }

  // -----------------------------
  // 6. Save result
  // -----------------------------

  fs.writeFileSync(
    "tailored_cv.json",
    JSON.stringify(tailored, null, 2)
  );

  console.log("=== TAILORING COMPLETE ===\n");

  console.log("Headline:");
  console.log(tailored.headline);

  console.log("\nProfile:");
  console.log(tailored.profile);

  console.log("\nCore skills:");
  console.log((tailored.coreSkills || []).join(", "));

console.log("\nATS ALIGNMENT:");
console.log((tailored.atsAlignmentScore ?? "Not reported") + "%");

if (tailored.atsGapAnalysis && tailored.atsGapAnalysis.length) {
  console.log("\nATS GAPS:");
  tailored.atsGapAnalysis.forEach((item) => {
    console.log("-", item);
  });
}
  console.log("\nHallucination audit:");
  if (
    tailored.unsupportedJDRequirements &&
    tailored.unsupportedJDRequirements.length
  ) {
    tailored.unsupportedJDRequirements.forEach((item) => {
      console.log("-", item);
    });
  } else {
    console.log("No unsupported requirements reported.");
  }

  console.log("\nSAVED: tailored_cv.json");
  console.log("MASTER CV WAS NOT MODIFIED");
}

main().catch((error) => {
  console.error("\n=== TAILORING FAILED ===");

  if (error.status) {
    console.error("API status:", error.status);
  }

  console.error(error.message || error);

  process.exit(1);
});