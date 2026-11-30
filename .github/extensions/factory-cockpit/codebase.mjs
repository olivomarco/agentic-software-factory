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
  const root = (name) => files.includes(name);
  const rootMatch = (re) => files.some((f) => re.test(f));
  const springBoot = (f) => /spring(framework)?[-.]boot/i.test(read(f) || "");
  const preset = (() => {
    if (root("Cargo.toml")) return "rust";
    if (root("go.mod")) return "go";
    if (files.some((f) => /\.(csproj|sln)$/.test(f))) return "dotnet";
    if (files.filter((f) => /^(pom\.xml|build\.gradle.*)$/.test(f)).some(springBoot)) return "java-spring-boot";
    if (rootMatch(/^(pyproject\.toml|requirements.*\.txt|setup\.py)$/)) return "python";
    if (root("package.json")) {
      if (root("tsconfig.json")) return "node-typescript";
      let pkg = {};
      try { pkg = JSON.parse(read("package.json")); } catch {}
      if (!pkg.dependencies && !pkg.devDependencies) return "node";
    }
    return null;
  })();
  return { preset, shape: preset ? SHAPES[preset] : null };
}
