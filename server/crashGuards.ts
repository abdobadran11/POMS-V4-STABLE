// The office server must not die because ONE background task failed. About forty places start work without waiting for it (`void somePromise()`): since Node 15 a rejection nobody handles
// ends the whole process, which would sign every employee out. A rejected background promise is logged (the Control Center keeps recent errors) and the server carries on.
// A synchronous uncaught exception is deliberately NOT swallowed: the process state is unknown then, so it still ends and the Windows service restarts it (15 s).
let installed = false;
export function installCrashGuards(log: (...a: unknown[]) => void = console.error) {
  if (installed) return; installed = true;
  process.on('unhandledRejection', (reason) => { log('[POMS] a background task failed (the server keeps running):', reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)); });
}
