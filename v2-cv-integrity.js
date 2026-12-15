'use strict';

const PROJECT_NAMES = [
  "Relevant Job Finder",
  "Data Extraction & Analytics",
  "Form Filler Bots"
];

function normalize(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function extractMasterProjects(masterCV) {
  if (typeof masterCV !== "string" || masterCV.trim().length < 500) {
    throw new Error("Master CV is missing or incomplete; refusing to infer project content.");
  }
  const lines = masterCV.split(/\r?\n/).map(line => line.trim());
  const sectionStart = lines.findIndex(line => normalize(line) === "github projects");
  if (sectionStart < 0) {
    throw new Error("GitHub Projects section is missing from master_cv.txt. Restore the complete approved master CV export; no project fallback is permitted.");
  }
  const projects = PROJECT_NAMES.map(name => {
    const start = lines.findIndex((line, index) => index > sectionStart && normalize(line) === normalize(name));
    if (start < 0) throw new Error("Master CV project is missing: " + name);
    const nextProject = lines.findIndex((line, index) =>
      index > start && PROJECT_NAMES.some(candidate => normalize(candidate) === normalize(line))
    );
    const sectionEnd = lines.findIndex((line, index) =>
      index > start && /^(development|github):/i.test(line)
    );
    const ends = [nextProject, sectionEnd].filter(index => index > start);
    const end = ends.length ? Math.min(...ends) : lines.length;
    const description = lines.slice(start + 1, end).filter(Boolean).join(" ").trim();
    if (!description) throw new Error("Master CV project description missing: " + name);
    return { name, description };
  });
  return projects;
}

module.exports = { PROJECT_NAMES, extractMasterProjects };
