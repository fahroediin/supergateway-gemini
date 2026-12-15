// The signals that stop Snowgate, so every way of starting it shuts down the
// same way. SIGHUP is a closed terminal window: without it, Node exits at once
// and skips the shutdown steps, which once left a Gortex daemon running.
export function onStopSignal(stop: () => void): void {
  process.once("SIGINT", () => {
    console.log("\nStopping.");
    stop();
  });
  process.once("SIGTERM", stop);
  process.once("SIGHUP", stop);
}
