import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { expect } from 'vitest';
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import {
  encodeFunctionData,
  erc20Abi,
  parseAbi,
  hashTypedData,
  recoverTypedDataAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import type { WorkforceRuntimeSettings } from '../../apps/api/src/sandbox/config.js';
import { ledgerFixture } from './ledger-fixture.js';
import { decodeSafeData } from '../../apps/api/src/sandbox/product.js';

const random = () => randomBytes(32).toString('base64url');
const stable = (value: unknown): string =>
  JSON.stringify(value, (_k, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
type Safe = ReturnType<typeof safeData>;
function safeData(safe: string, target: string, data: string, nonce: string) {
  return {
    domain: { chainId: 43113, verifyingContract: safe },
    primaryType: 'SafeTx',
    types: {
      SafeTx: [
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'data', type: 'bytes' },
        { name: 'operation', type: 'uint8' },
        { name: 'safeTxGas', type: 'uint256' },
        { name: 'baseGas', type: 'uint256' },
        { name: 'gasPrice', type: 'uint256' },
        { name: 'gasToken', type: 'address' },
        { name: 'refundReceiver', type: 'address' },
        { name: 'nonce', type: 'uint256' },
      ],
    },
    message: {
      to: target,
      value: '0',
      data,
      operation: 0,
      safeTxGas: '0',
      baseGas: '0',
      gasPrice: '0',
      gasToken: `0x${'0'.repeat(40)}`,
      refundReceiver: `0x${'0'.repeat(40)}`,
      nonce,
    },
  };
}

/** Complete controlled provider/API double; actual public SDK, signed JWTs and ECDSA are exercised by the BFF tests. */
export async function workforceUpstream(
  starter: 'treasury' | 'token-issuer',
  databaseUrl: string,
  apiOrigin = 'https://sandbox-api.xkova.com',
  signingOrigin = 'https://sign.xkova.com',
) {
  const issuer = 'https://workforce-provider.example/';
  const key = await generateKeyPair('RS256');
  const jwk = {
    ...(await exportJWK(key.publicKey)),
    kid: 'workforce-fixture',
    use: 'sig',
    alg: 'RS256',
  };
  const chainId = randomUUID(),
    chain = {
      ref: '43113',
      kind: 'evm' as const,
      is_testnet: true,
      name: 'Controlled Fuji',
      native_symbol: 'AVAX',
    };
  const vaultId = 'vlt_A1b2C3d4E5f6G7h8J9k0L1',
    tokenId = 'ctk_B1c2D3e4F5g6H7j8K9m0N1',
    assetId = 'tsa_D1e2F3g4H5j6K7l8M9n0P1';
  const safe = `0x${'2'.repeat(40)}`,
    erc20 = `0x${'3'.repeat(40)}`;
  const settings: WorkforceRuntimeSettings = {
    apiUrl: apiOrigin,
    signingOrigin,
    origin: `https://localhost:${starter === 'treasury' ? 5445 : 5446}`,
    starter,
    databaseUrl,
    encryptionKey: randomBytes(32),
    csrfSecret: randomBytes(32),
    provider: {
      provider: 'auth0',
      issuer,
      clientId: 'fixture-workforce-client',
      clientSecret: 'SPS_SECRET_SENTINEL',
      jwksUri: `${issuer}jwks`,
      apiKey: 'xkv_test_controlled_workforce',
      workforceKey: `xkova_wf_${random()}`,
      applicationId: randomUUID(),
      tenantId: randomUUID(),
      workspaceId: randomUUID(),
      providerNamespace: 'fixture-workforce',
      allowedChainRefs: [chain.ref],
      walletOrigins: [],
      issuerAdminSafeAddress: safe,
      creationChains: [{ id: chainId, ref: '43113', name: 'Controlled Fuji' }],
      actionPolicy: {
        requiredAcrValues: [],
        requiredAmrValues: ['phr'],
        maxAuthAgeSeconds: 120,
        qualificationReference: 'synthetic-receipt-not-vendor-qualification',
      },
    },
  };
  const actors = [
    {
      subject: 'fixture-alice',
      staffId: 'stf_C1d2E3f4G5h6J7k8L9n0P1',
      canonicalId: randomUUID(),
      personId: randomUUID(),
      account: privateKeyToAccount(`0x${randomBytes(32).toString('hex')}`),
    },
    {
      subject: 'fixture-bob',
      staffId: 'stf_D1e2F3g4H5j6K7l8M9n0P1',
      canonicalId: randomUUID(),
      personId: randomUUID(),
      account: privateKeyToAccount(`0x${randomBytes(32).toString('hex')}`),
    },
  ];
  const metrics = {
    providerExchanges: 0,
    sessionExchanges: 0,
    grants: 0,
    provisions: 0,
    registrations: 0,
    admissions: 0,
    drafts: 0,
    holds: 0,
    signatures: 0,
    executions: 0,
    /** XKOVA workforce session status reads (the SDK's per-resolution validation). */
    sessionChecks: 0,
  };
  const codes = new Map<
    string,
    {
      nonce: string;
      challenge: string;
      redirect: string;
      actor: number;
      amr: string[];
      authTime: number;
    }
  >();
  const transactions = new Map<string, { nonce: string; attempt?: string }>();
  type Material = {
    session_token: string;
    refresh_token: string;
    refresh_attempt_token: string;
    session: Record<string, unknown>;
  };
  const sessions = new Map<string, Material>(),
    exchangeAttempts = new Map<string, Material>();
  type Guard = {
    actor: number;
    sessionId: string;
    request: string;
    review: Record<string, unknown>;
    digest: string;
    nonce?: string;
    used?: boolean;
    expiresAt: string;
  };
  const guards = new Map<string, Guard>(),
    grants = new Map<string, Guard>();
  const wallets = new Map<
    number,
    {
      id: string;
      staff_id: string;
      address: string | null;
      state: string;
      provider_resolution: string;
      created_at: string;
      updated_at: string;
    }
  >();
  type Enrollment = { actor: number; used?: boolean };
  const hostedOperations = new Map<
    string,
    { actor: number; resource: string; used?: boolean }
  >();
  function hostedLaunch(id: string) {
    return Response.json({
      hosted_action_id: id,
      launch_url: `${signingOrigin}/workforce#fixture`,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    });
  }
  const enrollments = new Map<string, Enrollment>();
  type Proposal = {
    id: string;
    kind?: 'transfer' | 'add_signer' | 'remove_signer' | 'change_threshold';
    to_address: string;
    amount: string;
    state: string;
    typed: Safe;
    hash: string;
    signatures: {
      signer_staff_id: string;
      signer_address: string;
      signed_at: string;
    }[];
    confirmed_at: string | null;
    execute_tx_hash: string | null;
  };
  const proposals = new Map<string, Proposal>();
  type TokenOperation = {
    id: string;
    kind: string;
    status: string;
    typed: Safe;
    hash: string;
    to: string | null;
    amount: string | null;
    addresses: string[] | null;
    signatures: { signer: string; signed_at: string }[];
  };
  const tokenOperations = new Map<string, TokenOperation>();
  let tokenPaused = false,
    tokenSupply = 0n;
  const allowlist = new Set<string>();
  const tokenProjection = (op: TokenOperation) => ({
    id: op.id,
    customer_token_id: tokenId,
    chain,
    kind: op.kind,
    status: op.status,
    to: op.to,
    amount: op.amount,
    role: null,
    account: null,
    addresses: op.addresses,
    access_registry_proxy_address: null,
    safe_tx_hash: op.hash,
    threshold: 2,
    signatures: op.signatures,
    threshold_met: op.signatures.length >= 2,
    tx_hash: op.status === 'pending_sign' ? null : `0x${'8'.repeat(64)}`,
    typed_data: op.typed,
    authority_id: null,
    amount_cap_raw: null,
    function_name: null,
    module_typed_data: null,
    module_tx_hash: null,
    forward_request_typed_data: null,
    from: null,
    raw_contract: null,
    raw_function: null,
    raw_args: null,
    failure_reason_code: null,
    failure_reason_detail: null,
    failure_retryable: false,
    created_at: now(),
    updated_at: now(),
  });
  let balance = 100_000_000n;
  const controls = {
    grantAmr: ['phr'],
    failAfterDraft: false,
    failAfterSessionExchange: false,
    failAfterGrant: false,
    provisionFailure: 'none' as 'none' | 'pending' | 'generic',
    pendingWalletRead: 'own' as 'own' | 'foreign' | 'unavailable',
    actionNonceMismatch: false,
    holdProduct: false,
    revokeActor: -1,
    /** Delays the workforce session status endpoint to model a slow upstream validation. */
    sessionDelayMs: 0,
    /** Controlled exact registration/provider allowlist; never a live readback. */
    callbackUris: null as string[] | null,
  };
  const now = () => new Date().toISOString();
  const error = (status: number, code = 'fixture_denied', details?: unknown) =>
    Response.json(
      {
        code,
        message: 'Controlled upstream failure',
        correlation_id: randomUUID(),
        ...(details ? { details } : {}),
      },
      { status },
    );
  const actorFor = (material: Material) =>
    actors.findIndex((a) => a.staffId === material.session.staff_id);
  const projection = (p: Proposal) => ({
    id: p.id,
    treasury_wallet_id: vaultId,
    chain,
    initiated_by_staff_id: actors[0]!.staffId,
    kind: p.kind ?? 'transfer',
    to_address: p.to_address,
    asset_token_address: erc20,
    amount: p.amount,
    safe_nonce: p.typed.message.nonce,
    safe_tx_hash: p.hash,
    state: p.state,
    memo: '',
    signatures: p.signatures,
    threshold: 2,
    threshold_met: p.signatures.length >= 2,
    signing_context: {
      eip712_typed_data: p.typed,
      signers_pending: actors
        .filter(
          (a) => !p.signatures.some((s) => s.signer_staff_id === a.staffId),
        )
        .map((a) => a.staffId),
      signers_signed: p.signatures.map((s) => s.signer_staff_id),
    },
    execute_tx_hash: p.execute_tx_hash,
    failure_reason_code: null,
    failure_reason_detail: null,
    failure_retryable: false,
    created_at: now(),
    executed_at: p.execute_tx_hash ? now() : null,
    confirmed_at: p.confirmed_at,
  });

  let revenue = false;
  const currentVault = () => ({
    id: vaultId,
    tenant_id: settings.provider.tenantId,
    chain_id: chainId,
    chain,
    address: safe,
    name: 'Controlled 2-of-2 Vault',
    threshold: 2,
    state: 'active',
    is_revenue_treasury: revenue,
    signers: [],
    deploy_tx_hash: null,
    created_at: now(),
    updated_at: now(),
  });
  // Safe OwnerManager public ABI; fixture calldata is signed by the same independent test owners.
  // https://github.com/safe-global/safe-smart-account/blob/v1.4.1/contracts/base/OwnerManager.sol
  const ownerAbi = parseAbi([
    'function addOwnerWithThreshold(address owner,uint256 threshold)',
    'function removeOwner(address prevOwner,address owner,uint256 threshold)',
    'function changeThreshold(uint256 threshold)',
  ]);
  const ledger = ledgerFixture(settings, chainId, chain, (command) => {
    expect(command.resource_id).toBe(vaultId);
    if (command.operation === 'treasury.revenue.designate') {
      revenue = true;
      return currentVault();
    }
    let data: `0x${string}`, kind: NonNullable<Proposal['kind']>;
    if (command.operation === 'treasury.signer.add') {
      kind = 'add_signer';
      data = encodeFunctionData({
        abi: ownerAbi,
        functionName: 'addOwnerWithThreshold',
        args: [actors[1]!.account.address, 2n],
      });
    } else if (command.operation === 'treasury.signer.remove') {
      kind = 'remove_signer';
      data = encodeFunctionData({
        abi: ownerAbi,
        functionName: 'removeOwner',
        args: [actors[0]!.account.address, actors[1]!.account.address, 1n],
      });
    } else {
      kind = 'change_threshold';
      data = encodeFunctionData({
        abi: ownerAbi,
        functionName: 'changeThreshold',
        args: [BigInt(command.request_body.threshold)],
      });
    }
    const typed = safeData(safe, safe, data, String(proposals.size)),
      proposal: Proposal = {
        id: `trf_${randomBytes(20).toString('hex').slice(0, 22)}`,
        kind,
        to_address: safe,
        amount: '0',
        state: 'drafted',
        typed,
        hash: hashTypedData(decodeSafeData(typed)),
        signatures: [],
        confirmed_at: null,
        execute_tx_hash: null,
      };
    proposals.set(proposal.id, proposal);
    return { wallet: currentVault(), draft_transfer_id: proposal.id };
  });
  const signatureCache = new Map<string, unknown>();
  /** Published draft idempotency (same key + body returns the draft; different body is 409). */
  const draftCache = new Map<string, { body: string; id: string }>();
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const body = init?.body
      ? Object.fromEntries(new URLSearchParams(String(init.body)))
      : {};
    if (url.origin === new URL(issuer).origin) {
      if (url.pathname === '/.well-known/openid-configuration')
        return Response.json({
          issuer,
          authorization_endpoint: `${issuer}authorize`,
          token_endpoint: `${issuer}token`,
          jwks_uri: `${issuer}jwks`,
          response_types_supported: ['code'],
          id_token_signing_alg_values_supported: ['RS256'],
          subject_types_supported: ['public'],
          token_endpoint_auth_methods_supported: ['client_secret_post'],
          authorization_response_iss_parameter_supported: true,
        });
      if (url.pathname === '/jwks') return Response.json({ keys: [jwk] });
      if (url.pathname === '/token') {
        metrics.providerExchanges++;
        const code = codes.get(String(body.code));
        if (!code) return error(400);
        codes.delete(String(body.code));
        expect(
          createHash('sha256')
            .update(String(body.code_verifier))
            .digest('base64url'),
        ).toBe(code.challenge);
        expect(body.redirect_uri).toBe(code.redirect);
        expect(body.client_secret).toBe(settings.provider.clientSecret);
        const proof = await new SignJWT({
          nonce: code.nonce,
          auth_time: code.authTime,
          amr: code.amr,
        })
          .setProtectedHeader({ alg: 'RS256', kid: 'workforce-fixture' })
          .setIssuer(issuer)
          .setAudience(settings.provider.clientId)
          .setSubject(actors[code.actor]!.subject)
          .setIssuedAt()
          .setExpirationTime('5m')
          .sign(key.privateKey);
        return Response.json({
          access_token: 'fixture-unused-provider-access',
          token_type: 'Bearer',
          id_token: proof,
          expires_in: 300,
        });
      }
      throw new Error('Unexpected controlled provider route');
    }
    expect(url.origin).toBe(settings.apiUrl);
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe(
      `Bearer ${settings.provider.apiKey}`,
    );
    expect(headers.get('X-XKOVA-Workforce-Key')).toBe(
      settings.provider.workforceKey,
    );
    expect(headers.has('Cookie')).toBe(false);
    expect(headers.has('X-Member-Session-Id')).toBe(false);
    expect(headers.has('X-Account-Holder-Id')).toBe(false);
    const payload = init?.body ? JSON.parse(String(init.body)) : {};
    const path = url.pathname.replace(/^\/v1/, '');
    if (path === '/workforce-auth/status') {
      return Response.json({
        application_id: settings.provider.applicationId,
        workspace_id: settings.provider.workspaceId,
        name: 'Fixture Workforce Application',
        workspace_mode: 'sandbox',
        ready: true,
      });
    }
    if (path === '/workforce-auth/transactions') {
      if (
        controls.callbackUris &&
        !controls.callbackUris.includes(payload.redirect_uri)
      )
        return error(403, 'fixture_callback_not_registered');
      const id = randomUUID(),
        nonce = random();
      transactions.set(id, { nonce });
      return Response.json({
        transaction_id: id,
        nonce,
        issuer,
        audience: settings.provider.clientId,
        authorization_endpoint: `${issuer}authorize`,
        max_auth_age_seconds: 300,
        required_acr_values: [],
        expires_at: new Date(Date.now() + 240_000).toISOString(),
      });
    }
    if (path === '/workforce-auth/exchange') {
      metrics.sessionExchanges++;
      const prior = exchangeAttempts.get(payload.exchange_attempt_id);
      if (prior) return Response.json(prior);
      const transaction = transactions.get(payload.transaction_id);
      if (!transaction || transaction.nonce !== payload.nonce)
        return error(403);
      const { payload: proof } = await jwtVerify(
        payload.proof_token,
        key.publicKey,
        { issuer, audience: settings.provider.clientId, algorithms: ['RS256'] },
      );
      if (proof.nonce !== transaction.nonce) return error(403);
      const actor = actors.find((a) => a.subject === proof.sub);
      if (!actor) return error(403);
      const session = {
        session_id: randomUUID(),
        application_id: settings.provider.applicationId,
        staff_id: actor.staffId,
        person_id: actor.personId,
        tenant_id: settings.provider.tenantId,
        workspace_id: settings.provider.workspaceId,
        provider_namespace: settings.provider.providerNamespace,
        provider_subject: actor.subject,
        roles: ['fixture-proposer', 'fixture-owner'],
        scopes: [],
        creation_operations: [...ledger.controls.creationOperations],
        resource_grants: {
          treasury_wallet_ids: [
            vaultId,
            ...ledger.grants(actors.indexOf(actor)).vaults,
          ],
          customer_token_ids: [
            tokenId,
            ...ledger.grants(actors.indexOf(actor)).tokens,
          ],
        },
        action_authorization_enabled: true,
        expires_at: new Date(Date.now() + 240_000).toISOString(),
        absolute_expires_at: new Date(Date.now() + 240_000).toISOString(),
      };
      const material = {
        session_token: `xwfs_${random()}`,
        refresh_token: `xwfr_${random()}`,
        refresh_attempt_token: `xwfa_${random()}`,
        session,
      };
      sessions.set(material.session_token, material);
      exchangeAttempts.set(payload.exchange_attempt_id, material);
      if (controls.failAfterSessionExchange) {
        controls.failAfterSessionExchange = false;
        throw new Error('Controlled accepted session-response loss');
      }
      return Response.json(material);
    }
    if (path === '/workforce-auth/sign-out') {
      sessions.delete(payload.session_token);
      return new Response(null, { status: 204 });
    }
    const material = sessions.get(headers.get('X-Workforce-Session') ?? '');
    if (!material) return error(401);
    const actor = actorFor(material);
    if (controls.revokeActor === actor) return error(403);
    if (path === '/workforce-auth/session') {
      metrics.sessionChecks++;
      if (controls.sessionDelayMs)
        await new Promise((resolve) =>
          setTimeout(resolve, controls.sessionDelayMs),
        );
      return Response.json(material.session);
    }
    expect(headers.get('Origin')).toBe(settings.origin);
    const ledgerDirect = await ledger.direct(
      path,
      init?.method ?? 'GET',
      headers,
      payload,
      actor,
      material.session,
    );
    if (ledgerDirect) return ledgerDirect;
    const ledgerRequest = ledger.requestFor(
      headers.get('X-XKOVA-Workforce-Request'),
    );
    if (headers.has('X-XKOVA-Workforce-Request') && !ledgerRequest)
      return error(403);
    if (
      ledgerRequest &&
      init?.method !== 'GET' &&
      !ledger.validate(
        ledgerRequest,
        path,
        init?.method ?? 'GET',
        url.search,
        payload,
        headers.get('Idempotency-Key') ?? '',
        actor,
      )
    )
      return error(403);
    if (path.startsWith('/workforce-auth/actions/')) {
      const parts = path.split('/'),
        locator = parts[3]!,
        guard = guards.get(locator);
      if (!guard || guard.sessionId !== material.session.session_id)
        return error(403);
      if (parts.length === 4)
        return Response.json({
          operation: String(guard.review.path),
          proof_method: 'oidc',
          review: guard.review,
          review_digest: guard.digest,
          expires_at: guard.expiresAt,
        });
      if (parts[4] === 'begin') {
        // Public server9 deliberately binds the fresh provider nonce to this action locator.
        const nonce = controls.actionNonceMismatch ? random() : locator;
        guard.nonce = nonce;
        return Response.json({
          nonce,
          issuer,
          audience: settings.provider.clientId,
          authorization_endpoint: `${issuer}authorize`,
          max_auth_age_seconds: 120,
          required_acr_values: [],
          required_amr_values: ['phr'],
          expires_at: guard.expiresAt,
          review: guard.review,
          review_digest: guard.digest,
        });
      }
      if (parts[4] === 'complete') {
        const { payload: proof } = await jwtVerify(
          payload.proof_token,
          key.publicKey,
          {
            issuer,
            audience: settings.provider.clientId,
            algorithms: ['RS256'],
          },
        );
        if (
          !guard.nonce ||
          payload.nonce !== guard.nonce ||
          proof.nonce !== guard.nonce ||
          proof.sub !== actors[actor]!.subject ||
          !Array.isArray(proof.amr) ||
          !proof.amr.includes('phr') ||
          typeof proof.auth_time !== 'number' ||
          Date.now() / 1000 - proof.auth_time > 120
        )
          return error(403);
        const token = random();
        grants.set(token, guard);
        metrics.grants++;
        if (controls.failAfterGrant) {
          controls.failAfterGrant = false;
          throw new Error('Controlled accepted grant-response loss');
        }
        return Response.json({
          grant_token: token,
          expires_at: new Date(Date.now() + 120_000).toISOString(),
        });
      }
    }
    if (init?.method !== 'GET') {
      const key = headers.get('Idempotency-Key') ?? '';
      const request = stable({
        path,
        method: init?.method,
        body: payload,
        key,
        query: url.search,
        requestId: ledgerRequest?.receipt.request_id ?? null,
        approvalVersion: ledgerRequest?.receipt.approval?.version ?? null,
      });
      // Financial replay is service-owned; wallet admissions are never response-cached.
      if (
        path === '/treasury/wallets/' + vaultId + '/transfers' &&
        signatureCache.has(key)
      )
        return Response.json(signatureCache.get(key));
      const grant = grants.get(
        headers.get('X-XKOVA-Human-Authorization') ?? '',
      );
      if (
        !grant ||
        grant.used ||
        grant.request !== request ||
        grant.sessionId !== material.session.session_id
      ) {
        const locator = random(),
          review = {
            method: init?.method,
            path,
            body: payload,
            idempotency_key: key,
            query: url.search,
            request_id: ledgerRequest?.receipt.request_id ?? null,
            approval_version: ledgerRequest?.receipt.approval?.version ?? null,
          },
          digest = createHash('sha256').update(stable(review)).digest('hex');
        guards.set(locator, {
          actor,
          sessionId: String(material.session.session_id),
          request,
          review,
          digest,
          expiresAt: new Date(Date.now() + 120000).toISOString(),
        });
        return error(403, 'human_authorization_required', {
          authorization_token: locator,
          operation: 'fixture.action',
          proof_method: 'external_oidc',
          review: {
            version: 1,
            operation: 'fixture.action',
            method: init?.method ?? 'POST',
            path,
            workspace_type: 'sandbox',
            request: payload,
          },
          review_digest: digest,
          expires_at: new Date(Date.now() + 120000).toISOString(),
        });
      }
      grant.used = true;
      if (ledgerRequest) return ledger.execute(ledgerRequest);
      if (
        controls.holdProduct &&
        (path.startsWith('/treasury/') || path.startsWith('/tokenization/'))
      ) {
        metrics.holds++;
        return Response.json(
          {
            status: 'pending_approval',
            pending_approval_request_id: randomUUID(),
          },
          { status: 202 },
        );
      }
    }
    if (path === '/workforce-auth/me/wallets' && init?.method === 'GET') {
      const wallet = wallets.get(actor);
      if (wallet && controls.pendingWalletRead === 'unavailable')
        return error(503);
      return Response.json({
        data: wallet
          ? [
              {
                ...wallet,
                ...(controls.pendingWalletRead === 'foreign'
                  ? { staff_id: actors[1 - actor]!.staffId }
                  : {}),
              },
            ]
          : [],
      });
    }
    if (path === '/workforce-auth/me/wallets/provision') {
      metrics.provisions++;
      let wallet = wallets.get(actor);
      if (!wallet) {
        wallet = {
          id: `mpc_${actor === 0 ? 'E1f2G3h4J5k6L7m8N9p0Q1' : 'F1g2H3j4K5l6M7n8P9q0R1'}`,
          staff_id: actors[actor]!.staffId,
          address: null,
          state: 'pending_provisioning',
          provider_resolution: 'pending',
          created_at: now(),
          updated_at: now(),
        };
        wallets.set(actor, wallet);
      }
      if (controls.provisionFailure === 'pending')
        return error(503, 'staff_mpc_provisioning_pending', {
          retry_after_seconds: 1,
        });
      if (controls.provisionFailure === 'generic') return error(503);
      const id = randomUUID();
      enrollments.set(id, { actor });
      return hostedLaunch(id);
    }
    if (path === '/workforce-auth/me/wallets/register') {
      const enrollment = enrollments.get(payload.hosted_action_id);
      if (!enrollment || enrollment.actor !== actor || enrollment.used)
        return error(403);
      enrollment.used = true;
      const wallet = wallets.get(actor)!;
      wallet.address = actors[actor]!.account.address;
      wallet.state = 'active';
      wallet.provider_resolution = 'resolved';
      metrics.registrations++;
      return Response.json(wallet);
    }
    if (
      path.startsWith('/workforce-auth/me/wallets/hosted/') &&
      init?.method === 'GET'
    ) {
      const id = path.split('/').at(-1)!;
      const action = enrollments.get(id) ?? hostedOperations.get(id);
      if (!action || action.actor !== actor) return error(403);
      return Response.json({ status: action.used ? 'completed' : 'signed' });
    }
    if (path === '/workforce-auth/me/wallets/signing-bootstrap') {
      const proposal = proposals.get(payload.resource_id),
        operation = tokenOperations.get(payload.resource_id);
      const wallet = wallets.get(actor);
      const hash = proposal?.hash ?? operation?.hash,
        nonce = proposal?.typed.message.nonce ?? operation?.typed.message.nonce;
      if (
        (!proposal && !operation) ||
        !wallet?.address ||
        wallet.state !== 'active' ||
        payload.expected_safe_tx_hash !== hash ||
        payload.expected_safe_nonce !== nonce ||
        payload.purpose !==
          (starter === 'treasury' ? 'treasury' : 'rwa_tokenization')
      )
        return error(403);
      metrics.admissions++;
      const id = randomUUID();
      hostedOperations.set(id, { actor, resource: payload.resource_id });
      return hostedLaunch(id);
    }
    if (path === '/workforce-auth/me/wallets/hosted/signatures') {
      const action = hostedOperations.get(payload.hosted_action_id);
      if (!action || action.actor !== actor || action.used) return error(403);
      const proposal = proposals.get(action.resource);
      const operation = tokenOperations.get(action.resource);
      const typed = proposal?.typed ?? operation?.typed;
      if (!typed) return error(404);
      const account = actors[actor]!.account;
      const review = decodeSafeData(typed);
      const signature = await account.signTypedData(review);
      const recovered = await recoverTypedDataAddress({ ...review, signature });
      if (recovered.toLowerCase() !== account.address.toLowerCase())
        return error(403);

      // The hosted endpoint consumed the exact grant above. The platform applies
      // the retained signature internally without another customer API call.
      if (proposal) {
        if (
          !proposal.signatures.some(
            (entry) => entry.signer_staff_id === actors[actor]!.staffId,
          )
        ) {
          proposal.signatures.push({
            signer_staff_id: actors[actor]!.staffId,
            signer_address: recovered,
            signed_at: now(),
          });
          metrics.signatures++;
        }
        proposal.state =
          proposal.signatures.length >= 2
            ? 'ready_to_execute'
            : 'partially_signed';
      }
      if (operation) {
        if (
          !operation.signatures.some(
            (entry) => entry.signer.toLowerCase() === recovered.toLowerCase(),
          )
        ) {
          operation.signatures.push({ signer: recovered, signed_at: now() });
          metrics.signatures++;
        }
        operation.status =
          operation.signatures.length >= 2 ? 'relayed' : 'pending_sign';
      }
      action.used = true;
      return Response.json({ status: 'completed' });
    }
    if (path === '/treasury/wallets/' + vaultId)
      return Response.json(currentVault());
    if (path === '/treasury/wallets/' + vaultId + '/balance')
      return Response.json({
        treasury_wallet_id: vaultId,
        chain_id: chainId,
        balances: [
          {
            asset_id: assetId,
            symbol: 'dUSDC',
            decimals: 6,
            raw: balance.toString(),
            formatted: (balance / 1_000_000n).toString(),
            available: true,
          },
        ],
        fetched_at: now(),
      });
    if (path === '/treasury/assets')
      return Response.json({
        data: [
          {
            id: assetId,
            chain_id: chainId,
            token_address: erc20,
            symbol: 'dUSDC',
            name: 'Controlled dUSDC',
            decimals: 6,
            is_stable: true,
            added_at: now(),
          },
        ],
      });
    if (path === '/treasury/wallets/' + vaultId + '/transfers') {
      if (init?.method === 'GET')
        return Response.json({
          data: [...proposals.values()].map(projection),
          next_cursor: null,
          has_more: false,
        });
      const draftKey = headers.get('Idempotency-Key');
      const cached = draftKey ? draftCache.get(draftKey) : undefined;
      if (cached) {
        if (cached.body !== String(init?.body))
          return Response.json(
            {
              code: 'idempotency_conflict',
              message: 'Controlled conflict',
              correlation_id: 'corr-idempotency',
            },
            { status: 409 },
          );
        return Response.json(projection(proposals.get(cached.id)!));
      }
      const typed = safeData(
        safe,
        erc20,
        encodeFunctionData({
          abi: erc20Abi,
          functionName: 'transfer',
          args: [payload.to, BigInt(payload.amount)],
        }),
        '0',
      );
      const hash = hashTypedData(decodeSafeData(typed));
      const id = `trf_${proposals.size === 0 ? 'G1h2J3k4L5m6N7p8Q9r0S1' : 'H1j2K3l4M5n6P7q8R9s0T1'}`;
      const proposal = {
        id,
        to_address: payload.to,
        amount: payload.amount,
        state: 'drafted',
        typed,
        hash,
        signatures: [],
        confirmed_at: null,
        execute_tx_hash: null,
      };
      proposals.set(id, proposal);
      if (draftKey) draftCache.set(draftKey, { body: String(init?.body), id });
      metrics.drafts++;
      const result = projection(proposal);
      signatureCache.set(headers.get('Idempotency-Key')!, result);
      if (controls.failAfterDraft) {
        controls.failAfterDraft = false;
        throw new Error('Controlled accepted-response loss');
      }
      return Response.json(result);
    }
    if (path.startsWith('/treasury/transfers/')) {
      const parts = path.split('/'),
        id = parts[3],
        action = parts[4],
        proposal = proposals.get(id!);
      if (!proposal) return error(404);
      if (!action) return Response.json(projection(proposal));
      if (action === 'execute') {
        if (proposal.signatures.length < 2) return error(409);
        metrics.executions++;
        proposal.state = 'submitted';
        proposal.execute_tx_hash = `0x${'9'.repeat(64)}`;
        return Response.json(projection(proposal));
      }
    }

    if (path === `/tokenization/tokens/${tokenId}` && init?.method === 'GET')
      return Response.json({
        id: tokenId,
        standard: 'erc20',
        symbol: 'CTL',
        name: 'Controlled Token',
        decimals: 6,
        status: tokenPaused ? 'paused' : 'active',
        chain_id: chainId,
        chain,
        token_proxy_address: erc20,
        access_registry_proxy_address: `0x${'4'.repeat(40)}`,
        access_control: 'allowlist',
        created_at: now(),
      });
    if (
      path === `/tokenization/tokens/${tokenId}/operations` &&
      init?.method === 'GET'
    )
      return Response.json({
        data: [...tokenOperations.values()].map(tokenProjection),
      });
    if (path.startsWith(`/tokenization/tokens/${tokenId}/operations/`)) {
      const parts = path.split('/'),
        id = parts[5]!,
        action = parts[6],
        operation = tokenOperations.get(id);
      if (!operation) return error(404);
      if (!action) return Response.json(tokenProjection(operation));
    }
    if (
      path.startsWith(`/tokenization/tokens/${tokenId}/`) &&
      init?.method === 'POST'
    ) {
      const action = path.slice(`/tokenization/tokens/${tokenId}/`.length);
      const kind =
        action === 'access-list/add'
          ? 'access_list_add'
          : action === 'access-list/remove'
            ? 'access_list_remove'
            : action;
      if (
        ![
          'mint',
          'pause',
          'unpause',
          'access_list_add',
          'access_list_remove',
        ].includes(kind)
      )
        return error(404);
      if (kind === 'mint' && tokenPaused) return error(409);
      const amount = kind === 'mint' ? String(payload.amount) : null,
        to = kind === 'mint' ? String(payload.to) : null;
      const data =
        kind === 'mint'
          ? encodeFunctionData({
              abi: [
                {
                  type: 'function',
                  name: 'mint',
                  stateMutability: 'nonpayable',
                  inputs: [
                    { name: 'to', type: 'address' },
                    { name: 'amount', type: 'uint256' },
                  ],
                  outputs: [],
                },
              ],
              functionName: 'mint',
              args: [to as `0x${string}`, BigInt(amount!)],
            })
          : '0x12345678';
      const typed = safeData(safe, erc20, data, String(tokenOperations.size)),
        hash = hashTypedData(decodeSafeData(typed));
      const id = `tkop_${String(tokenOperations.size).padStart(22, 'T')}`;
      const operation: TokenOperation = {
        id,
        kind,
        status: 'pending_sign',
        typed,
        hash,
        to,
        amount,
        addresses: payload.addresses ?? null,
        signatures: [],
      };
      tokenOperations.set(id, operation);
      return Response.json({
        operation_id: id,
        safe_tx_hash: hash,
        typed_data: typed,
        status: operation.status,
      });
    }
    throw new Error('Unexpected controlled XKOVA route');
  };
  return {
    settings,
    ledger,
    chainId,
    chain,
    actors,
    metrics,
    controls,
    resolvePendingWallet(actor: number) {
      const wallet = wallets.get(actor);
      if (!wallet || wallet.state !== 'pending_provisioning')
        throw new Error('Controlled pending wallet is missing');
      wallet.provider_resolution = 'resolved';
    },
    fetchImpl,
    vaultId,
    tokenId,
    assetId,
    proposals,
    tokenOperations,
    tokenState: () => ({
      paused: tokenPaused,
      supply: tokenSupply.toString(),
      allowed: [...allowlist],
    }),
    confirmToken(id: string) {
      const op = tokenOperations.get(id)!;
      if (op.status !== 'relayed')
        throw new Error('Controlled token operation was not relayed');
      op.status = 'confirmed';
      if (op.kind === 'mint') tokenSupply += BigInt(op.amount!);
      if (op.kind === 'pause') tokenPaused = true;
      if (op.kind === 'unpause') tokenPaused = false;
      if (op.kind === 'access_list_add')
        op.addresses?.forEach((v) => allowlist.add(v.toLowerCase()));
      if (op.kind === 'access_list_remove')
        op.addresses?.forEach((v) => allowlist.delete(v.toLowerCase()));
    },
    /** Acts only as the controlled provider's authorization response, never a real Auth0/Cognito result. */
    authorize(
      authorizationUrl: string,
      actor: number,
      options: { amr?: string[]; authTime?: number } = {},
    ) {
      const launch = new URL(authorizationUrl);
      expect(launch.origin).toBe(new URL(issuer).origin);
      expect(launch.searchParams.get('code_challenge_method')).toBe('S256');
      const code = randomUUID(),
        redirect = launch.searchParams.get('redirect_uri')!,
        nonce = launch.searchParams.get('nonce')!;
      if (controls.callbackUris && !controls.callbackUris.includes(redirect))
        throw new Error('Controlled provider callback is not registered');
      codes.set(code, {
        actor,
        nonce,
        redirect,
        challenge: launch.searchParams.get('code_challenge')!,
        amr:
          options.amr ??
          (launch.searchParams.get('prompt') === 'login'
            ? controls.grantAmr
            : []),
        authTime: options.authTime ?? Math.floor(Date.now() / 1000),
      });
      const callback = new URL(redirect);
      callback.searchParams.set('code', code);
      callback.searchParams.set('state', launch.searchParams.get('state')!);
      callback.searchParams.set('iss', issuer);
      return callback;
    },
    /** Controlled authoritative upstream confirmation; this does not contact a chain. */
    confirm(id: string) {
      const proposal = proposals.get(id)!;
      if (proposal.state !== 'submitted')
        throw new Error('Controlled proposal was not submitted');
      proposal.state = 'confirmed';
      proposal.confirmed_at = now();
      if (!proposal.kind || proposal.kind === 'transfer')
        balance -= BigInt(proposal.amount);
    },
    invalidate(id: string) {
      const p = proposals.get(id)!;
      p.typed = { ...p.typed, message: { ...p.typed.message, nonce: '1' } };
      p.hash = hashTypedData(decodeSafeData(p.typed));
    },
  };
}
