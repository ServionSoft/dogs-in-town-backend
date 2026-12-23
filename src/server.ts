import { createApp } from "./app.js"
import { env } from "./config/env.js"
import { logger } from "./shared/logger.js"

const app = createApp()

app.listen(env.port, "0.0.0.0", () => {
  logger.info({ port: env.port }, "Dogs in Town API listening")
})
