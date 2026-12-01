// Hosts that offer create_session (the GitHub Copilot App) give every grilling
// its own interactive session in its own worktree, so several run at once.
// Other hosts (the Copilot CLI) run it in the current chat, one at a time.
export async function startSession(session, name, prompt) {
  const { tools } = await session.rpc.tools.getCurrentMetadata();
  const tool = tools?.find((t) => t.name === "create_session");
  if (!tool || typeof session.rpc.tools.execute !== "function") {
    await session.send({ prompt });
    return "in this chat";
  }
  const max = tool.input_schema?.properties?.name?.maxLength ?? 40;
  const result = await session.rpc.tools.execute({
    name: "create_session",
    arguments: {
      name: name.slice(0, max),
      session_kind: "project",
      workspace_type: "worktree",
      coordinate_with_creator: false,
      kickoff: { mode: "interactive", prompt },
    },
  });
  if (result?.resultType !== "success") {
    throw new Error(result?.error || result?.textResultForLlm || "The App did not confirm the new session");
  }
  return "in a new session";
}
