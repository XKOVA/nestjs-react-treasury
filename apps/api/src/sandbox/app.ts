import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import {
  Controller,
  Get,
  Post,
  HttpCode,
  Param,
  Req,
  Res,
  Module,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  json,
  raw,
  static as serveStatic,
  type Request,
  type Response,
  type NextFunction,
} from 'express';
import helmet from 'helmet';
import pg from 'pg';
import { z } from 'zod';
import { assertXKOVAWorkforceRequestOrigin } from '@xkova/sdk/workforce-bff';
import { SandboxWorkforceService, LoginRecoveryPending } from './service.js';
import type { WorkforceRuntimeSettings } from './config.js';
import { WorkforceEvents } from './events.js';
import { originalWebhookRequest } from '../webhooks/request.js';
import { createSandboxLifecycle } from './lifecycle.js';
import { WorkforceErrors, logFailure, stderrLine } from './errors.js';
import { withSharedSessionReads } from '../auth/workforce.js';

const empty = z.object({}).strict();
const identifier = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
/** Real sandbox composition. No preview service, actor switch, secret browser config or fixture fallback. */
export async function createWorkforceApp(
  settings: WorkforceRuntimeSettings,
  httpsOptions?: { key: Buffer; cert: Buffer },
  options: { fetchImpl?: typeof fetch; webRoot?: string } = {},
) {
  const pool = new pg.Pool({
    connectionString: settings.databaseUrl,
    max: 12,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10_000,
  });
  const service = new SandboxWorkforceService(
    settings,
    pool,
    options.fetchImpl,
  );
  const events = settings.provider.webhook
    ? new WorkforceEvents(settings, pool, options.fetchImpl)
    : undefined;
  const lifecycle = createSandboxLifecycle({
    worker: events,
    closePool: () => pool.end(),
  });
  try {
    await pool.query('SELECT namespace FROM helper_records LIMIT 0');
    await service.initialize();
    await events?.initialize();
  } catch {
    await lifecycle.drain();
    throw new Error('Workforce database or provider preflight failed');
  }
  async function loginCallback(req: Request, res: Response) {
    try {
      const completed = await service.completeLogin(
        new URL(req.originalUrl, settings.origin).href,
        req.headers.cookie,
      );
      res.setHeader('Set-Cookie', completed.cookies);
      res.redirect(
        303,
        completed.returnWork
          ? `/?work=${encodeURIComponent(completed.returnWork)}`
          : '/',
      );
    } catch (error) {
      logFailure(stderrLine, 'callback_failed', req, error, {
        purpose: 'login',
      });
      if (error instanceof LoginRecoveryPending)
        res.setHeader('Set-Cookie', error.cookie);
      res.redirect(
        303,
        error instanceof LoginRecoveryPending
          ? '/?login=recoverable'
          : '/?login=failed',
      );
    }
  }
  async function actionCallback(req: Request, res: Response) {
    try {
      const result = await service.completeAction(
        new URL(req.originalUrl, settings.origin).href,
        req.headers.cookie,
      );
      res.setHeader('Set-Cookie', result.clearedCookie);
      res.redirect(303, `/?work=${encodeURIComponent(result.workRef)}`);
    } catch (error) {
      logFailure(stderrLine, 'callback_failed', req, error, {
        purpose: 'action',
      });
      const workRef = await service.actionFailureReference(
        new URL(req.originalUrl, settings.origin).href,
        req.headers.cookie,
      );
      res.redirect(
        303,
        `/?authorization=failed${workRef ? `&work=${encodeURIComponent(workRef)}` : ''}`,
      );
    }
  }

  @Controller('api/workforce')
  class WorkforceController {
    @Get('runtime') runtime() {
      return {
        mode: 'sandbox',
        starter: settings.starter,
        identity: 'workforce',
        provider: settings.provider.provider,
        apiOrigin: settings.apiUrl,
        signingOrigin: settings.signingOrigin,
        tenantId: settings.provider.tenantId,
        workspaceId: settings.provider.workspaceId,
        liveQualification: 'unverified',
      };
    }

    /** Keep signed-out state as JSON null; Nest otherwise sends an empty body. */
    @Get('session') async session(@Req() req: Request, @Res() res: Response) {
      res.json(await service.session(req.headers.cookie));
    }
    @Post('login') @HttpCode(200) async login(
      @Req() req: Request,
      @Res() res: Response,
    ) {
      const input = z
        .object({ returnWork: z.uuid().optional() })
        .strict()
        .parse(req.body ?? {});
      const start = await service.beginLogin(
        req.headers.cookie,
        input.returnWork,
      );
      res.setHeader('Set-Cookie', start.cookie);
      res.json({ authorizationUrl: start.url });
    }
    @Get('login/callback') async loginCallback(
      @Req() req: Request,
      @Res() res: Response,
    ) {
      return loginCallback(req, res);
    }
    @Post('login/retry') @HttpCode(200) async retry(
      @Req() req: Request,
      @Res() res: Response,
    ) {
      empty.parse(req.body ?? {});
      const completed = await service.retryLogin(req.headers.cookie);
      res.setHeader('Set-Cookie', completed.cookies);
      res.json({ complete: true, returnWork: completed.returnWork });
    }
    @Post('logout') async logout(@Req() req: Request, @Res() res: Response) {
      empty.parse(req.body ?? {});
      const ref = await service.requireRequest(req, true);
      res.setHeader('Set-Cookie', await service.logout(ref));
      res.status(204).end();
    }
    @Get('workspace') async workspace(@Req() req: Request) {
      return service.snapshot(await service.requireRequest(req));
    }
    @Get('work/:reference') async work(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return service.readWork(await service.requireRequest(req), reference);
    }
    @Post('work/:reference/perform') @HttpCode(200) async perform(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return service.perform(
        await service.requireRequest(req, true),
        reference,
      );
    }
    /** Explicit same-key recovery of one unresolved transfer draft; never an automatic retry. */
    @Post('work/:reference/recover-draft') @HttpCode(200) async recoverDraft(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return service.recoverDraft(
        await service.requireRequest(req, true),
        reference,
      );
    }
    @Post('work/:reference/authorize') @HttpCode(200) async authorize(
      @Param('reference') reference: string,
      @Req() req: Request,
      @Res() res: Response,
    ) {
      empty.parse(req.body ?? {});
      const start = await service.beginAction(
        await service.requireRequest(req, true),
        reference,
      );
      res.setHeader('Set-Cookie', start.cookie);
      res.json({ authorizationUrl: start.url });
    }
    @Get('action/callback') async actionCallback(
      @Req() req: Request,
      @Res() res: Response,
    ) {
      return actionCallback(req, res);
    }
    @Get('requests/setup') async ledgerSetup(@Req() req: Request) {
      return service.ledgerSetup(await service.requireRequest(req, false));
    }
    @Post('requests') async ledgerPrepare(@Req() req: Request) {
      const input = z
        .object({ reference: z.uuid(), command: z.unknown() })
        .strict()
        .parse(req.body);
      return service.prepareLedger(
        await service.requireRequest(req, true),
        input.reference,
        input.command,
      );
    }
    @Post('work/:reference/reserve') @HttpCode(200) async reserveLedger(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return service.reserveLedger(
        await service.requireRequest(req, true),
        reference,
      );
    }
    @Get('work/:reference/receipt') async ledgerReceipt(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return service.refreshLedgerReceipt(
        await service.requireRequest(req, false),
        reference,
      );
    }
    @Post('work/:reference/approval-review')
    @HttpCode(200)
    async ledgerApproval(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return service.reviewLedgerApproval(
        await service.requireRequest(req, true),
        reference,
        req.body,
      );
    }
    @Get('work/:reference/lifecycle') async ledgerLifecycle(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return service.ledgerLifecycle(
        await service.requireRequest(req, false),
        reference,
      );
    }
    @Post('commands') async commands(@Req() req: Request) {
      const data = z
        .object({ reference: z.uuid(), command: z.unknown() })
        .strict()
        .parse(req.body);
      return service.prepareProduct(
        await service.requireRequest(req, true),
        data.reference,
        data.command,
      );
    }
    @Post('wallet/enrollment') async enroll(@Req() req: Request) {
      const data = z.object({ reference: z.uuid() }).strict().parse(req.body);
      return service.prepareEnrollment(
        await service.requireRequest(req, true),
        data.reference,
      );
    }
    @Post('wallet/registration') async register(@Req() req: Request) {
      const data = z
        .object({
          reference: z.uuid(),
          hostedWorkRef: z.uuid(),
        })
        .strict()
        .parse(req.body);
      return service.prepareRegistration(
        await service.requireRequest(req, true),
        data.reference,
        data.hostedWorkRef,
      );
    }
    @Post('reviews') async review(@Req() req: Request) {
      const data = z
        .object({ resourceId: identifier, tokenId: identifier.optional() })
        .strict()
        .parse(req.body);
      return service.prepareReview(
        await service.requireRequest(req, true),
        data,
      );
    }
    @Get('reviews/:reference') async getReview(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return service.readReview(await service.requireRequest(req), reference);
    }
    @Post('reviews/:reference/admission') async admission(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      empty.parse(req.body ?? {});
      return service.admission(
        await service.requireRequest(req, true),
        reference,
      );
    }
    @Get('work/:reference/hosted-status') async hostedStatus(
      @Param('reference') reference: string,
      @Req() req: Request,
    ) {
      return service.hostedStatus(
        await service.requireRequest(req),
        z.uuid().parse(reference),
      );
    }
    @Post('signatures') async signatures(@Req() req: Request) {
      const data = z
        .object({
          reference: z.uuid(),
          hostedWorkRef: z.uuid(),
        })
        .strict()
        .parse(req.body);
      return service.prepareSignature(
        await service.requireRequest(req, true),
        data.reference,
        data.hostedWorkRef,
      );
    }
  }
  @Controller('api/auth')
  class SharedWorkforceCallback {
    @Get(':provider/callback') async complete(
      @Param('provider') provider: string,
      @Req() req: Request,
      @Res() res: Response,
    ) {
      const purpose = await service.sharedCallbackPurpose(
        provider,
        new URL(req.originalUrl, settings.origin).href,
        req.headers.cookie,
      );
      return purpose === 'login'
        ? loginCallback(req, res)
        : actionCallback(req, res);
    }
  }
  @Module({
    controllers: [WorkforceController, SharedWorkforceCallback],
    providers: [
      { provide: SandboxWorkforceService, useValue: service },
      { provide: 'sandbox-lifecycle', useValue: lifecycle },
    ],
  })
  class WorkforceModule {}
  let app: NestExpressApplication;
  try {
    app = await NestFactory.create<NestExpressApplication>(WorkforceModule, {
      logger: false,
      bodyParser: false,
      httpsOptions,
    });
  } catch {
    await lifecycle.drain();
    throw new Error('Workforce HTTP initialization failed');
  }
  app.disable('x-powered-by');
  app.use(
    helmet({
      referrerPolicy: { policy: 'no-referrer' },
      crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          connectSrc: ["'self'"],
          frameSrc: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
    }),
  );
  // Only signed webhook ingress precedes browser Origin/CSRF and JSON middleware.
  app.use(
    '/api/webhooks/xkova',
    raw({ type: 'application/json', limit: '64kb', inflate: false }),
    async (req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Request-Id', randomUUID());
      if (
        !events ||
        req.method !== 'POST' ||
        req.path !== '/' ||
        Object.keys(req.query).length
      ) {
        res.status(404).json({ code: 'NOT_FOUND' });
        return;
      }
      try {
        if (!Buffer.isBuffer(req.body)) throw new Error('Raw JSON required');
        const original = originalWebhookRequest(req);
        await events.receive(
          original.bytes,
          original.signature,
          original.headers,
        );
        res.status(202).json({ accepted: true });
      } catch {
        res.status(400).json({
          code: 'WEBHOOK_REJECTED',
          message: 'Webhook signature, scope or event rejected',
        });
      }
    },
  );
  const rates = new Map<string, { count: number; until: number }>();
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Request-Id', randomUUID());
    res.setHeader('Cache-Control', 'no-store');
    if (
      req.path.startsWith('/api') &&
      !req.path.endsWith('/callback') &&
      Object.keys(req.query).length
    ) {
      res.status(400).json({
        code: 'UNEXPECTED_QUERY',
        message: 'Unexpected request fields',
      });
      return;
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      try {
        assertXKOVAWorkforceRequestOrigin(req.get('Origin') ?? null, [
          settings.origin,
        ]);
      } catch {
        res.status(403).json({
          code: 'ORIGIN_REJECTED',
          message: 'Use the configured application origin',
        });
        return;
      }
      const now = Date.now();
      for (const [k, v] of rates) if (v.until <= now) rates.delete(k);
      const key = `${req.ip}:${req.path === '/api/workforce/login' ? 'login' : 'write'}`,
        limit = req.path === '/api/workforce/login' ? 20 : 100;
      const current = rates.get(key) ?? { count: 0, until: now + 60_000 };
      current.count++;
      rates.set(key, current);
      if (current.count > limit || rates.size > 10000) {
        res.setHeader('Retry-After', '60');
        res
          .status(429)
          .json({ code: 'RATE_LIMIT', message: 'Wait before retrying' });
        return;
      }
    }
    next();
  });
  // Read-only requests may share one in-flight staff session validation. Writes and the login/action
  // callbacks (which redeem one-use codes and fresh proofs) always validate their own.
  app.use((req: Request, _res: Response, next: NextFunction) =>
    req.method === 'GET' && !req.path.endsWith('/callback')
      ? withSharedSessionReads(() => next())
      : next(),
  );
  app.use(json({ limit: '32kb' }));
  app.use(
    (error: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (!error) {
        next();
        return;
      }
      res
        .status((error as { status?: number }).status === 413 ? 413 : 400)
        .json({
          code: 'INVALID_BODY',
          message: 'Use a valid bounded JSON request',
        });
    },
  );
  app.useGlobalFilters(
    new WorkforceErrors(undefined, (cookie) => service.endSession(cookie)),
  );
  const server = app.getHttpAdapter().getInstance();
  server.get('/api/runtime', (_req: Request, res: Response) =>
    res.json({
      mode: 'sandbox',
      starter: settings.starter,
      identity: 'workforce',
      provider: settings.provider.provider,
      apiOrigin: settings.apiUrl,
      signingOrigin: settings.signingOrigin,
      tenantId: settings.provider.tenantId,
      workspaceId: settings.provider.workspaceId,
      liveQualification: 'unverified',
    }),
  );
  server.get('/health/live', (_req: Request, res: Response) =>
    res.json({ status: 'ok', mode: 'sandbox' }),
  );
  server.get('/health/ready', (_req: Request, res: Response) =>
    res.json({
      status: 'configuration-validated',
      mode: 'sandbox',
      persistence: 'postgresql',
      providerDeployment: 'verify-at-login',
      liveQualification: 'unverified',
    }),
  );
  const webRoot = options.webRoot ?? resolve('apps/web/dist');
  for (const route of ['/', '/index.html', '/sandbox.html'])
    server.get(route, (_req: Request, res: Response) =>
      res.sendFile(resolve(webRoot, 'sandbox.html')),
    );
  app.use(serveStatic(webRoot, { index: false }));
  app.close = lifecycle.wrapClose(app.close.bind(app));
  app.enableShutdownHooks();
  await lifecycle.initialize(
    () => app.init(),
    () => app.close(),
  );
  return app;
}
