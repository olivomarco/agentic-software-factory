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
  const matching = (re) => files.filter((f) => re.test(f));
  const springBoot = (f) => /spring(framework)?[-.]boot/i.test(read(f) || "");
  const preset = (() => {
    if (matching(/(?:^|\/)Cargo\.toml$/).length) return "rust";
    if (matching(/(?:^|\/)go\.mod$/).length) return "go";
    if (matching(/\.(csproj|sln)$/).length) return "dotnet";
    if (matching(/(?:^|\/)(pom\.xml|build\.gradle.*)$/).some(springBoot)) return "java-spring-boot";
    if (matching(/(?:^|\/)(pyproject\.toml|requirements.*\.txt|setup\.py)$/).length) return "python";
    for (const path of matching(/(?:^|\/)package\.json$/)) {
      const contents = read(path);
      let pkg;
      try {
        pkg = JSON.parse(contents);
      } catch {
        return null;
      }
      if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) return null;
      if (files.includes(path.replace(/package\.json$/, "tsconfig.json"))) return "node-typescript";
      if (!pkg.dependencies && !pkg.devDependencies) return "node";
    }
    return null;
  })();
  return { preset, shape: preset ? SHAPES[preset] : null };
}
