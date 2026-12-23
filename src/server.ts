import { createApp } from "./app.js"
import { env } from "./config/env.js"
import { startJobScheduler } from "./modules/jobs/run-jobs.js"
import { logger } from "./shared/logger.js"

const app = createApp()

app.listen(env.port, "0.0.0.0", () => {
  logger.info({ port: env.port }, "Dogs in Town API listening")
  if (process.env.VITEST !== "true" && process.env.NODE_ENV !== "test") startJobScheduler()
})
