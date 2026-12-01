import test from "node:test";
import assert from "node:assert";
import { startSession } from "./sessions.mjs";

const fake = (tools, result = { resultType: "success" }) => {
  const calls = { send: [], execute: [] };
  const session = {
    send: async (m) => calls.send.push(m),
    rpc: { tools: { getCurrentMetadata: async () => ({ tools }), execute: async (r) => (calls.execute.push(r), result) } },
  };
  return { session, calls };
};

test("without create_session the prompt goes to the current chat", async () => {
  const { session, calls } = fake([{ name: "bash" }]);
  assert.equal(await startSession(session, "Grill #1", "p"), "in this chat");
  assert.deepEqual(calls.send, [{ prompt: "p" }]);
  assert.equal(calls.execute.length, 0);
});

test("with create_session each call starts its own interactive worktree session", async () => {
  const { session, calls } = fake([{ name: "create_session", input_schema: { properties: { name: { maxLength: 8 } } } }]);
  assert.equal(await startSession(session, "Grill #123 long", "p"), "in a new session");
  assert.equal(calls.send.length, 0);
  assert.equal(calls.execute[0].name, "create_session");
  assert.equal(calls.execute[0].arguments.name, "Grill #1");
  assert.equal(calls.execute[0].arguments.workspace_type, "worktree");
  assert.deepEqual(calls.execute[0].arguments.kickoff, { mode: "interactive", prompt: "p" });
});

test("a session the App does not confirm is an error", async () => {
  const { session } = fake([{ name: "create_session" }], { resultType: "failure", error: "no quota" });
  await assert.rejects(startSession(session, "Grill #1", "p"), /no quota/);
});
