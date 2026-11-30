// Map codebase's stack detection: which preset fits the repo, the shape that
// preset recommends, and whether there is any code to map at all.
// Pure: callers pass the tracked file list and a `read(path)` for file text.

// Shape names are those proposed in the preset catalogue spec (#88).
export const SHAPES = {
  node: "api-static-frontend",
  "node-typescript": "api-static-frontend",
  dotnet: "api-application-domain",
  "java-spring-boot": "controller-service-repository",
  python: "api-services-domain",
  go: "cmd-internal",
  rust: "binary-over-library",
};

const FACTORY_LAYER = /^(\.github|\.devcontainer|scripts|docs)\//;

export function repoHasCode(files) {
  return files.some((f) => !FACTORY_LAYER.test(f) && !/^[^/]+\.md$/i.test(f));
}

export function detectPreset(files, read = () => "") {
  files = files.filter((f) => !FACTORY_LAYER.test(f));
  const matching = (re) => files.filter((f) => re.test(f));
  const springBoot = (f) => /spring(framework)?[-.]boot/i.test(read(f) || "");
  const preset = (() => {
    if (matching(/(?:^|\/)Cargo\.toml$/).length) return "rust";
    if (matching(/(?:^|\/)go\.mod$/).length) return "go";
    if (matching(/\.(csproj|sln)$/).length) return "dotnet";
    if (matching(/(?:^|\/)(pom\.xml|build\.gradle.*)$/).some(springBoot)) return "java-spring-boot";
    if (matching(/(?:^|\/)(pyproject\.toml|requirements.*\.txt|setup\.py)$/).length) return "python";
    let node = false;
    for (const path of matching(/(?:^|\/)package\.json$/)) {
      const contents = read(path);
      let pkg;
      try {
        pkg = JSON.parse(contents);
      } catch {
        continue;
      }
      if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) continue;
      if (files.includes(path.replace(/package\.json$/, "tsconfig.json"))) return "node-typescript";
      if (!pkg.dependencies && !pkg.devDependencies) node = true;
    }
    return node ? "node" : null;
  })();
  return { preset, shape: preset ? SHAPES[preset] : null };
}

export const RULE_FILES = ["ARCHITECTURE.md", "CODING_STANDARDS.md", "GLOSSARY.md"];

// The Map codebase prompt. detected is { preset, shape } from detectPreset;
// existing is the file names the repo already has. Nothing here runs anything:
// the agent does the work, and asks first.
export function mapCodebasePrompt(repo, { preset, shape } = {}, existing = []) {
  const redo = RULE_FILES.every((f) => existing.includes(f));
  return [
    `${redo ? "Redo" : "Run"} Map codebase for ${repo} with the map-codebase skill at .github/skills/map-codebase/SKILL.md (read it first).`,
    preset ? `Detected preset: ${preset}. Detected shape: ${shape}. Confirm both with me.` : "Detected preset and shape: none, ask me.",
    redo
      ? `${RULE_FILES.join(", ")} already exist: update them in place, keeping this repo's own decisions. Do not rewrite them.`
      : `${RULE_FILES.join(", ")} do not all exist yet: draft the missing ones.`,
    "Use the ask_user tool for every open item, one question at a time.",
    "Open one pull request with the files, with a body written with the pr skill. Ask me before every push.",
  ].join("\n");
}
