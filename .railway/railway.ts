import { defineRailway, github, postgres, project, redis, service } from "railway/iac";

// Everything Railway runs for Mirro. The website itself is on Vercel: see docs/DEPLOYMENT.md.
//   railway config plan     shows what would change
//   railway config apply    makes it so

/** The website's address on Vercel, no trailing slash. Only pages from here may use the API. */
const WEB_URL = "http://localhost:3000";
const REPOSITORY = "iamlokeshdhakar/mirro";
/** Singapore, the closest region to India. Every part sits together, so queries stay fast. */
const REGION = "asia-southeast1-eqsg3a";

const PORTS = { api: "4000", realtime: "4001" };

export default defineRailway(() => {
  const db = postgres("postgres", { region: REGION });
  const cache = redis("redis", { region: REGION });

  // One image holds all services. They differ in the command that starts them.
  const shared = {
    source: github(REPOSITORY, { branch: "main" }),
    build: { builder: "DOCKERFILE" as const, dockerfilePath: "infrastructure/docker/Dockerfile" },
    // One copy each. The realtime service must stay at one: it holds the live documents.
    replicas: { [REGION]: 1 },
    healthcheck: "/health",
    healthcheckTimeout: 120,
  };
  const deploy = {
    restartPolicyType: "ALWAYS" as const,
    // Time to save open boards after SIGTERM. The services give up on their own after 15.
    drainingSeconds: 20,
  };
  const common = {
    NODE_ENV: "production",
    LOG_LEVEL: "info",
    DATABASE_URL: db.env.DATABASE_URL,
    REDIS_URL: cache.env.REDIS_URL,
    ALLOWED_ORIGINS: WEB_URL,
  };

  const api = service("api", {
    ...shared,
    deploy,
    start: "node apps/api/src/main.ts",
    // Runs before the new version takes traffic. If it fails, the old version keeps running.
    preDeploy:
      "node packages/database/node_modules/prisma/build/index.js migrate deploy --config packages/database/prisma.config.ts",
    env: {
      ...common,
      PORT: PORTS.api,
      // Railway makes these up once and keeps them. They never appear in this file.
      AUTH_SECRET: { generator: "${{secret(64)}}" },
      INTERNAL_API_SECRET: { generator: "${{secret(64)}}" },
      REALTIME_INTERNAL_URL: `http://\${{realtime.RAILWAY_PRIVATE_DOMAIN}}:${PORTS.realtime}`,
      PUBLIC_REALTIME_URL: "wss://${{realtime.RAILWAY_PUBLIC_DOMAIN}}/collab",
      // The organiser's tests call POST /api/eval/session on the live link.
      ENABLE_EVAL_API: "true",
      // Vercel and Railway's own proxy both sit between a visitor and the API.
      TRUST_PROXY_HOPS: "2",
    },
  });

  const realtime = service("realtime", {
    ...shared,
    // No overlap: two copies would each hold their own version of a board for that moment.
    deploy: { ...deploy, overlapSeconds: 0 },
    start: "node apps/realtime/src/main.ts",
    env: {
      ...common,
      PORT: PORTS.realtime,
      AUTH_SECRET: api.env.AUTH_SECRET,
      INTERNAL_API_SECRET: api.env.INTERNAL_API_SECRET,
    },
  });

  return project("mirro", { resources: [db, cache, api, realtime] });
});
