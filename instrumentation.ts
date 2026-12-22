export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { assertProductionEnvironment } = await import("./lib/server/production-environment");
    try {
      assertProductionEnvironment();
    } catch (error) {
      // Next can keep the port open after a rejected hook. Fail the process so
      // the orchestrator never sees a broken server as ready.
      const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : "INVALID_CONFIGURATION";
      console.error("Production startup blocked", code);
      process.exit(1);
    }
  }
}
