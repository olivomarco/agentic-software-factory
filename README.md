# agentic-software-factory

Dummy todo app used to exercise an advanced agentic SDLC factory on GitHub primitives:
issues are triaged and grilled into specs, a human approves the spec, the spec
is split into dependent sub-issues, the Copilot cloud agent implements them on
a per-spec branch and a risk gate merges small changes on its own while
sending risky ones and every finished feature to a human. Copilot code review
checks each finished feature against the standards and the spec, the agent
fixes what it finds, and risky PRs come with a one-click Codespace running the change.

[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/olivomarco/agentic-software-factory?quickstart=1)

- How the factory works: [overview](docs/how-it-works.md), then the [deep dive](docs/deep-dive.md)
- Setup, settings, gates and risk policy: [operator reference](docs/factory.md)
- Copilot CLI cockpit canvas: [.github/extensions/factory-cockpit/README.md](.github/extensions/factory-cockpit/README.md)
- Contributor and agent instructions: [AGENTS.md](AGENTS.md), [CONSTITUTION.md](CONSTITUTION.md), [ARCHITECTURE.md](ARCHITECTURE.md), [CODING_STANDARDS.md](CODING_STANDARDS.md)
- Skills: [.github/skills/README.md](.github/skills/README.md) (from mattpocock/skills, MIT)
