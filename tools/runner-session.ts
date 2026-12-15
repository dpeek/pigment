import { join } from "node:path";
import { createLogger, createServer } from "vite";
import { basePath } from "../src/base-path.ts";

const directory = process.env.ORUMAI_SESSION_DIR;
if (!directory) throw new Error("Start this session with oru runner.");

const logger = createLogger();
// Keep Vite diagnostics on stderr so stdout contains only the readiness message.
const server = await createServer({
  cacheDir: join(directory, "vite"),
  server: { host: "127.0.0.1", port: 0, strictPort: true },
  customLogger: { ...logger, info: (message) => console.error(message) },
});
const disconnected = Promise.withResolvers<void>();
const close = () => disconnected.resolve();
process.once("SIGINT", close);
process.once("SIGTERM", close);
process.stdin.once("end", close);
process.stdin.once("error", close);
process.stdin.resume();

try {
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string")
    throw new Error("Could not start the Pigment development server.");
  const url = `http://127.0.0.1:${address.port}${basePath}/`;
  console.log(
    JSON.stringify({
      type: "ready",
      version: 1,
      env: { ORUMAI_SESSION_URL: url },
      browser: {
        engine: "chrome",
        url: url + "?new",
        webgpu: true,
        readySelector: 'body[data-screen="editor"] #canvas[width][height]',
        errorSelector: "#error:not([hidden])",
      },
    }),
  );
  await disconnected.promise;
} finally {
  await server.close();
}
