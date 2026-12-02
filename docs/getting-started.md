# Getting started

Your organization runs a factory hub: you ask for a repository with a form,
and it arrives set up for the agentic software factory.

## 1. Ask for the repository

Open the hub repository's **New factory project** form (Issues > New issue).
Fill in:

- **Repository name** and **Description**.
- **Visibility**: private or internal. Enterprise Managed Users organizations
  cannot create public repositories.
- **Stack**: the preset for your language (CI, dev container, test command,
  coding standards). Pick `no stack` to decide later in the cockpit.
- **Constitution**: `prototype` moves fast, `strict` asks for more evidence.
  `no constitution` lets you write your own in the cockpit.
- **Sample**: `todo` gives you an app and its issues to try the factory end to
  end. Leave the stack at `no stack` when you pick a sample.
- **Maintainers**: other people (`@user`) or teams (`@org/team`) who own the
  code with you.
- **Options**: a Project board, and whether integration pull requests may
  merge without a human.
- **First idea**: optional; it becomes the first issue.

A comment checks the form within a minute. If it lists problems, edit the
issue. Editing after approval removes the approval, so an approver reads it
again.

## 2. Wait for approval

An approver adds `provision:approved`. A few minutes later the hub comments
with your repository's link, closes the issue, and you are its admin.

## 3. Finish in the repository

The comment ends with a checklist of settings GitHub has no API for. Do them
as the repository's admin:

- Settings > Copilot: turn off **Require approval for workflow runs**.
- Settings > Actions: turn off **Require approval for workflows on automation
  pull requests**.
- Settings > Copilot > Code review: effort **Adaptive**, maximum **Balanced**.

Then open the repository in the GitHub Copilot app, ask "open the factory
cockpit" and work through its Foundations tab. The connection and the agent
token are already done; the tab shows what is left, mostly your project's
rule files.

## Later: updates

When the hub publishes a newer factory release, the cockpit shows a **Factory
update** item. Its **Request update** button opens the hub's update form,
pre-filled. After approval you get a pull request; [updating.md](updating.md)
explains it.
