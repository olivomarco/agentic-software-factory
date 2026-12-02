# The factory hub

The hub is this repository, set up once in your organization. Users open an
issue form to ask for a new repository or an update; an approver adds a label;
a GitHub App does the privileged work. Users never need admin rights on the
organization, and every child repository records which factory release it runs.

```mermaid
sequenceDiagram
    participant User
    participant Hub as Hub (issue + factory-hub.yml)
    participant Approver
    participant App as Factory GitHub App
    participant Child as Child repository
    User->>Hub: New factory project form
    Hub-->>User: check comment (valid, or what to fix)
    Approver->>Hub: label provision:approved
    Hub->>App: mint installation token
    App->>Child: create, push the factory, setup-repo.sh, access, properties
    Hub-->>User: comment with the link and the manual steps, close
```

Works on github.com and on GHE.com (data residency), including Enterprise
Managed Users. Users read [getting-started.md](getting-started.md); child
admins read [updating.md](updating.md).

## What you need

- An organization, and an owner of it for the one-time setup.
- GitHub Copilot for the organization with the Copilot cloud agent and code
  review allowed by the enterprise policy.
- A **service account**: a user with a Copilot licence that the cloud agent
  works as. On EMU, a managed user provisioned by your IdP; elsewhere, a
  machine user. It must be an organization member.
- `gh` logged in as the owner (`gh auth login -h HOST -s repo,admin:org`),
  Node 22 and git.

## 1. Create the hub repository

Clone the factory with its history, so the hub can merge later factory
releases and children can be updated three-way:

```bash
git clone https://github.com/olivomarco/agentic-software-factory factory
cd factory
gh repo create ORG/factory --internal --source . --push   # GH_HOST=HOST for GHE.com
git push --tags
```

"Use this template" copies the files without history; avoid it for a hub.

## 2. Run the setup script

```bash
GH_HOST=HOST scripts/setup-hub.sh            # omit GH_HOST on github.com
```

It is safe to re-run: steps already done print `OK`. Each step says why it
exists, and the script ends with a numbered "What you still do" list with
links. In order, it:

1. **Labels**: `factory:request`, `provision:approved` and `update:approved`.
2. **Approvers team** (`factory-approvers`, or `--team SLUG`) with you in it;
   its slug goes to the `FACTORY_APPROVERS_TEAM` variable.
3. **Environment** `provisioner`, usable from the default branch only.
4. **GitHub App**, through the manifest flow: open the printed local link in a
   browser signed in as an organization owner and click **Create GitHub App**.
   The app id goes to the `FACTORY_APP_ID` variable and its private key to the
   `FACTORY_APP_KEY` secret, both in `provisioner`. The key never touches disk
   outside a temporary 0600 file. The script then waits while you install the
   app on **All repositories**.
5. **Agent token** (`FACTORY_AGENT_TOKEN`, see below). The script explains it,
   links the token page, reads it hidden, checks it works, stores the user's
   login in `FACTORY_AGENT_LOGIN`, and warns if that user is not an
   organization member or has no Copilot seat it can see.
6. **Custom properties** `factory-version` and `factory-stack`.
7. **Organization policies**: Actions and the Copilot cloud agent (it offers
   to allow the agent for all repositories).
8. **Release**: reports the latest hub release, or how to publish one.

### The app's permissions

| Scope | Permission | Used for |
| --- | --- | --- |
| Repository | Administration | creating repositories, rulesets, settings, collaborators |
| Repository | Contents, Workflows | pushing the factory, including `.github/workflows` |
| Repository | Environments, Secrets, Variables, Actions | `setup-repo.sh`: the `copilot-agent` environment and its token, tunables |
| Repository | Issues, Pull requests | labels, the first issue, update pull requests |
| Repository | Custom properties | tagging children with `factory-version` and `factory-stack` |
| Organization | Members (read) | checking the labeler is in the approvers team |
| Organization | Projects | the optional Project board |
| Organization | Copilot agent settings | adding a child when the agent is allowed for selected repositories only |

### The agent token

A fine-grained token of the service account: resource owner your organization,
**All repositories**, read on Metadata, read and write on Actions, Contents,
Issues and Pull requests. The hub copies it into each child's `copilot-agent`
environment, where only the child's default branch can use it. When it nears
expiry, store a new one (`gh secret set FACTORY_AGENT_TOKEN --env provisioner`)
and open an update request for `all`: the update re-copies it.

## 3. Finish by hand

The script's "What you still do" list covers what it could not do, typically:

- Add the approvers to the team.
- Turn on Copilot code review in the organization or enterprise policy. No API
  reads it, so the script always lists it. Without it, pull requests wait for
  reviews that never come.
- Publish a release of the hub (`gh release create vX.Y.Z`). Children record
  the release they were created from, and updates target the latest release.

It then prints the request links to share (or use the README buttons) and the
three settings each new repository's admin changes by hand; the creation
comment repeats them with links.

## How a request runs

`.github/workflows/factory-hub.yml`:

- **On open or edit**, the `check` job validates the form and keeps one comment
  up to date. An edit removes any approval label, so what runs is what the
  approver read.
- **On `provision:approved` or `update:approved`**, the `run` job mints an app
  token, checks the labeler is an active member of the approvers team (else it
  removes the label and stops), and runs `.github/factory/hub.cjs create` or
  `update` on the issue body as it was when labeled. It comments the result
  and closes the issue; on failure it removes the label so an approver can add
  it again. A retry continues where it stopped.

`create` builds the child's tree from the hub's checkout
(`.github/factory/distribution.json` decides what is copied), applies the stack
preset, constitution or sample, writes `.github/factory/version.json`, pushes,
runs the child's `scripts/setup-repo.sh` with the app token, gives the
requester admin and the maintainers access, sets the custom properties and
opens the first issue. Its comment lists what still needs a repository admin.

Hub requests skip triage (`if:` in `triage.md`).

## Releasing the factory

Merge upstream factory changes into the hub, adjust, then publish a release.
Children see "Factory update" in their cockpit's Foundations tab, and the
request link opens a pre-filled update form. Or open one form for `all`.

## Troubleshooting

| Symptom | Cause |
| --- | --- |
| `Could not create access token` in the run | the app is not installed, or not on the hub |
| "only members of the team approve" | the labeler is not an active team member |
| `already exists` | the name is taken by a repository this request did not create |
| setup-repo.sh output with 403s | an app permission is missing: compare with the table above, then accept the new permissions on the installation |
| the custom properties warning | `setup-hub.sh` did not run as an organization owner |
| `--project` failed | user-owned boards need a user token; with the app, boards are organization-owned |
