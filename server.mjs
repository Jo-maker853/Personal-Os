/**
 * Custom Next.js server.
 *
 * The only job of this wrapper is to stamp the real TCP peer address of every
 * incoming request into a server-set header (`x-agentic-peer-address`). The
 * Next.js route/proxy layer has no socket access, and client-supplied headers
 * (Host, X-Forwarded-For, ...) are forgeable, so the security layer must not
 * trust them for loopback/admin decisions. This header is overwritten on
 * every request before Next sees it, making it the single trustworthy
 * source of "where did this connection come from".
 */
import { createServer } from "node:http";
import next from "next";

const dev = process.argv.includes("--dev") || process.env.AGENTIC_DEV === "1";
const port = Number.parseInt(process.env.PORT || "3000", 10);
const hostname = process.env.HOST || "0.0.0.0";

const app = next({ dev, hostname, port });

app.prepare().then(() => {
  const handle = app.getRequestHandler();
  const upgradeHandler =
    typeof app.getUpgradeHandler === "function" ? app.getUpgradeHandler() : null;

  const server = createServer((req, res) => {
    const peer = req.socket?.remoteAddress || "";
    req.headers["x-agentic-peer-address"] = peer;
    handle(req, res);
  });

  if (upgradeHandler) {
    server.on("upgrade", (req, socket, head) => {
      const peer = req.socket?.remoteAddress || "";
      req.headers["x-agentic-peer-address"] = peer;
      upgradeHandler(req, socket, head);
    });
  }

  server.listen(port, hostname, () => {
    const shownHost = hostname === "0.0.0.0" ? "localhost" : hostname;
    console.log(
      `> Agentic OS ${dev ? "dev" : "production"} server ready on http://${shownHost}:${port} (bound to ${hostname})`,
    );
  });
});
