# agentic-software-factory

An agentic SDLC factory on GitHub primitives:
issues are triaged and grilled into specs, a human approves the spec, the spec
is split into dependent sub-issues, the Copilot cloud agent implements them on
a per-spec branch and a risk gate merges small changes on its own while
sending risky ones and every finished feature to a human. Copilot code review
checks each finished feature against the standards and the spec, the agent
fixes what it finds, and risky PRs come with a one-click Codespace running the change.

## Start here

In an organization that runs this repository as its factory hub, ask for a
repository with a form; an approver labels it and a GitHub App creates it, set
up ([getting started](docs/getting-started.md)):

- [New factory project](../../issues/new?template=factory-new-project.yml)
- [Update factory projects](../../issues/new?template=factory-update-project.yml)

Setting up the hub, once per organization: [docs/hub.md](docs/hub.md).

Created this repository from the template? Make it yours:

1. Open the repository in the GitHub Copilot app.
2. Ask "open the factory cockpit".
3. Work through its Foundations tab from **Start here**: Run setup connects the
   repository (you need admin rights, and the agent token at hand), then start
   from the todo sample or your own code.
4. Replace this README with your project's own.

From a terminal instead: `scripts/new-project.sh you/my-app [--stack node | --sample todo]`
in a clone of the factory creates the repository and runs setup in one go.

## Read more

- How the factory works: [overview](docs/how-it-works.md), then the [deep dive](docs/deep-dive.md)
- Setup, settings, gates and risk policy: [operator reference](docs/factory.md)
- The cockpit canvas: [.github/extensions/factory-cockpit/README.md](.github/extensions/factory-cockpit/README.md)
- Try it: the [todo sample](.github/factory/samples/todo/README.md), an app and 18 issues for an empty repository
- Working on the factory itself: [.github/instructions/factory.instructions.md](.github/instructions/factory.instructions.md)
- Skills: [.github/skills/README.md](.github/skills/README.md) (from mattpocock/skills, MIT)

## What is the factory

This repository is the factory, not an app, and a template. A project gets the
factory's `.github/`, `.devcontainer/`, `scripts/` and `docs/`; its own rule
files (`CONSTITUTION.md`, `AGENTS.md`, ...) come from the cockpit's Foundations
tab.
