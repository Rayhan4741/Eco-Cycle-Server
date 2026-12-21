import { connectDatabase } from "./config/db.js";
import { initAuth } from "./config/auth.js";
import { env } from "./config/env.js";
import { createApp } from "./app.js";

async function bootstrap() {
  await connectDatabase();
  initAuth();
  const app = createApp();

  app.listen(env.PORT, () => {
    console.log(`[EcoCycle API] Running on http://localhost:${env.PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error("[EcoCycle API] Fatal startup error:", err);
  process.exit(1);
});
