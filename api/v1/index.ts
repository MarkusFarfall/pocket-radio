// Vercel: /api/v1/* (см. rewrite в vercel.json). Логика — в server/v1, общая с Cloudflare.
import { createNodeHandler } from "../../server/v1/node.js";

export default createNodeHandler();
