import { useState } from 'react';
import {
  actorProfiles,
  snapshotSchema,
  type Proposal,
} from '@starter/contracts';
import { useWorkspace } from './useWorkspace.js';
import { useDemoTour } from '../components/DemoTour.js';
import { treasuryTour } from './tour.js';
import { Shell } from '../components/Shell.js';
import {
  AmountField,
  ConfirmDialog,
  DemoScenarios,
  JourneyGuide,
  JourneyProgress,
  StatusHelp,
  TechnicalDetails,
  statusLabel,
  focusSection,
} from '../components/Experience.js';
import { amountError, displayAmount } from '../components/amount.js';
import { treasuryJourney } from './journey.js';
import { useResultNotifications } from '../components/Notifications.js';

/** Distinguishes staff permission, synthetic owner approvals and simulated settlement on a 2-of-3 vault. */
export function App() {
  const w = useWorkspace(snapshotSchema),
    [amount, setAmount] = useState('25'),
    [scenario, setScenario] = useState('confirmed'),
    [selected, setSelected] = useState(''),
    [invalidate, setInvalidate] = useState(false);
  const state = w.snapshot,
    role = w.session.signedIn ? w.session.role : '';
  const proposal =
    state?.proposals.find((p) => p.id === selected) ?? state?.proposals[0];
  const inFlight = state?.proposals.find((item) =>
    ['awaiting_quorum', 'ready', 'pending', 'unknown'].includes(item.state),
  );
  const journey = state
    ? treasuryJourney(state, inFlight ?? proposal, role)
    : undefined;
  useResultNotifications(
    (state?.proposals ?? []).map((item) => ({
      key: `proposal:${item.id}`,
      status: item.state,
      noun: 'Transfer',
      detail: `${item.amount} ${item.asset} to ${item.recipient}. Safe ${item.safe}, network ${item.network}, nonce ${item.nonce}. ${item.simulatedApprovals.length} of 2 simulated owner approvals.`,
    })),
    state?.actor,
  );
  function nextStep() {
    if (!journey) return;
    if (journey.actor) {
      if (inFlight) setSelected(inFlight.id);
      void w.act('/preview/login', { actor: journey.actor }).then((saved) => {
        if (saved) focusSection('workspace-start');
      });
    } else if (journey.target === 'refresh') w.refresh();
    else {
      if (journey.target === 'operation-review' && inFlight)
        setSelected(inFlight.id);
      if (journey.target === 'new-proposal') {
        w.beginAnother('/proposals');
        setSelected('');
      }
      focusSection(
        journey.target === 'new-proposal'
          ? 'proposal-form'
          : (journey.target ?? 'operation-review'),
      );
    }
  }
  useDemoTour(
    treasuryTour(state, proposal, journey, role),
    w.busy || w.loading,
  );
  return (
    <Shell
      {...w}
      title="Team Treasury"
      subtitle="Review a transfer, collect two independent simulated approvals and follow the outcome."
      onAction={w.act}
      onRefresh={w.refresh}
    >
      {state && (
        <>
          {journey && <JourneyProgress journey={journey} />}
          <div className="stats">
            <section className="card balance" data-tour-id="vault-balance">
              <p className="eyebrow">{state.vault.name.toUpperCase()}</p>
              <div className="balance-value">
                {displayAmount(state.vault.balance)}
                <small>{state.vault.asset}</small>
              </div>
              <p className="muted">
                Pre-funded fixture · {state.vault.network}
              </p>
            </section>
            <section className="card">
              <p className="eyebrow" data-tour-id="vault-authority">
                SAFE AUTHORITY
              </p>
              <h2>
                {state.vault.threshold} of {state.vault.owners.length}{' '}
                Independent Owners
              </h2>
              <p>
                {state.vault.owners
                  .map((a) => actorProfiles[a].label)
                  .join(' · ')}
              </p>
              <p className="intent">
                {state.vault.safe} · nonce {state.vault.nonce} · owner set{' '}
                {state.vault.ownerVersion}
              </p>
              <p className="muted">
                A staff role is not an owner signature. Every approval in this
                preview is synthetic.
              </p>
            </section>
          </div>
          <div className="two-col">
            <section className="card">
              <h2>Transfer Proposal</h2>
              {['proposer', 'admin'].includes(role) ? (
                <form
                  id="proposal-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void w
                      .act('/proposals', {
                        amount,
                        counterparty: 'acme',
                        scenario,
                      })
                      .then((saved) => {
                        if (saved) {
                          setSelected('');
                          focusSection('operation-review');
                        }
                      });
                  }}
                >
                  <label htmlFor="recipient">Approved counterparty</label>
                  <input
                    id="recipient"
                    value="Acme Labs · preview:approved-counterparty:acme"
                    readOnly
                  />
                  <AmountField
                    id="amount"
                    label="Amount in DEMO_USDC"
                    value={amount}
                    onChange={setAmount}
                    hint="This exact amount and the approved destination are frozen into the proposal."
                  />
                  <DemoScenarios>
                    <label htmlFor="outcome">
                      Synthetic settlement outcome
                    </label>
                    <select
                      id="outcome"
                      value={scenario}
                      onChange={(e) => setScenario(e.target.value)}
                    >
                      {['confirmed', 'failed', 'unknown'].map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  </DemoScenarios>
                  <button disabled={w.busy || !!amountError(amount)}>
                    Prepare Proposal
                  </button>
                </form>
              ) : (
                <p className="muted">
                  Only a proposer or admin can prepare transfers. Signer roles
                  can approve only their own review; viewers cannot mutate.
                </p>
              )}
              {role === 'admin' && (
                <details className="demo-tools">
                  <summary>Advanced Demo Controls</summary>
                  <p>
                    Fixture stale-state control: increment nonce and owner-set
                    version to invalidate outstanding reviews.
                  </p>
                  <button
                    className="secondary"
                    disabled={w.busy}
                    onClick={() => setInvalidate(true)}
                  >
                    Invalidate Outstanding Fixture Reviews
                  </button>
                </details>
              )}
            </section>
            <section className="card">
              <h2>Vault Proposals</h2>
              {!state.proposals.length ? (
                <p className="empty">No proposals in this vault.</p>
              ) : (
                <div className="entity-list">
                  {state.proposals.map((p) => (
                    <button
                      className="entity-row"
                      aria-pressed={p.id === proposal?.id}
                      key={p.id}
                      data-tour-id={`vault-proposal-${p.id}`}
                      onClick={() => {
                        setSelected(p.id);

                        focusSection('operation-review');
                      }}
                    >
                      <span>
                        {p.amount} {p.asset}
                        <small>
                          Nonce {p.nonce} · {p.simulatedApprovals.length}/2
                          Simulated Approvals
                        </small>
                      </span>
                      <span className={`state ${p.state}`}>
                        {statusLabel(p.state)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>
          {proposal && (
            <section className="card" id="operation-review">
              <p className="eyebrow">EXACT TRANSACTION REVIEW</p>
              <h2>Proposal · {statusLabel(proposal.state)}</h2>
              <Review proposal={proposal} />
              <StatusHelp status={proposal.state} noun="Transfer" />
              <p className="notice">
                {proposal.simulatedApprovals.length}/2 simulated owner
                approvals. This is not governance attestation or a cryptographic
                Safe signature.
              </p>
              <div className="actions">
                {role === 'signer' &&
                  ['awaiting_quorum', 'ready'].includes(proposal.state) && (
                    <button
                      data-tour-id="owner-approve"
                      disabled={
                        w.busy ||
                        proposal.simulatedApprovals.includes(state.actor)
                      }
                      onClick={() =>
                        void w.act(
                          `/preview/proposals/${proposal.id}/approve`,
                          { digest: proposal.digest },
                        )
                      }
                    >
                      Simulate Own Owner Approval
                    </button>
                  )}
                {['proposer', 'admin'].includes(role) &&
                  proposal.state === 'ready' && (
                    <button
                      data-tour-id="submit-operation"
                      disabled={w.busy}
                      onClick={() =>
                        void w.act(`/preview/proposals/${proposal.id}/submit`, {
                          digest: proposal.digest,
                        })
                      }
                    >
                      Submit Synthetic Transfer
                    </button>
                  )}
              </div>
              {proposal.state === 'unknown' && (
                <p className="notice">
                  Outcome unresolved. No balance change is confirmed; reconcile
                  this transfer before creating another submission.
                </p>
              )}
              {proposal.state === 'stale' && (
                <p className="notice">
                  Nonce, owner set or review expired. Prepare a new proposal and
                  collect new approvals.
                </p>
              )}
            </section>
          )}
          {journey && (
            <JourneyGuide journey={journey} busy={w.busy} onNext={nextStep} />
          )}
          <ConfirmDialog
            open={invalidate}
            title="Invalidate Outstanding Reviews?"
            description="This preview-only control advances the vault nonce and owner-set version. Outstanding reviews become stale and need new approvals. No real Safe is changed."
            confirmLabel="Invalidate Demo Reviews"
            busy={w.busy}
            onClose={() => setInvalidate(false)}
            onConfirm={() => w.act('/preview/vault/advance-nonce')}
          />
        </>
      )}
    </Shell>
  );
}
/** Displays the immutable scope and intent that each fixture owner reviews. */
function Review({ proposal: p }: { proposal: Proposal }) {
  return (
    <>
      <dl>
        <dt>Amount</dt>
        <dd>
          {p.amount} {p.asset}
        </dd>
        <dt>Destination</dt>
        <dd className="intent">{p.recipient}</dd>
        <dt>Safe</dt>
        <dd className="intent">{p.safe}</dd>
        <dt>Network / nonce</dt>
        <dd>
          {p.network} / {p.nonce}
        </dd>
        <dt>Owner set</dt>
        <dd>{p.ownerVersion}</dd>
        <dt>Current approvals</dt>
        <dd>
          {p.simulatedApprovals.map((a) => actorProfiles[a].label).join(', ') ||
            'None'}
        </dd>
      </dl>
      <TechnicalDetails>
        <p className="intent">Frozen intent {p.digest}</p>
        <p className="intent">
          Proposal {p.id} · Owner-set version {p.ownerVersion}
        </p>
      </TechnicalDetails>
    </>
  );
}
