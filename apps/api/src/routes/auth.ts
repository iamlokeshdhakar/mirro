import { hashPassword, issueToken, readToken, verifyPassword, type TokenUser } from "@mirro/auth";
import { HttpError } from "@mirro/config";
import { loginSchema, registerSchema, type UserView } from "@mirro/schemas";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { createUserWithWorkspace, isUniqueViolation, placeholderEmail } from "../accounts.ts";
import { requireUser, SESSION_COOKIE, type AppContext } from "../context.ts";
import { addWelcomeBoard } from "../welcome-board.ts";

const toView = (u: UserView): UserView => ({
  id: u.id,
  name: u.name,
  email: u.email,
  isGuest: u.isGuest,
});

/** Much stricter than the general limit, because these are what password guessing would hit. */
const strict = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };
/** Nothing to guess here, but each call creates or looks up an account. A class or a test run
 * shares one address, so this leaves room for many people at once. */
const moderate = { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } };

export function authRoutes(app: FastifyInstance, ctx: AppContext) {
  const ttl = ctx.env.SESSION_TTL_HOURS * 3600;

  /**
   * HttpOnly keeps the token away from page scripts; SameSite=Lax keeps it off other sites' posts.
   *
   * Must not return the reply: Fastify's reply has a then() that waits for the response to be
   * sent, so awaiting it before sending anything would wait forever.
   */
  const setCookie = (reply: FastifyReply, token: string): void => {
    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: ctx.env.NODE_ENV === "production",
      path: "/",
      maxAge: ttl,
    });
  };
  const startSession = async (reply: FastifyReply, user: TokenUser): Promise<void> => {
    setCookie(reply, await issueToken(ctx.env.AUTH_SECRET, user, "api", ttl));
  };

  app.post("/api/auth/register", strict, async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const passwordHash = await hashPassword(input.password);
    try {
      const { user } = await createUserWithWorkspace(ctx.db, {
        name: input.name,
        email: input.email,
        passwordHash,
      });
      await startSession(reply, user);
      return await reply.status(201).send({ user: toView(user) });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new HttpError(409, "email_taken", "An account with this email already exists");
    }
  });

  app.post("/api/auth/login", strict, async (request, reply) => {
    const { email, password } = loginSchema.parse(request.body);
    const user = await ctx.db.user.findUnique({ where: { email } });
    const valid = await verifyPassword(password, user?.passwordHash ?? null);
    if (!user || !valid) {
      throw new HttpError(401, "invalid_credentials", "The email or password is wrong");
    }
    await startSession(reply, user);
    return { user: toView(user) };
  });

  /** A real account without a password, so someone can try the product in one click. */
  app.post("/api/auth/guest", moderate, async (request, reply) => {
    const { name } = z
      .object({ name: z.string().trim().min(1).max(80).default("Guest") })
      .parse(request.body ?? {});
    const { user, workspace } = await createUserWithWorkspace(ctx.db, {
      name,
      email: placeholderEmail("guest"),
      passwordHash: null,
      isGuest: true,
    });
    const boardId = await addWelcomeBoard(ctx, workspace.id, user);
    await startSession(reply, user);
    return reply.status(201).send({ user: toView(user), boardId });
  });

  /**
   * Turns a token somebody already holds into a browser session. It is how a role token from
   * POST /api/eval/session opens a board in a browser: /board/<id>#token=<token>. The part
   * after # is never sent to a server, so the token stays out of logs.
   */
  app.post("/api/auth/session", moderate, async (request, reply) => {
    const { token } = z.object({ token: z.string().max(4_000) }).parse(request.body);
    const claims = await readToken(ctx.env.AUTH_SECRET, token, ["api"]);
    const user = claims && (await ctx.db.user.findUnique({ where: { id: claims.id } }));
    if (!user) throw new HttpError(401, "unauthenticated", "This token is invalid or has expired");
    setCookie(reply, token);
    return { user: toView(user) };
  });

  app.post("/api/auth/logout", async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return reply.status(204).send();
  });

  app.get("/api/auth/me", async (request) => {
    const { id } = await requireUser(ctx, request);
    const user = await ctx.db.user.findUnique({ where: { id } });
    if (!user) throw new HttpError(401, "unauthenticated", "This account no longer exists");
    return { user: toView(user) };
  });

  app.patch("/api/auth/me", async (request, reply) => {
    const { id } = await requireUser(ctx, request);
    const { name } = z.object({ name: z.string().trim().min(1).max(80) }).parse(request.body);
    const user = await ctx.db.user.update({ where: { id }, data: { name } });
    await startSession(reply, user); // the name is part of the token
    return { user: toView(user) };
  });
}
