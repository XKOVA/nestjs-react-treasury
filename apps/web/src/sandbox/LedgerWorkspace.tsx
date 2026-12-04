import { useState, type FormEvent } from 'react';
import {
  ledgerCommand,
  type LedgerCommand,
  type LedgerSetup,
} from '@starter/contracts';
import type { SavedWork } from './client.js';

const treasuryChoices = [
  ['treasury.wallet.create', 'Create Treasury Safe'],
  ['treasury.signer.add', 'Add Safe Owner'],
  ['treasury.signer.remove', 'Remove Safe Owner'],
  ['treasury.threshold.change', 'Change Safe Threshold'],
  ['treasury.revenue.designate', 'Designate Revenue Safe'],
] as const;
const issuerChoices = [
  ['tokenization.control_safe.create', 'Create Token Control Safe'],
  ['tokenization.erc20.deploy', 'Deploy ERC20 Token'],
  ['tokenization.erc721.deploy', 'Deploy ERC721 Token'],
  ['tokenization.erc1155.deploy', 'Deploy ERC1155 Token'],
] as const;
interface FormProps {
  treasury: boolean;
  busy: boolean;
  load: () => Promise<LedgerSetup>;
  prepare: (command: LedgerCommand) => Promise<void>;
  run: (action: () => Promise<void>) => void;
  invalid: (message: string) => void;
}
/** Controlled setup/material form. It saves an intent only; reservation and execution are separate explicit controls. */
export function LedgerWorkspace({
  treasury,
  busy,
  load,
  prepare,
  run,
  invalid,
}: FormProps) {
  const [setup, setSetup] = useState<LedgerSetup>(),
    [opened, setOpened] = useState(false),
    [operation, setOperation] = useState<string>(
      treasury ? 'treasury.wallet.create' : 'tokenization.control_safe.create',
    );
  const [chainId, setChainId] = useState(''),
    [target, setTarget] = useState(''),
    [name, setName] = useState(''),
    [owners, setOwners] = useState(''),
    [threshold, setThreshold] = useState('2'),
    [staff, setStaff] = useState(''),
    [symbol, setSymbol] = useState(''),
    [decimals, setDecimals] = useState('6'),
    [admin, setAdmin] = useState(''),
    [access, setAccess] = useState<'allowlist' | 'denylist'>('allowlist'),
    [unsafe, setUnsafe] = useState(false),
    [error, setError] = useState('');
  const choices = treasury ? treasuryChoices : issuerChoices;
  const createSafe =
    operation === 'treasury.wallet.create' ||
    operation === 'tokenization.control_safe.create';
  const deploy = operation.startsWith('tokenization.erc');
  const creation = createSafe || deploy;
  const selectedChain = chainId || setup?.chains[0]?.id || '';
  const selectedTarget = target || setup?.safes[0]?.id || '';
  const safes =
    setup?.safes.filter(
      (v) => v.chainId === selectedChain && v.state === 'active',
    ) ?? [];
  const selectedAdmin = admin || safes[0]?.address || '';
  const enabled =
    !!setup && (!creation || setup.creationOperations.includes(operation));
  function integer(value: string) {
    if (!/^\d+$/.test(value)) throw Error('Enter a whole number');
    return Number(value);
  }
  function material() {
    if (createSafe)
      return ledgerCommand.parse({
        operation,
        request_body: {
          chain_id: selectedChain,
          name,
          signer_staff_ids: owners
            .trim()
            .split(/[\s,]+/)
            .filter(Boolean),
          threshold: integer(threshold),
          ...(unsafe ? { acknowledged_unsafe: true } : {}),
        },
      });
    if (deploy)
      return ledgerCommand.parse({
        operation,
        request_body: {
          chain_id: selectedChain,
          name,
          symbol,
          adminSafeAddress: selectedAdmin,
          accessControl: access,
          ...(operation === 'tokenization.erc20.deploy'
            ? { decimals: integer(decimals) }
            : {}),
        },
      });
    if (operation === 'treasury.signer.add')
      return ledgerCommand.parse({
        operation,
        resource_id: selectedTarget,
        request_body: { staff_id: staff },
      });
    if (operation === 'treasury.signer.remove')
      return ledgerCommand.parse({
        operation,
        resource_id: selectedTarget,
        staff_id: staff,
        ...(unsafe ? { query: { acknowledged_unsafe: true } } : {}),
      });
    if (operation === 'treasury.threshold.change')
      return ledgerCommand.parse({
        operation,
        resource_id: selectedTarget,
        request_body: {
          threshold: integer(threshold),
          ...(unsafe ? { acknowledged_unsafe: true } : {}),
        },
      });
    return ledgerCommand.parse({ operation, resource_id: selectedTarget });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    setError('');
    try {
      const value = material();
      run(() => prepare(value));
    } catch {
      const message =
        'Choose a configured chain or assigned Safe, use canonical staff IDs and a valid threshold, and complete the token fields where shown. Your inputs were preserved.';
      setError(message);
      invalid(message);
    }
  }
  return (
    <section
      className="card"
      data-tour-id="ledger-setup"
      id="ledger-setup"
      tabIndex={-1}
    >
      <h2>
        {treasury
          ? 'Create or Configure a Safe'
          : 'Create a Control Safe or Token'}
      </h2>
      <p>
        Save one exact request, reserve its identity, then complete the required
        fresh authorization. Local acceptance and the resource’s actual
        lifecycle are shown separately.
      </p>
      <button
        className="secondary"
        data-tour-id="ledger-start"
        disabled={busy}
        onClick={() =>
          run(async () => {
            const value = await load();
            setSetup(value);
            setOpened(true);
          })
        }
      >
        {opened
          ? 'Refresh Setup and Permissions'
          : 'Load Setup and Permissions'}
      </button>
      {opened && setup && (
        <form onSubmit={submit} noValidate>
          <label>
            Resource Operation
            <select
              value={operation}
              onChange={(e) => {
                setOperation(e.target.value);
                setUnsafe(false);
                setError('');
              }}
            >
              {choices.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {creation ? (
            <label>
              Configured Test Chain
              <select
                value={selectedChain}
                onChange={(e) => {
                  setChainId(e.target.value);
                  setAdmin('');
                }}
              >
                <option value="">Select a Configured Test Chain</option>
                {setup.chains.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.ref}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              Assigned Safe
              <select
                value={selectedTarget}
                onChange={(e) => setTarget(e.target.value)}
              >
                <option value="">Select an Assigned Safe</option>
                {setup.safes.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.chainRef}
                  </option>
                ))}
              </select>
            </label>
          )}
          {creation && !enabled && (
            <p role="status">
              Creation delegation is disabled for this operation. Your Console
              administrator must assign the exact delegation, followed by a new
              sign-in. This page cannot grant it.
            </p>
          )}
          {creation && setup.chains.length === 0 && (
            <p role="status">
              Configure the exact selected chain ID and test-network reference
              from verified setup. No default chain or general-service key is
              substituted.
            </p>
          )}
          {(createSafe || deploy) && (
            <label>
              {createSafe ? 'Safe Name' : 'Token Name'}
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={createSafe ? 120 : 64}
              />
            </label>
          )}
          {createSafe && (
            <>
              <label>
                Canonical Owner Staff IDs
                <textarea
                  value={owners}
                  onChange={(e) => setOwners(e.target.value)}
                  rows={3}
                  aria-describedby="ledger-owner-help"
                />
              </label>
              <p id="ledger-owner-help">
                Use distinct stf_ IDs from verified staff setup, separated by
                commas or new lines. Provider subjects and email addresses are
                not staff IDs. Each owner needs their own registered wallet.
              </p>
            </>
          )}
          {(createSafe || operation === 'treasury.threshold.change') && (
            <label>
              Required Owner Signatures
              <input
                type="number"
                min="1"
                max="20"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </label>
          )}
          {['treasury.signer.add', 'treasury.signer.remove'].includes(
            operation,
          ) && (
            <label>
              Canonical Staff ID
              <input
                value={staff}
                onChange={(e) => setStaff(e.target.value)}
                spellCheck={false}
              />
            </label>
          )}
          {deploy && (
            <>
              <label>
                Token Symbol
                <input
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  maxLength={11}
                />
              </label>
              {operation === 'tokenization.erc20.deploy' && (
                <label>
                  Token Decimals
                  <input
                    type="number"
                    min="0"
                    max="18"
                    value={decimals}
                    onChange={(e) => setDecimals(e.target.value)}
                  />
                </label>
              )}
              <label>
                Assigned Active Admin Safe
                <select
                  value={selectedAdmin}
                  onChange={(e) => setAdmin(e.target.value)}
                >
                  <option value="">Select an Assigned Active Safe</option>
                  {safes.map((s) => (
                    <option key={s.id} value={s.address}>
                      {s.name} · {s.address}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Token Access Mode
                <select
                  value={access}
                  onChange={(e) =>
                    setAccess(e.target.value as 'allowlist' | 'denylist')
                  }
                >
                  <option value="allowlist">Allowlist</option>
                  <option value="denylist">Denylist</option>
                </select>
              </label>
              <p>
                ERC721 and ERC1155 are deployment examples here. The existing
                amount-based mint demonstration is for ERC20.
              </p>
            </>
          )}
          {(createSafe ||
            operation === 'treasury.threshold.change' ||
            operation === 'treasury.signer.remove') && (
            <details>
              <summary>Unsafe Configuration Acknowledgment</summary>
              <p>
                A Safe with fewer than two owners above its threshold has less
                resilience to lost signers. Review the exact requested change
                before acknowledging it.
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={unsafe}
                  onChange={(e) => setUnsafe(e.target.checked)}
                />{' '}
                Acknowledge the Unsafe Configuration
              </label>
            </details>
          )}
          {error && <p role="alert">{error}</p>}
          <p>
            Review the selected chain, owners or target, threshold and token
            configuration. Saving does not reserve, approve, deploy or settle
            anything.
          </p>
          <button
            data-tour-id="ledger-save"
            disabled={busy || !enabled}
            type="submit"
          >
            Save Exact Request
          </button>
        </form>
      )}
    </section>
  );
}
interface RequestProps {
  work: SavedWork;
  busy: boolean;
  action: (
    kind:
      | 'reserve'
      | 'receipt'
      | 'perform'
      | 'authorize'
      | 'approval-review'
      | 'lifecycle',
    body?: unknown,
  ) => void;
  signOut: () => void;
  details: (value: unknown) => void;
  review: (id: string) => void;
}
/** Exact saved receipt and explicit continuation controls. Read actions never replay a business mutation. */
export function LedgerRequest({
  work,
  busy,
  action,
  signOut,
  details,
  review,
}: RequestProps) {
  const view = work.ledger;
  if (!view) return null;
  const readyApproval = view.approval?.state === 'ready';
  const reviewed =
    readyApproval && view.reviewedApprovalVersion === view.approval?.version;
  const accepted = ['accepted', 'resource_ready'].includes(view.phase);
  const unresolved =
    ['mutation_unknown', 'authorization_unknown'].includes(view.phase) ||
    work.state === 'unknown';
  return (
    <section
      className="card"
      id="saved-ledger-request"
      data-tour-id="ledger-request"
      tabIndex={-1}
    >
      <h2>{view.receipt?.title ?? 'Review the Saved Resource Request'}</h2>
      <p>
        Saved request reference: <code>{work.reference}</code>
      </p>
      {view.requestId && (
        <p>
          Exact API request: <code>{view.requestId}</code>
        </p>
      )}
      <details open>
        <summary>Exact Frozen Request</summary>
        <pre tabIndex={0} aria-label="Exact Frozen Request Material">
          {JSON.stringify(work.request, null, 2)}
        </pre>
      </details>
      {view.receipt && <p role="status">{view.receipt.explanation}</p>}
      {view.lastReadAt && (
        <p>
          Last receipt read: {view.lastReadAt}. Refresh it for current state.
        </p>
      )}
      {work.action && (
        <>
          <p>
            Exact human review digest: <code>{work.action.digest}</code>
          </p>
          <p>Authorization expires: {work.action.expiresAt}</p>
        </>
      )}
      {view.approval && (
        <div>
          <h3>Exact Governance Approval</h3>
          <dl>
            <dt>Approval Reference</dt>
            <dd>{view.approval.approval_request_id}</dd>
            <dt>Fingerprint</dt>
            <dd>{view.approval.fingerprint}</dd>
            <dt>Requirement Version</dt>
            <dd>{view.approval.requirement_version}</dd>
            <dt>Current Approval Version</dt>
            <dd>{view.approval.version}</dd>
            <dt>Current State</dt>
            <dd>{view.approval.state}</dd>
          </dl>
          <p>
            Quorum approval happens in Console. Continuing uses this same
            request and a new fresh grant; an old grant is never reused.
          </p>
        </div>
      )}
      {accepted && (
        <div>
          <h3>Assignment and Resource Lifecycle</h3>
          <p>
            The local request was accepted. This does not establish Safe
            deployment, token activation, signatures or chain settlement.
          </p>
          <p>
            Result: <code>{view.receipt?.resultReference?.id}</code>
          </p>
          {view.reservedResourceId && (
            <p>
              Reserved resource for assignment:{' '}
              <code>{view.reservedResourceId}</code>
            </p>
          )}
          {view.requiresFreshLogin ? (
            <p>
              Your Console administrator must assign the created Safe or token
              to this exact staff application. Sign out and sign in again after
              assignment; this page cannot self-grant access.
            </p>
          ) : (
            <p>
              Read the exact result using the current explicit resource grant. A
              missing assignment remains denied.
            </p>
          )}
          {view.lifecycle && (
            <p role="status">
              Authoritative {view.lifecycle.kind} state: {view.lifecycle.state}.
              Later financial operations have their own confirmation.
            </p>
          )}
        </div>
      )}
      {unresolved && !['reservation_unknown'].includes(view.phase) && (
        <p>
          The exact outcome remains unresolved. Only read its receipt; no
          replacement financial operation is issued here.
        </p>
      )}
      <div className="actions">
        {view.requestId && (
          <button
            className="secondary"
            data-tour-id="ledger-refresh-receipt"
            disabled={busy}
            onClick={() => action('receipt')}
          >
            Refresh Exact Receipt
          </button>
        )}
        {view.receipt && (
          <button
            className="quiet"
            disabled={busy}
            onClick={() => details(view)}
          >
            View Receipt Details
          </button>
        )}
      </div>
      {['unreserved', 'reserving', 'reservation_unknown'].includes(
        view.phase,
      ) ? (
        <button
          data-tour-id="ledger-reserve"
          disabled={busy}
          onClick={() => action('reserve')}
        >
          {view.phase === 'unreserved'
            ? 'Reserve This Request'
            : 'Recover the Same Reservation'}
        </button>
      ) : accepted ? (
        <div className="actions">
          {view.requiresFreshLogin ? (
            <button
              data-tour-id="ledger-signout"
              disabled={busy}
              onClick={signOut}
            >
              Sign Out and Resume After Assignment
            </button>
          ) : (
            <button
              data-tour-id="ledger-lifecycle"
              disabled={busy}
              onClick={() => action('lifecycle')}
            >
              Read Assigned Resource Lifecycle
            </button>
          )}
          {view.receipt?.resultReference?.resource_kind ===
            'treasury_transfer' && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => review(view.receipt!.resultReference!.id)}
            >
              Review Configuration Proposal
            </button>
          )}
        </div>
      ) : unresolved ? (
        <p>Keep the original reference for reconciliation.</p>
      ) : view.phase === 'held' && !reviewed ? (
        <>
          {readyApproval ? (
            <button
              data-tour-id="ledger-review-approval"
              disabled={busy}
              onClick={() => {
                const { state: _state, ...pin } = view.approval!;
                action('approval-review', pin);
              }}
            >
              Use This Ready Approval Version
            </button>
          ) : (
            <p>
              Wait for the authorized Console quorum, then refresh and review
              its ready version.
            </p>
          )}
        </>
      ) : work.state === 'authorization_required' ? (
        <button
          data-tour-id="workforce-authorize"
          disabled={busy}
          onClick={() => action('authorize')}
        >
          Continue to Provider
        </button>
      ) : (
        <button
          data-tour-id="ledger-perform"
          disabled={busy}
          onClick={() => action('perform')}
        >
          {work.state === 'authorized'
            ? 'Continue the Authorized Request'
            : 'Request Fresh Authorization'}
        </button>
      )}
    </section>
  );
}
