import { useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import {
  ledgerSetup,
  type LedgerCommand,
  signingReview,
  type SigningReview,
  type WorkforceProviderId,
} from '@starter/contracts';
import {
  InformationDialog,
  useNotifications,
} from '../components/Notifications.js';
import { TourControls, useDemoTour } from '../components/DemoTour.js';
import {
  workforceRequest,
  WorkforceRequestError,
  WorkforceRequestInterrupted,
  runtimeSchema,
  sessionSchema,
  snapshotSchema,
  workSchema,
  workforceUnits,
  type WorkforceSession,
  type WorkforceSnapshot,
  type SavedWork,
} from './client.js';
import { WorkforceSidebar } from './Sidebar.js';
import { ProductWorkspace } from './ProductWorkspace.js';
import { LedgerWorkspace, LedgerRequest } from './LedgerWorkspace.js';
import { workforceTour } from './tour.js';

/** Sign-in label for the configured provider. `oidc` covers any other OpenID Connect provider. */
function providerLabel(provider: WorkforceProviderId) {
  return provider === 'auth0'
    ? 'Auth0'
    : provider === 'cognito'
      ? 'Cognito'
      : 'Single Sign-On';
}

/** Real sandbox staff journey. Every mutation is explicit; safe server state alone advances the guide. */
/** A saved product draft is the only unresolved work this app can recover with its retained key. */
function isDraftWork(work: SavedWork) {
  return (
    work.kind === 'product' &&
    z
      .object({ kind: z.literal('draft-transfer') })
      .passthrough()
      .safeParse(work.request).success
  );
}

export function WorkforceApp() {
  const notices = useNotifications();
  const [runtime, setRuntime] = useState<z.infer<typeof runtimeSchema>>(),
    [session, setSession] = useState<WorkforceSession>(null),
    [snapshot, setSnapshot] = useState<WorkforceSnapshot>(),
    [work, setWork] = useState<SavedWork>(),
    [ledgerWork, setLedgerWork] = useState<SavedWork>(),
    [review, setReview] = useState<SigningReview>(),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false),
    [detail, setDetail] = useState<unknown>(),
    [ceremonyActive, setCeremonyActive] = useState(false);
  const [selected, setSelected] = useState(''),
    [asset, setAsset] = useState(''),
    [amount, setAmount] = useState(''),
    [to, setTo] = useState(''),
    [memo, setMemo] = useState(''),
    [tokenAction, setTokenAction] = useState('mint');
  const generation = useRef(0),
    inFlight = useRef(false),
    controller = useRef<AbortController | null>(null),
    ceremony = useRef<{ popup: Window; navigationDispatched: boolean } | null>(
      null,
    ),
    identity = useRef(''),
    observedOutcome = useRef('');
  const treasury = runtime?.starter === 'treasury';
  const wallets =
    snapshot?.workspace.kind === 'treasury' ? snapshot.workspace.wallets : [];
  const tokens =
    snapshot?.workspace.kind === 'issuer' ? snapshot.workspace.tokens : [];
  const vault = wallets.find((v) => v.id === selected) ?? wallets[0],
    token = tokens.find((v) => v.id === selected) ?? tokens[0];
  const currentAsset =
    vault?.assets.find((v) => v.id === asset) ?? vault?.assets[0];
  const pendingWallet = snapshot?.wallets.find(
    (w) => w.state === 'pending_provisioning',
  );
  const activeWallet = snapshot?.wallets.find(
    (v) => v.state === 'active' && v.providerResolution === 'resolved',
  );
  /** Late responses never restore a prior staff context after an identity change or unmount. */
  function assertIdentity(scope: number) {
    if (scope !== generation.current)
      throw new DOMException('Staff identity changed', 'AbortError');
  }
  async function scopedRequest(
    path: string,
    options: Parameters<typeof workforceRequest>[1] = {},
  ) {
    const scope = generation.current;
    // The client applies the read (20 s) or mutation (60 s) budget; a caller signal only adds an abort.
    const value = await workforceRequest(path, options);
    assertIdentity(scope);
    return value;
  }
  /** The BFF ended the staff session after an upstream rejection: return to sign-in. */
  function endSession() {
    resetIdentity('');
    setSession(null);
    notices.notify({
      kind: 'error',
      title: 'Sign In Again',
      message: 'Your session ended. Sign in again.',
      key: 'session-ended',
    });
  }
  /** Clear private views/inputs and stop local signing; remote cancellation is never inferred. */
  function resetIdentity(staffId: string) {
    generation.current++;
    identity.current = staffId;
    controller.current?.abort();
    ceremony.current?.popup.close();
    setDetail(undefined);
    setSnapshot(undefined);
    setReview(undefined);
    setWork(undefined);
    setLedgerWork(undefined);
    setSelected('');
    setAsset('');
    setAmount('');
    setTo('');
    setMemo('');
    setTokenAction('mint');
    notices.clear();
  }
  const initialRefs = () => {
    const query = new URLSearchParams(location.search);
    return {
      work: query.get('work'),
      review: query.get('review'),
      ledger: query.get('ledger'),
    };
  };
  function saveRef(kind: 'work' | 'review' | 'ledger', value: string) {
    const url = new URL(location.href);
    url.searchParams.set(kind, value);
    url.searchParams.delete('login');
    url.searchParams.delete('authorization');
    history.replaceState(null, '', url.pathname + url.search);
  }
  function redirect(value: unknown) {
    const data = z.object({ authorizationUrl: z.url() }).strict().parse(value);
    const url = new URL(data.authorizationUrl);
    if (url.protocol !== 'https:')
      throw new Error('Unexpected authorization URL');
    location.assign(url.href);
  }
  async function loadWork(ref: string, signal?: AbortSignal) {
    const scope = generation.current;
    const value = workSchema.parse(
      await scopedRequest(`/api/workforce/work/${z.uuid().parse(ref)}`, {
        signal,
      }),
    );
    if (scope !== generation.current)
      throw new DOMException('Session changed', 'AbortError');
    setWork(value);
    if (value.kind === 'ledger') {
      setLedgerWork(value);
      saveRef('ledger', ref);
    }
    saveRef('work', ref);
    const reviewRequest = z
      .object({ reviewRef: z.uuid() })
      .passthrough()
      .safeParse(value.request);
    if (reviewRequest.success) {
      try {
        const saved = signingReview.parse(
          await scopedRequest(
            `/api/workforce/reviews/${reviewRequest.data.reviewRef}`,
            { signal },
          ),
        );
        if (scope !== generation.current)
          throw new DOMException('Session changed', 'AbortError');
        setReview(saved);
        saveRef('review', saved.reference);
      } catch (error) {
        if (
          error instanceof WorkforceRequestError &&
          [403, 404, 409, 410].includes(error.status)
        ) {
          setReview(undefined);
          const url = new URL(location.href);
          url.searchParams.delete('review');
          history.replaceState(null, '', url.pathname + url.search);
        } else throw error;
      }
    }
    return value;
  }
  async function refresh(signal?: AbortSignal) {
    const current = generation.current;
    const actual = sessionSchema.parse(
      await scopedRequest('/api/workforce/session', { signal }),
    );
    if (current !== generation.current) return;
    const identityChanged = identity.current !== (actual?.staffId ?? '');
    if (identityChanged) resetIdentity(actual?.staffId ?? '');
    setSession(actual);
    if (!actual) {
      setSnapshot(undefined);
      return;
    }
    const scope = generation.current;
    // A new staff context owns its bounded read; cleanup of the old polling context must not cancel it.
    const readSignal = identityChanged ? AbortSignal.timeout(15_000) : signal;
    let next: WorkforceSnapshot;
    try {
      next = snapshotSchema.parse(
        await scopedRequest('/api/workforce/workspace', { signal: readSignal }),
      );
    } catch (error) {
      if (scope !== generation.current) return;
      if (!identityChanged) throw error;
      if (error instanceof WorkforceRequestError && error.sessionEnded) {
        endSession();
        return;
      }
      notices.notify({
        kind: 'error',
        title: 'Workspace Could Not Load',
        message:
          'Refresh the current staff workspace. Previous identity data was cleared; no resource authority was inferred.',
        key: 'workforce-workspace',
      });
      return;
    }
    if (scope !== generation.current) return;
    setSnapshot(next);
    const refs = initialRefs();
    try {
      if (refs.work) await loadWork(refs.work, readSignal);
      else if (refs.review) {
        const nextReview = signingReview.parse(
          await scopedRequest(
            `/api/workforce/reviews/${z.uuid().parse(refs.review)}`,
            { signal: readSignal },
          ),
        );
        if (scope === generation.current) setReview(nextReview);
      }
      if (refs.ledger && refs.ledger !== refs.work) {
        try {
          const saved = workSchema.parse(
            await scopedRequest(
              `/api/workforce/work/${z.uuid().parse(refs.ledger)}`,
              { signal: readSignal },
            ),
          );
          if (saved.kind === 'ledger') setLedgerWork(saved);
        } catch (error) {
          if (
            error instanceof WorkforceRequestError &&
            [403, 404, 409, 410].includes(error.status)
          ) {
            setLedgerWork(undefined);
            const url = new URL(location.href);
            url.searchParams.delete('ledger');
            history.replaceState(null, '', url.pathname + url.search);
          } else throw error;
        }
      }
    } catch (error) {
      if (readSignal?.aborted || scope !== generation.current) return;
      if (
        error instanceof WorkforceRequestError &&
        [403, 404, 409, 410].includes(error.status)
      ) {
        setWork(undefined);
        setReview(undefined);
        const url = new URL(location.href);
        url.searchParams.delete('work');
        url.searchParams.delete('review');
        history.replaceState(null, '', url.pathname + url.search);
        notices.notify({
          kind: 'info',
          title: 'Select the Existing Proposal',
          message:
            'The prior private review is unavailable to this staff session. Select the existing proposal to prepare your own review.',
        });
      } else throw error;
    }
  }
  async function run(action: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    controller.current = new AbortController();
    const scope = generation.current;
    for (const key of [
      'workforce-request-result',
      'workforce-request-review',
      'demo-tour',
    ])
      notices.dismiss(key);
    const notice = notices.notify({
      kind: 'pending',
      title: 'Request In Progress',
      key: 'workforce-request',
      message: 'The outcome remains pending until it is verified.',
    });
    try {
      await action();
      notices.dismiss(notice);
    } catch (error) {
      notices.dismiss(notice);
      if (scope !== generation.current) return;
      if (error instanceof WorkforceRequestError && error.sessionEnded) {
        endSession();
        return;
      }
      if (error instanceof WorkforceRequestInterrupted && error.mutation) {
        // The outcome is unknown. Re-read the saved request and workspace only; never send it again.
        const ref = initialRefs().work;
        let state: string | undefined;
        try {
          if (ref && z.uuid().safeParse(ref).success)
            state = (await loadWork(ref)).state;
          await refresh();
        } catch (reason) {
          if (scope !== generation.current) return;
          if (reason instanceof WorkforceRequestError && reason.sessionEnded) {
            endSession();
            return;
          }
        }
        if (scope !== generation.current) return;
        notices.notify({
          kind: 'info',
          key: 'workforce-request-result',
          title: 'Connection Ended Before the Result',
          message: state
            ? `The saved request was re-read and is now ${state}. Continue from it below; nothing was sent again.`
            : 'The current state was re-read and is shown below. Nothing was sent again; check the existing operation before another request.',
        });
        return;
      }
      if (
        error instanceof WorkforceRequestError &&
        error.status === 503 &&
        error.code === 'STAFF_MPC_PROVISIONING_PENDING' &&
        error.workReference
      ) {
        try {
          await loadWork(error.workReference);
          await refresh(); // GET-only observation; never repeat the consumed phase.
        } catch {
          if (scope !== generation.current) return;
          notices.notify({
            kind: 'error',
            title: 'Saved Wallet Status Unavailable',
            message:
              'Refresh the existing saved wallet status before continuing.',
          });
          return;
        }
        if (scope !== generation.current) return;
        notices.notify({
          kind: 'info',
          title: 'Wallet Provisioning Is Pending',
          message:
            'Your existing wallet is being created. Refresh existing state, then explicitly finish setup when it is available.',
        });
        return;
      }
      if (error instanceof WorkforceRequestError && error.workReference) {
        let targetId = 'saved-request';
        try {
          const restored = await loadWork(error.workReference);
          if (restored.kind === 'ledger') targetId = 'saved-ledger-request';
        } catch {
          notices.notify({
            kind: 'error',
            title: 'Saved Review Unavailable',
            message:
              'Refresh the existing saved request. Its authorization and outcome were not inferred.',
          });
          return;
        }
        notices.notify({
          kind: 'info',
          key: 'workforce-request-review',
          title:
            error.code === 'RESOURCE_UNRESOLVED'
              ? 'Original Request Is Unresolved'
              : 'Fresh Authorization Required',
          message:
            error.code === 'RESOURCE_UNRESOLVED'
              ? 'The existing request was restored. Reconcile its outcome before another mutation.'
              : 'Review the exact saved request below, then continue to your provider.',
        });
        requestAnimationFrame(() => {
          if (scope === generation.current)
            document.getElementById(targetId)?.focus();
        });
      } else if ((error as { name?: string })?.name === 'AbortError') {
        notices.notify({
          kind: 'info',
          title: 'Signing Stopped',
          message:
            'Local signing stopped. The saved operation remains available; no settlement was inferred.',
        });
      } else {
        notices.notify({
          kind: 'error',
          title: 'Request Could Not Complete',
          message:
            error instanceof WorkforceRequestError ||
            error instanceof WorkforceRequestInterrupted
              ? error.message
              : 'Refresh the saved state before retrying. Wallet admissions and unknown financial outcomes are never silently replayed.',
          detail:
            'A provider ceremony, signature or accepted request does not establish confirmation. Keep the same saved operation reference when investigating.',
        });
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
      controller.current = null;
    }
  }
  useEffect(() => {
    const abort = new AbortController();
    let mounted = true;
    void (async () => {
      try {
        const actual = runtimeSchema.parse(
          await scopedRequest('/api/workforce/runtime', {
            signal: abort.signal,
          }),
        );
        if (mounted) setRuntime(actual);
        // A transient 503 LOCAL_STATE_BUSY on first load is re-read a bounded number of times (2, 4, 8 s).
        for (let attempt = 0; ; attempt++) {
          try {
            await refresh(abort.signal);
            break;
          } catch (error) {
            if (
              attempt >= 3 ||
              abort.signal.aborted ||
              !(
                error instanceof WorkforceRequestError &&
                (error.busy || error.code === 'UPSTREAM_UNAVAILABLE')
              )
            )
              throw error;
            await new Promise((resolve) =>
              setTimeout(resolve, 2000 * 2 ** attempt),
            );
          }
        }
        if (mounted) setReady(true);
      } catch {
        if (!abort.signal.aborted)
          notices.notify({
            kind: 'error',
            title: 'Sandbox Unavailable',
            message:
              'This page requires the explicitly configured workforce sandbox. Check setup and refresh; no preview fallback was started.',
          });
      }
    })();
    return () => {
      mounted = false;
      generation.current++;
      abort.abort();
      controller.current?.abort();
      ceremony.current?.popup.close();
    };
  }, []);
  useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.has('authorization') || query.has('login'))
      notices.notify({
        kind: 'error',
        title:
          query.get('login') === 'recoverable'
            ? 'Sign-In Completion Pending'
            : 'Authorization Did Not Complete',
        message:
          query.get('login') === 'recoverable'
            ? 'Retry the same saved sign-in callback below. An unknown one-use exchange will not be redeemed again.'
            : 'The fresh proof or session could not be verified. Read the saved operation before starting another ceremony.',
      });
  }, []);
  // Read-only bounded observation. No mutation is retried from polling, a toast or a tour control.
  // Staff wallet readiness (pending provider resolution) and saved request states are re-read here.
  // A transient 503 LOCAL_STATE_BUSY backs off (5 s doubling to 30 s) instead of stopping observation.
  useEffect(() => {
    if (!session || busy) return;
    const abort = new AbortController();
    let count = 0,
      delay = 5000,
      timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      timer = setTimeout(tick, delay);
    };
    const tick = () => {
      if (++count > 30) return;
      void refresh(abort.signal).then(
        () => {
          delay = 5000;
          if (!abort.signal.aborted) schedule();
        },
        (error: unknown) => {
          if (abort.signal.aborted) return;
          if (error instanceof WorkforceRequestError && error.sessionEnded) {
            endSession();
            return;
          }
          if (error instanceof WorkforceRequestError && error.busy) {
            delay = Math.min(delay * 2, 30_000);
            schedule();
            return;
          }
          // A platform availability failure is re-read after its Retry-After (bounded), not abandoned.
          if (
            error instanceof WorkforceRequestError &&
            error.code === 'UPSTREAM_UNAVAILABLE'
          ) {
            delay = Math.min(
              Math.max(error.retryAfterMs ?? delay * 2, 1000),
              60_000,
            );
            schedule();
            return;
          }
          notices.notify({
            kind: 'error',
            title: 'Status Refresh Stopped',
            message:
              'Refresh the existing operation when ready. A timeout is not failure or settlement.',
          });
        },
      );
    };
    schedule();
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [session?.staffId, busy]);
  async function prepareLedger(command: LedgerCommand) {
    if (!session) return;
    const reference = crypto.randomUUID();
    saveRef('ledger', reference);
    saveRef('work', reference);
    const saved = workSchema.parse(
      await scopedRequest('/api/workforce/requests', {
        body: { reference, command },
        csrf: session.csrf,
      }),
    );
    setLedgerWork(saved);
    setWork(saved);
    setReview(undefined);
    requestAnimationFrame(() =>
      document.getElementById('saved-ledger-request')?.focus(),
    );
  }
  async function ledgerAction(
    kind:
      | 'reserve'
      | 'receipt'
      | 'perform'
      | 'authorize'
      | 'approval-review'
      | 'lifecycle',
    body?: unknown,
  ) {
    if (!session || !ledgerWork) return;
    const reference = ledgerWork.reference;
    if (kind === 'authorize') {
      redirect(
        await scopedRequest(`/api/workforce/work/${reference}/authorize`, {
          body: {},
          csrf: session.csrf,
        }),
      );
      return;
    }
    const read = kind === 'receipt' || kind === 'lifecycle';
    let saved: SavedWork;
    try {
      saved = workSchema.parse(
        await scopedRequest(
          `/api/workforce/work/${reference}/${kind}`,
          read
            ? { signal: controller.current?.signal }
            : {
                body: body ?? {},
                csrf: session.csrf,
                signal: controller.current?.signal,
              },
        ),
      );
    } catch (error) {
      // An ambiguous write may have advanced its durable checkpoint. Only read the same local work; never retry it here.
      if (!(error instanceof WorkforceRequestError && error.workReference)) {
        try {
          const latest = workSchema.parse(
            await scopedRequest(`/api/workforce/work/${reference}`),
          );
          if (latest.kind === 'ledger') {
            setLedgerWork(latest);
            if (!work || work.kind === 'ledger') setWork(latest);
          }
        } catch {
          /* Preserve the original failure; unknown state grants no retry permission. */
        }
      }
      throw error;
    }
    setLedgerWork(saved);
    saveRef('ledger', reference);
    if (!read || !work || work.kind === 'ledger') {
      setWork(saved);
      saveRef('work', reference);
    }
    const phase = saved.ledger?.phase;
    observedOutcome.current = `ledger:${reference}:${phase}:${saved.ledger?.approval?.version}`;
    notices.notify({
      kind: phase === 'resource_ready' ? 'success' : 'info',
      title:
        phase === 'resource_ready'
          ? 'Assigned Resource State Verified'
          : phase === 'accepted'
            ? 'Local Request Accepted'
            : phase === 'held'
              ? 'Governance Receipt Updated'
              : 'Exact Request State Updated',
      message:
        phase === 'resource_ready'
          ? 'The API reports this assigned resource ready. Financial signatures and settlement remain separate.'
          : (saved.ledger?.receipt?.explanation ??
            'The saved request identity is retained. No financial outcome was inferred.'),
      key: 'ledger-result',
    });
    if (kind === 'lifecycle') await refresh();
  }
  async function signOutForLedger() {
    const reference = ledgerWork?.reference;
    if (!reference) return;
    await signOut();
    const url = new URL(location.href);
    url.searchParams.set('work', reference);
    url.searchParams.set('ledger', reference);
    history.replaceState(null, '', url.pathname + url.search);
    notices.notify({
      kind: 'info',
      title: 'Sign In Again After Assignment',
      message:
        'The opaque request reference was retained. Only its newly authenticated owner can resume it.',
    });
  }
  async function prepare(command: unknown) {
    if (!session) return;
    const reference = crypto.randomUUID();
    saveRef('work', reference);
    const saved = workSchema.parse(
      await scopedRequest('/api/workforce/commands', {
        body: { reference, command },
        csrf: session.csrf,
      }),
    );
    setWork(saved);
    document.getElementById('saved-request')?.focus();
  }
  function submitCommand(event: FormEvent) {
    event.preventDefault();
    try {
      const decimals = treasury ? currentAsset?.decimals : token?.decimals;
      if (
        (treasury || tokenAction === 'mint') &&
        (decimals === undefined || decimals === null)
      )
        throw new Error('Select an asset with verified precision');
      const command = treasury
        ? {
            kind: 'draft-transfer',
            walletId: vault!.id,
            assetId: currentAsset!.id,
            to,
            amount: workforceUnits(amount, decimals!),
            memo,
          }
        : tokenAction === 'mint'
          ? {
              kind: 'mint',
              tokenId: token!.id,
              to,
              amount: workforceUnits(amount, decimals!),
            }
          : ['allow', 'remove'].includes(tokenAction)
            ? { kind: tokenAction, tokenId: token!.id, addresses: [to] }
            : { kind: tokenAction, tokenId: token!.id };
      void run(() => prepare(command));
    } catch {
      notices.notify({
        kind: 'error',
        title: 'Check the Amount and Asset',
        message:
          'Choose an eligible resource and enter a positive amount within its exact precision. Your entered values were preserved.',
      });
    }
  }
  async function perform() {
    if (!session || !work) return;
    const result = await scopedRequest(
      `/api/workforce/work/${work.reference}/perform`,
      { body: {}, csrf: session.csrf, signal: controller.current?.signal },
    );
    setDetail(result);
    await refresh();
  }
  async function recoverDraft() {
    if (!session || !work) return;
    const result = await scopedRequest(
      `/api/workforce/work/${work.reference}/recover-draft`,
      { body: {}, csrf: session.csrf, signal: controller.current?.signal },
    );
    setDetail(result);
    await refresh();
  }
  async function enroll(ref?: string) {
    if (!session) return;
    if (pendingWallet) {
      // Re-check staff wallet readiness when the action is chosen; the server enforces it independently.
      const fresh = snapshotSchema.parse(
        await scopedRequest('/api/workforce/workspace'),
      );
      setSnapshot(fresh);
      const pending = fresh.wallets.find(
        (w) => w.state === 'pending_provisioning',
      );
      if (pending && pending.providerResolution !== 'resolved') {
        notices.notify({
          kind: 'info',
          title: 'Wallet Setup Is Not Ready',
          message:
            'Your wallet is still being created. Finish Wallet Setup becomes available when XKOVA reports it resolved; no request was sent.',
        });
        return;
      }
    }
    let reference = ref;
    if (!reference && work?.kind === 'provision-wallet') {
      if (work.state === 'requesting' || work.state === 'unknown') {
        throw new Error(
          'Reconcile the existing wallet request before continuing',
        );
      }
      if (work.state !== 'completed') reference = work.reference;
      else if (
        z.object({ kind: z.literal('hosted') }).safeParse(work.result).success
      ) {
        const status = z
          .object({ status: z.string() })
          .parse(
            await scopedRequest(
              `/api/workforce/work/${work.reference}/hosted-status`,
            ),
          ).status;
        if (status !== 'cancelled' && status !== 'expired') {
          await checkHosted(work.reference);
          return;
        }
      }
    }
    if (!reference) {
      reference = crypto.randomUUID();
      saveRef('work', reference);
      setWork(
        workSchema.parse(
          await scopedRequest('/api/workforce/wallet/enrollment', {
            body: { reference },
            csrf: session.csrf,
          }),
        ),
      );
    }
    const result = await scopedRequest(
      `/api/workforce/work/${reference}/perform`,
      {
        body: {},
        csrf: session.csrf,
        signal: controller.current?.signal,
      },
    );
    await openHostedResult(result, reference);
  }
  async function selectReview(resourceId: string, tokenId?: string) {
    if (!session) return;
    const next = signingReview.parse(
      await scopedRequest('/api/workforce/reviews', {
        body: { resourceId, ...(tokenId ? { tokenId } : {}) },
        csrf: session.csrf,
      }),
    );
    setReview(next);
    saveRef('review', next.reference);
    document.getElementById('signing-review')?.focus();
  }
  function startHosted(action: () => Promise<void>) {
    if (inFlight.current) return;
    const popup = window.open(
      'about:blank',
      '_blank',
      'popup,width=520,height=680',
    );
    if (!popup) {
      notices.notify({
        kind: 'error',
        title: 'Signing Window Was Blocked',
        message: 'Allow pop-ups for this app and try again.',
      });
      return;
    }
    popup.opener = null;
    const attempt = { popup, navigationDispatched: false };
    ceremony.current = attempt;
    setCeremonyActive(true);
    void run(async () => {
      try {
        await action();
      } finally {
        // A cross-origin navigation may still look blank until it commits.
        if (!popup.closed && !attempt.navigationDispatched) popup.close();
        ceremony.current = null;
        setCeremonyActive(false);
      }
    });
  }

  function navigateHostedPopup(url: string) {
    const attempt = ceremony.current;
    if (!attempt || attempt.popup.closed)
      throw new Error('Signing window is closed');
    attempt.popup.location.replace(url);
    attempt.navigationDispatched = true;
  }

  async function openHostedResult(value: unknown, fallback?: string) {
    const hosted = z
      .object({
        kind: z.enum(['hosted', 'hosted-status']),
        workReference: z.uuid().optional(),
        hostedActionId: z.uuid().optional(),
        launch_url: z.url().optional(),
      })
      .passthrough()
      .parse(value);
    const reference = hosted.workReference ?? fallback;
    if (!reference) throw new Error('Missing saved hosted request');
    saveRef('work', reference);
    if (hosted.launch_url) {
      const url = new URL(hosted.launch_url);
      if (
        !runtime ||
        url.origin !== runtime.signingOrigin ||
        url.pathname !== '/workforce' ||
        url.search ||
        url.username ||
        url.password
      )
        throw new Error('Invalid hosted signing destination');
      navigateHostedPopup(url.href);
      await loadWork(reference);
      notices.notify({
        kind: 'info',
        title: 'Continue in XKOVA',
        message:
          'Review the request in the XKOVA signing window, then check its saved status here.',
      });
    } else {
      await checkHosted(reference);
    }
  }

  async function checkHosted(reference: string) {
    if (!session) return;
    const saved = await loadWork(reference);
    const { status } = z
      .object({
        status: z.enum([
          'ready',
          'review',
          'signed',
          'committing',
          'completed',
          'cancelled',
          'expired',
        ]),
      })
      .strict()
      .parse(
        await scopedRequest(`/api/workforce/work/${reference}/hosted-status`, {
          signal: controller.current?.signal,
        }),
      );
    if (status !== 'signed') {
      const action = z
        .object({ hostedActionId: z.uuid() })
        .safeParse(saved.result);
      if (
        status === 'review' &&
        action.success &&
        ceremony.current &&
        runtime
      ) {
        navigateHostedPopup(
          runtime.signingOrigin + '/workforce?id=' + action.data.hostedActionId,
        );
      }
      notices.notify({
        kind: 'info',
        title: 'Hosted Request Status',
        message: `XKOVA reports: ${status}. No new request was sent.`,
      });
      return;
    }
    const retained = new URLSearchParams(location.search).get(
      'hostedCompletion',
    );
    const completion =
      retained && z.uuid().safeParse(retained).success
        ? retained
        : crypto.randomUUID();
    const pending = new URL(location.href);
    pending.searchParams.set('hostedCompletion', completion);
    history.replaceState(null, '', pending);
    const endpoint =
      saved.kind === 'provision-wallet' ? 'wallet/registration' : 'signatures';
    const next = workSchema.parse(
      await scopedRequest(`/api/workforce/${endpoint}`, {
        body: { reference: completion, hostedWorkRef: reference },
        csrf: session.csrf,
        signal: controller.current?.signal,
      }),
    );
    saveRef('work', completion);
    const completed = new URL(location.href);
    completed.searchParams.delete('hostedCompletion');
    history.replaceState(null, '', completed);
    setWork(next);
    notices.notify({
      kind: 'info',
      title: 'XKOVA Review Complete',
      message: 'Continue the saved request to finalize it.',
    });
  }

  async function sign() {
    if (!session || !review) return;
    await openHostedResult(
      await scopedRequest(
        `/api/workforce/reviews/${review.reference}/admission`,
        {
          body: {},
          csrf: session.csrf,
          signal: controller.current?.signal,
        },
      ),
    );
  }
  async function signOut() {
    if (!session) return;
    controller.current?.abort();
    ceremony.current?.popup.close();
    await scopedRequest('/api/workforce/logout', {
      body: {},
      csrf: session.csrf,
    });
    resetIdentity('');
    setSession(null);
    history.replaceState(null, '', location.pathname);
  }
  const resultRef = z
    .object({ resourceId: z.string() })
    .passthrough()
    .safeParse(work?.result);
  const outcomeId =
    review?.resourceId ??
    (resultRef.success ? resultRef.data.resourceId : undefined);
  const outcome =
    snapshot?.workspace.kind === 'treasury'
      ? snapshot.workspace.wallets
          .flatMap((v) => v.proposals)
          .find((v) => v.id === outcomeId)
      : snapshot?.workspace.kind === 'issuer'
        ? snapshot.workspace.tokens
            .flatMap((v) => v.operations)
            .map((v) => ({ ...v, state: v.status }))
            .find((v) => v.id === outcomeId)
        : undefined;
  useEffect(() => {
    if (!session || !outcome) {
      observedOutcome.current = '';
      return;
    }
    const key = `${session.staffId}:${outcome.id}:${outcome.state}`;
    if (observedOutcome.current === key) return;
    observedOutcome.current = key;
    if (outcome.state === 'confirmed')
      notices.notify({
        kind: 'success',
        title: 'Operation Confirmed',
        priority: 'high',
        message:
          'The API reports this existing operation as confirmed. Open its details to inspect the authoritative receipt.',
        key: `workforce-outcome:${outcome.id}`,
      });
    else if (
      ['failed', 'reverted', 'rejected', 'unknown'].includes(outcome.state)
    )
      notices.notify({
        kind: 'error',
        title: 'Review the Existing Outcome',
        priority: 'high',
        message: `The API reports this operation as ${outcome.state}. Inspect the existing resource before taking another action.`,
        key: `workforce-outcome:${outcome.id}`,
      });
  }, [session?.staffId, outcome?.id, outcome?.state]);
  const approvalHeld = z
    .object({ status: z.literal('pending_approval') })
    .passthrough()
    .safeParse(work?.result).success;
  const stage = workforceTour({
    approvalHeld,
    staffId: session?.staffId,
    work,
    hasActiveWallet: Boolean(activeWallet),
    enrollmentOpen: false,
    reviewReference: review?.reference,
    outcome,
  });
  useDemoTour(stage, busy || !ready);
  return (
    <div className="workforce-shell">
      <header>
        <a href="/">XKOVA</a>
        <span className="workforce-badge">Sandbox · Unverified Journey</span>
        <span>
          {runtime ? providerLabel(runtime.provider) : 'Provider Setup'}
        </span>
        {session && (
          <button
            className="quiet"
            data-tour-id="workforce-signout"
            disabled={busy}
            onClick={() => void run(signOut)}
          >
            Sign Out
          </button>
        )}
      </header>
      <div className="workforce-layout">
        <WorkforceSidebar treasury={treasury} />
        <main>
          <h1>{treasury ? 'Team Treasury' : 'Token Issuer'} Sandbox</h1>
          <p>
            Use your own registered staff account. Requests, authorization,
            signatures and confirmation are shown separately.
          </p>
          {!session ? (
            <section className="card">
              <h2>Sign In to Your Staff Application</h2>
              <p>
                The Console administrator must explicitly admit your exact
                provider subject with roles and resource grants.
              </p>
              <button
                data-tour-id="workforce-login"
                disabled={busy || !runtime}
                onClick={() =>
                  void run(async () =>
                    redirect(
                      await scopedRequest('/api/workforce/login', {
                        body: z.uuid().safeParse(initialRefs().work).success
                          ? { returnWork: initialRefs().work }
                          : {},
                      }),
                    ),
                  )
                }
              >
                Continue With {providerLabel(runtime?.provider ?? 'auth0')}
              </button>
              {new URLSearchParams(location.search).get('login') ===
                'recoverable' && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const resumed = await scopedRequest(
                        '/api/workforce/login/retry',
                        { body: {} },
                      );
                      const saved = z
                        .object({ returnWork: z.uuid() })
                        .safeParse(resumed);
                      if (saved.success) saveRef('work', saved.data.returnWork);
                      await refresh();
                    })
                  }
                >
                  Retry Saved Sign-In
                </button>
              )}
            </section>
          ) : (
            <>
              <section className="card" data-tour-id="workforce-wallet">
                <h2>Your Staff Wallet</h2>
                <p>
                  {activeWallet
                    ? `Registered wallet: ${activeWallet.address}`
                    : 'Your staff session is active. Wallet possession and signing authority still need their own proof.'}
                </p>
                <p>
                  Current roles: {session.roles.join(', ') || 'No role grants'}
                </p>
                {!activeWallet && (
                  <button
                    data-tour-id="workforce-enroll"
                    disabled={
                      busy ||
                      Boolean(
                        pendingWallet &&
                        pendingWallet.providerResolution !== 'resolved',
                      )
                    }
                    onClick={() =>
                      startHosted(() =>
                        enroll(
                          work?.kind === 'provision-wallet' &&
                            work.state === 'authorized'
                            ? work.reference
                            : undefined,
                        ),
                      )
                    }
                  >
                    {pendingWallet
                      ? 'Finish Wallet Setup'
                      : 'Enroll Your Wallet'}
                  </button>
                )}
              </section>
              <LedgerWorkspace
                key={session.staffId}
                treasury={treasury}
                busy={busy}
                load={async () =>
                  ledgerSetup.parse(
                    await scopedRequest('/api/workforce/requests/setup'),
                  )
                }
                prepare={prepareLedger}
                run={(action) => void run(action)}
                invalid={(message) =>
                  notices.notify({
                    kind: 'error',
                    title: 'Check the Resource Request',
                    message,
                  })
                }
              />
              <ProductWorkspace
                treasury={treasury}
                snapshot={snapshot}
                busy={busy}
                selected={selected}
                asset={asset}
                amount={amount}
                to={to}
                memo={memo}
                tokenAction={tokenAction}
                onSelectionChange={(value) => {
                  setSelected(value);
                  setAsset('');
                }}
                onAssetChange={setAsset}
                onAmountChange={setAmount}
                onToChange={setTo}
                onMemoChange={setMemo}
                onTokenActionChange={setTokenAction}
                onSubmit={submitCommand}
                onRefresh={() => void run(() => refresh())}
                onDetails={setDetail}
                onReview={(id, tokenId) =>
                  void run(() => selectReview(id, tokenId))
                }
                onExecute={(id) =>
                  void run(() =>
                    prepare({ kind: 'execute-transfer', transferId: id }),
                  )
                }
              />
              {ledgerWork && (
                <LedgerRequest
                  work={ledgerWork}
                  busy={busy}
                  action={(kind, body) =>
                    void run(() => ledgerAction(kind, body))
                  }
                  signOut={() => void run(signOutForLedger)}
                  details={setDetail}
                  review={(id) => void run(() => selectReview(id))}
                />
              )}
              {review && (
                <section
                  className="card"
                  id="signing-review"
                  data-tour-id="signing-review"
                  tabIndex={-1}
                >
                  <h2>Review the Exact Signing Intent</h2>
                  <dl>
                    <dt>Safe</dt>
                    <dd>{review.typedData.domain.verifyingContract}</dd>
                    <dt>EIP-155 Chain</dt>
                    <dd>{review.typedData.domain.chainId}</dd>
                    <dt>Nonce</dt>
                    <dd>{review.nonce}</dd>
                    <dt>Digest</dt>
                    <dd>{review.digest}</dd>
                    <dt>Your Registered Wallet</dt>
                    <dd>{review.walletAddress}</dd>
                  </dl>
                  <details>
                    <summary>Exact Typed Data</summary>
                    <pre>{JSON.stringify(review.typedData, null, 2)}</pre>
                  </details>
                  <p>
                    Signing creates a possession-backed signature. Submission,
                    independent quorum and settlement remain separate.
                  </p>
                  <button
                    data-tour-id="workforce-sign"
                    disabled={busy}
                    onClick={() => startHosted(sign)}
                  >
                    Sign Reviewed Intent
                  </button>
                </section>
              )}
              {work && work.kind !== 'ledger' && (
                <section
                  className="card"
                  id="saved-request"
                  data-tour-id="saved-request"
                  tabIndex={-1}
                >
                  <h2>Continue the Saved Request</h2>
                  <p>
                    {work.kind.replaceAll('-', ' ')} · {work.state}
                  </p>
                  {work.request !== undefined && (
                    <pre>{JSON.stringify(work.request, null, 2)}</pre>
                  )}
                  {approvalHeld && (
                    <p role="status">
                      Governance approval is pending. Keep this request and its
                      approval reference for the authorized Console reviewer. No
                      confirmed product outcome or replacement request is
                      inferred.
                    </p>
                  )}
                  {work.action && (
                    <>
                      <p>Upstream operation: {work.action.operation}</p>
                      <p>Exact review digest: {work.action.digest}</p>
                      <p>Authorization expires: {work.action.expiresAt}</p>
                    </>
                  )}
                  {work.state === 'authorization_required' ? (
                    <button
                      data-tour-id="workforce-authorize"
                      disabled={busy}
                      onClick={() =>
                        void run(async () =>
                          redirect(
                            await scopedRequest(
                              `/api/workforce/work/${work.reference}/authorize`,
                              { body: {}, csrf: session.csrf },
                            ),
                          ),
                        )
                      }
                    >
                      Continue to Provider
                    </button>
                  ) : work.state === 'conflict' ? (
                    <p role="status">
                      XKOVA already holds this saved request key for different
                      input. This request is stopped and is not sent again.
                      Review the vault proposals before preparing a new one.
                    </p>
                  ) : (work.state === 'unknown' ||
                      work.state === 'requesting') &&
                    isDraftWork(work) ? (
                    <>
                      <p>
                        The draft outcome is unresolved. Recover Saved Draft
                        sends the identical request with the same idempotency
                        key, so XKOVA returns the existing draft instead of
                        creating a second one. It is never sent automatically.
                      </p>
                      <button
                        data-tour-id="workforce-recover-draft"
                        disabled={busy}
                        onClick={() => void run(recoverDraft)}
                      >
                        Recover Saved Draft
                      </button>
                    </>
                  ) : work.state === 'unknown' ||
                    work.state === 'requesting' ? (
                    <p>
                      The outcome is unresolved. Refresh the existing resource
                      and retain this request reference. A new mutation is not
                      issued here.
                    </p>
                  ) : work.state === 'completed' &&
                    (work.kind === 'admission' ||
                      work.kind === 'provision-wallet') &&
                    z
                      .object({ kind: z.literal('hosted') })
                      .safeParse(work.result).success ? (
                    <button
                      className="secondary"
                      disabled={busy}
                      onClick={() =>
                        startHosted(() => checkHosted(work.reference))
                      }
                    >
                      Check Hosted Status
                    </button>
                  ) : work.state === 'completed' ? (
                    <button
                      className="secondary"
                      onClick={() => setDetail(work.result)}
                    >
                      View Saved Result
                    </button>
                  ) : work.kind === 'admission' ? (
                    <p>
                      Fresh authorization is ready. Return to the exact signing
                      review above to start its isolated ceremony.
                    </p>
                  ) : work.kind === 'provision-wallet' ? (
                    <button
                      disabled={busy}
                      onClick={() => startHosted(() => enroll(work.reference))}
                    >
                      Review and Enroll Wallet
                    </button>
                  ) : (
                    <button
                      data-tour-id="workforce-perform"
                      disabled={busy}
                      onClick={() => void run(perform)}
                    >
                      Continue Saved Request
                    </button>
                  )}
                </section>
              )}
            </>
          )}
          {busy && ceremonyActive && (
            <button
              className="secondary"
              onClick={() => {
                controller.current?.abort();
                notices.notify({
                  kind: 'info',
                  title: 'Local Signing Is Stopping',
                  message:
                    'No late signature will be accepted. The isolated provider ceremony is being closed.',
                });
              }}
            >
              Stop Local Signing
            </button>
          )}
          <TourControls />
        </main>
      </div>
      <InformationDialog
        open={detail !== undefined}
        title="Saved Operation Details"
        onClose={() => setDetail(undefined)}
      >
        <p>This read-only view does not retry or authorize an operation.</p>
        <pre>{JSON.stringify(detail, null, 2)}</pre>
      </InformationDialog>
    </div>
  );
}
