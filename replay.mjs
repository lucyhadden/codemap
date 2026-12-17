// Before/after video replay. INTERFACE ONLY: the replay internals were not part of the spec supplied so far.
// serve.mjs calls runReplay({a, b, files, root, progress}) and streams `progress` callbacks as NDJSON.
// A real implementation resolves to { before, after, shot } (URLs under /replays/).
export async function runReplay({ progress }) {
  progress({ t: "step", text: "Replay is not implemented in this build.", lines: [] });
  throw new Error("replay.mjs is a placeholder: the replay internals have not been specified yet.");
}
