// Threads: one per piece of work, from the idea to the merge, so the cockpit can
// follow a feature end to end instead of across issue, spec and PR lists.
// A thread's root is a task issue or a feature spec; a spec's tickets and every
// pull request that builds them hang under it. Epics only group threads.

const SPEC_BRANCH = /^(?:factory|integrate|local)\/spec-(\d+)$/;
const STEP = {
  triage: "idea", "triage:agent": "idea", "triage:spec": "idea",
  "triage:grill": "shape", "needs-info": "shape", spec: "shape",
  approved: "build", ready: "build", "in-progress": "build", human: "build",
};
// Stages where the next step is a person's: a decision, a gate or a recovery.
const YOURS = ["attention", "triage:agent", "triage:grill", "triage:spec", "triage", "spec", "human"];

export const isEpic = (i) => i.stage === "epic" || i.labels.includes("epic");

// The coding agent assigns itself and authors its pull requests: it is no one to focus on.
const humans = (logins) => [...new Set(logins.filter((l) => l && !/^(?:(?:app\/)?copilot.*|.*\[bot\])$/i.test(l)))];

export function threadsOf(state) {
  const closed = state.closed || {};
  const issues = [...(state.issues || []), ...(closed.issues || [])];
  const specs = [...(state.specs || []), ...(closed.specs || [])];
  const pulls = [...(state.pulls || []), ...(closed.pulls || [])];
  const issueOf = new Map(issues.map((i) => [i.number, i]));
  const specOf = new Map(specs.map((s) => [s.number, s]));

  const epicOf = new Map();
  const parent = new Map();
  for (const s of specs) for (const t of s.tickets) (isEpic(s) ? epicOf : parent).set(t.number, s.number);
  const rootOf = (n) => parent.get(n) ?? n;

  const pullsOf = new Map();
  for (const p of pulls) {
    const branch = SPEC_BRANCH.exec(p.head) || SPEC_BRANCH.exec(p.base);
    const roots = new Set([...(branch ? [Number(branch[1])] : []), ...p.closes.map(rootOf)]);
    for (const r of roots) (pullsOf.get(r) || pullsOf.set(r, []).get(r)).push(p);
  }

  // shortcut: a closed ticket whose closed spec fell out of the 50 most recent shows as its own task.
  const roots = issues.filter((i) => !parent.has(i.number) && !isEpic(i) && i.stage !== "scorecard");
  const threads = roots.map((i) => {
    const spec = specOf.get(i.number);
    const all = pullsOf.get(i.number) || [];
    const tickets = (spec?.tickets || []).map((t) => ({
      ...t,
      stage: issueOf.get(t.number)?.stage ?? (t.state === "open" ? "triage" : "closed"),
      pulls: all.filter((p) => p.closes.includes(t.number)),
    }));
    const own = all.filter((p) => !tickets.some((t) => p.closes.includes(t.number)));
    return {
      number: i.number, title: i.title, url: i.url, state: i.state, reason: i.reason, closedAt: i.closedAt,
      labels: i.labels, stage: i.stage, updated: i.updated, blockedBy: i.blockedBy, criteria: i.criteria,
      kind: spec ? "feature" : "task",
      epic: epicOf.get(i.number) ?? null,
      branch: spec ? (i.labels.includes("lane:local") ? `local/spec-${i.number}` : spec.branch) : null,
      step: stepOf(i, tickets, own),
      people: humans([i, ...tickets.map((t) => issueOf.get(t.number))].flatMap((x) => x?.assignees || []).concat(all.map((p) => p.author))),
      tickets,
      pulls: own,
    };
  });

  const move = [
    ...(state.issues || []).filter((i) => YOURS.includes(i.stage)).map((i) => ({ kind: i.stage, number: i.number, thread: rootOf(i.number), at: i.updated })),
    // A draft is the coding agent still working: its gate is not a decision yet.
    ...(state.pulls || []).filter((p) => p.state === "open" && !p.draft && (p.gate === "pending" || p.gate === "failure"))
      .map((p) => ({ kind: "gate", number: p.number, thread: threadOfPull(p, rootOf), at: p.updated })),
    // Unless the agent has stopped: a session that cannot edit the pull request leaves it a draft for good.
    ...(state.pulls || []).filter((p) => p.state === "open" && p.draft && p.agentActive === false)
      .map((p) => ({ kind: "draft", number: p.number, thread: threadOfPull(p, rootOf), at: p.updated })),
    ...(state.failedRuns || []).map((r) => ({ kind: "run", number: r.id, thread: null, at: r.at })),
  ].sort((a, b) => (a.at || "").localeCompare(b.at || ""));

  // A decision is its item's people's; failing that, its thread's; failing that, anyone's (people: []).
  const threadPeople = new Map(threads.map((t) => [t.number, t.people]));
  for (const m of move) {
    const own = m.kind === "gate" || m.kind === "draft" ? [pulls.find((p) => p.number === m.number)?.author] : m.kind === "run" ? [] : issueOf.get(m.number)?.assignees || [];
    m.people = humans(own).length ? humans(own) : threadPeople.get(m.thread) || [];
  }

  const yours = new Set(move.map((m) => m.thread));
  for (const t of threads) t.owner = t.step === "done" ? null : yours.has(t.number) ? "you" : t.stage === "needs-info" ? "reporter" : "factory";

  const epics = specs.filter(isEpic).map((e) => ({ number: e.number, title: e.title, url: e.url, state: e.state, features: e.tickets.map((f) => f.number) }));
  return { threads, move, epics };
}

function threadOfPull(p, rootOf) {
  const branch = SPEC_BRANCH.exec(p.head) || SPEC_BRANCH.exec(p.base);
  return branch ? Number(branch[1]) : p.closes.length ? rootOf(p.closes[0]) : null;
}

function stepOf(i, tickets, pulls) {
  if (i.state !== "open") return "done";
  const ready = pulls.some((p) => p.state === "open" && !p.draft);
  if (ready && tickets.every((t) => t.state !== "open")) return "ship";
  if (tickets.length || pulls.some((p) => p.state === "open")) return "build";
  if (i.stage === "attention") return i.labels.includes("agent:failed") ? "build" : "idea";
  return STEP[i.stage] || "idea";
}
