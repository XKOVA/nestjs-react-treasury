import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  Param,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { SessionService } from '../auth/session.service.js';
type BodySchema = Extract<
  Parameters<typeof ApiBody>[0],
  { schema: unknown }
>['schema'];
import {
  loginSchema,
  proposalInputSchema,
  intentSchema,
} from '@starter/contracts';
import { TreasuryService } from '../vaults/treasury.service.js';
/** Preview-only API; every domain call rechecks server session authority. */
@ApiTags('Synthetic preview')
@Controller('api')
export class PreviewController {
  constructor(
    @Inject(TreasuryService) private readonly domain: TreasuryService,
    @Inject(SessionService) private readonly sessions: SessionService,
  ) {}

  /** Safe projection; confidential cookies never enter JSON. */
  @Get('auth/session') session(@Req() req: Request) {
    return this.sessions.projection(req.headers.cookie);
  }
  /** Explicitly selects a fixture identity, never a live staff/member session. */
  @Post('preview/login')
  @ApiBody({
    schema: z.toJSONSchema(loginSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  login(
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader(
      'Set-Cookie',
      this.sessions.login(loginSchema.parse(body).actor, req.headers.cookie),
    );
    return { ok: true };
  }
  /** Revokes only the current fixture session after CSRF validation. */
  @Post('auth/logout') logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    this.sessions.actor(req);
    res.setHeader('Set-Cookie', this.sessions.logout(req.headers.cookie));
    return { ok: true };
  }
  /** Scope-filtered snapshot; IDs and roles are resolved server-side. */
  @Get('snapshot') snapshot(@Req() req: Request) {
    return this.domain.snapshot(this.sessions.actor(req));
  }
  /** Validates input and simulates one permitted domain transition; grants no real authority. */
  @Post('proposals')
  @ApiBody({
    schema: z.toJSONSchema(proposalInputSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  propose(
    @Req() req: Request,
    @Body() body: unknown,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    this.domain.propose(
      this.sessions.actor(req),
      proposalInputSchema.parse(body),
      key,
    );
    return { ok: true };
  }
  /** Validates input and simulates one permitted domain transition; grants no real authority. */
  @Post('preview/proposals/:id/approve')
  @ApiBody({
    schema: z.toJSONSchema(intentSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  approve(
    @Req() req: Request,
    @Body() body: unknown,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    this.domain.approve(
      this.sessions.actor(req),
      z.uuid().parse(id),
      intentSchema.parse(body).digest,
    );
    return { ok: true };
  }
  /** Validates input and simulates one permitted domain transition; grants no real authority. */
  @Post('preview/proposals/:id/submit')
  @ApiBody({
    schema: z.toJSONSchema(intentSchema, {
      target: 'openapi-3.0',
    }) as BodySchema,
  })
  submit(
    @Req() req: Request,
    @Body() body: unknown,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    this.domain.submit(
      this.sessions.actor(req),
      z.uuid().parse(id),
      intentSchema.parse(body).digest,
      key,
    );
    return { ok: true };
  }
  /** Validates input and simulates one permitted domain transition; grants no real authority. */
  @Post('preview/vault/advance-nonce')
  advance(
    @Req() req: Request,
    @Body() body: unknown,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    z.object({}).strict().parse(body);
    this.domain.advanceNonce(this.sessions.actor(req));
    return { ok: true };
  }
  /** Reads only authorized fixture resources. */
  @Get('proposals/:id')
  detail(
    @Req() req: Request,
    @Body() body: unknown,
    @Param('id') id: string,
    @Headers('idempotency-key') key: string,
  ) {
    return this.domain.detail(this.sessions.actor(req), z.uuid().parse(id));
  }
}
