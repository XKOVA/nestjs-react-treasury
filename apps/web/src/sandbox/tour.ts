import type { DemoTourStage } from '../components/DemoTour.js';
import type { SavedWork } from './client.js';

/** Presentation-only chapter inputs. Never pass a CSRF token, typed-data payload, admission or mutation handler. */
export interface WorkforceTourState {
  staffId?: string;
  work?: Pick<SavedWork, 'reference' | 'state' | 'kind' | 'ledger'>;
  hasActiveWallet: boolean;
  approvalHeld?: boolean;
  enrollmentOpen: boolean;
  reviewReference?: string;
  outcome?: {
    id: string;
    state: string;
    signatures: number;
    threshold: number;
  };
}
/** Explains the next safe real control from validated saved state, without performing it. */
export function workforceTour(input: WorkforceTourState): DemoTourStage {
  const {
    staffId,
    work,
    hasActiveWallet,
    approvalHeld,
    enrollmentOpen,
    reviewReference,
    outcome,
  } = input;
  if (staffId && work?.kind === 'ledger' && work.ledger) {
    const v = work.ledger;
    const accepted = v.phase === 'accepted';
    const reserved = [
      'unreserved',
      'reserving',
      'reservation_unknown',
    ].includes(v.phase);
    const unknown = ['mutation_unknown', 'authorization_unknown'].includes(
      v.phase,
    );
    const approvalReview =
      v.phase === 'held' &&
      v.approval?.state === 'ready' &&
      v.reviewedApprovalVersion !== v.approval.version;
    if (v.phase === 'resource_ready')
      return {
        id: `ledger-ready:${work.reference}`,
        title: 'Continue With the Assigned Resource',
        instruction:
          'The exact resource is ready under its explicit grant. Continue with token deployment or its financial workflow; signatures, quorum and settlement have their own steps.',
        actionTarget:
          v.receipt?.operation === 'tokenization.control_safe.create'
            ? 'ledger-start'
            : 'workspace',
        points: [
          {
            target: 'ledger-request',
            title: 'Assignment Is Verified',
            body: 'This state came from the current resource API after a new login. A later payment or token operation still needs its own authorization and actual outcome.',
          },
        ],
      };
    const target = reserved
      ? 'ledger-reserve'
      : accepted
        ? v.requiresFreshLogin
          ? 'ledger-signout'
          : 'ledger-lifecycle'
        : unknown
          ? 'ledger-refresh-receipt'
          : approvalReview
            ? 'ledger-review-approval'
            : work.state === 'authorization_required'
              ? 'workforce-authorize'
              : v.phase === 'held' && v.approval?.state !== 'ready'
                ? 'ledger-refresh-receipt'
                : 'ledger-perform';
    return {
      id: `ledger:${work.reference}:${v.phase}:${work.state}:${v.approval?.version ?? 0}:${v.requiresFreshLogin}`,
      title: reserved
        ? 'Reserve the Exact Saved Request'
        : accepted
          ? v.requiresFreshLogin
            ? 'Assign the New Resource and Sign In Again'
            : 'Read the Exact Resource Lifecycle'
          : unknown
            ? 'Reconcile the Same Request'
            : approvalReview
              ? 'Review the Ready Approval Version'
              : work.state === 'authorization_required'
                ? 'Authorize the Frozen Request'
                : 'Continue the Exact Resource Request',
      instruction: reserved
        ? 'Use the retained request and key. Recovering a reservation never repeats the underlying business operation.'
        : accepted
          ? 'Console assignment and a new staff session precede resource use. Local acceptance is not deployment, wallet signing or settlement.'
          : unknown
            ? 'Read its own receipt. No replacement financial write or consumed proof is replayed.'
            : approvalReview
              ? 'Inspect the immutable approval fingerprint and requirement plus the current ready version. Continuing still needs a new provider grant.'
              : 'Use the real application control after reviewing this same frozen material. The tour does not reserve, approve or execute it.',
      actionTarget: target,
      waiting: unknown || (v.phase === 'held' && v.approval?.state !== 'ready'),
      points: [
        {
          target: 'ledger-request',
          title: 'Keep Identity and Outcome Separate',
          body: 'The current person, application, exact request and resource are checked by the backend. A local result never grants the creator new authority.',
        },
      ],
    };
  }
  if (staffId && approvalHeld && work)
    return {
      id: `held:${work.reference}`,
      title: 'Await Governance Approval',
      instruction:
        'Keep this exact request and have the authorized Console reviewer inspect its approval reference. Read existing state; the guide cannot approve or replace the request.',
      actionTarget: 'workforce-refresh',
      waiting: true,
      points: [
        {
          target: 'saved-request',
          title: 'Approval Is Still Pending',
          body: 'A held acknowledgment is not authorization, a wallet signature or a confirmed financial operation. No replacement mutation is issued.',
        },
      ],
    };
  if (staffId && outcome?.state === 'confirmed')
    return {
      id: `confirmed:${outcome.id}`,
      title: 'Inspect the Confirmed Outcome',
      instruction:
        'The API reports this existing operation as confirmed. Review its authoritative details and receipt.',
      actionTarget: 'workspace',
      complete: true,
      points: [
        {
          target: 'workspace',
          title: 'Confirmation Is Separate',
          body: 'A login, fresh proof, wallet signature or quorum did not establish this result. The existing operation now reports confirmation.',
        },
      ],
    };
  if (staffId && work && ['unknown', 'requesting'].includes(work.state))
    return {
      id: `unknown:${work.reference}`,
      title: 'Read the Unresolved Operation',
      instruction:
        'Refresh the existing state and preserve this request reference. No replacement mutation is sent by this guide.',
      actionTarget: 'workforce-refresh',
      waiting: true,
      points: [
        {
          target: 'saved-request',
          title: 'Unknown Stays Unknown',
          body: 'A lost response is not failure or permission to create another operation.',
        },
      ],
    };
  if (
    staffId &&
    work?.kind === 'signature' &&
    work.state === 'completed' &&
    outcome &&
    outcome.signatures > 0 &&
    outcome.signatures < outcome.threshold
  )
    return {
      id: `handoff:${outcome.id}:${outcome.signatures}`,
      title: 'Continue as an Independent Owner',
      instruction:
        'Sign out, use the other owner’s real provider account and reopen the same proposal. One person cannot supply both owners.',
      actionTarget: 'workforce-signout',
      points: [
        {
          target: 'workspace',
          title: 'Quorum Is Still Incomplete',
          body: 'The current owner has contributed. A separate authorized owner must provide their own real signature.',
        },
      ],
    };
  if (
    staffId &&
    work &&
    ['product', 'register-wallet', 'signature'].includes(work.kind) &&
    ['prepared', 'authorized'].includes(work.state)
  )
    return {
      id: `perform:${work.reference}:${work.state}`,
      title: 'Continue the Exact Saved Request',
      instruction:
        'Review the frozen request and continue explicitly. Its opaque reference preserves retry identity.',
      actionTarget: 'workforce-perform',
      points: [
        {
          target: 'saved-request',
          title: 'Preserve the Existing Operation',
          body: 'The real application control executes only this saved input. The guide never submits a signature, transaction or registration.',
        },
      ],
    };
  if (
    staffId &&
    outcome &&
    ['submitted', 'relayed', 'submission_pending'].includes(outcome.state)
  )
    return {
      id: `pending:${outcome.id}`,
      title: 'Observe the Existing Operation',
      instruction:
        'Submission is pending confirmation. Refresh its authoritative state instead of sending another mutation.',
      actionTarget: 'workforce-refresh',
      waiting: true,
      points: [
        {
          target: 'workspace',
          title: 'Wait for Authoritative State',
          body: 'A transaction hash or relay acknowledgment does not prove settlement.',
        },
      ],
    };
  return !staffId
    ? {
        id: 'workforce-login',
        title: 'Sign In as Institution Staff',
        instruction:
          'Use your real configured provider. Console access and member login do not grant staff authority.',
        actionTarget: 'workforce-login',
        points: [
          {
            target: 'workforce-purpose',
            title: 'Four Distinct Checks',
            body: 'Staff SSO, exact fresh authorization, wallet signing and Safe quorum/settlement are independent.',
          },
          {
            target: 'workforce-login',
            title: 'Use the Registered Provider',
            body: 'The backend binds the exact subject to this application and its explicit roles/resources.',
          },
        ],
      }
    : work?.state === 'authorization_required'
      ? {
          id: `authorize:${work.reference}`,
          title: 'Review the Fresh Human Request',
          instruction:
            'Read the saved immutable request and review digest, then choose Continue to Provider yourself.',
          actionTarget: 'workforce-authorize',
          points: [
            {
              target: 'saved-request',
              title: 'Authorize This Exact Request',
              body: 'The returned nonce and native signed claims must satisfy the registered policy. The guide cannot approve it.',
            },
          ],
        }
      : !hasActiveWallet
        ? {
            id: `enroll:${work?.state ?? 'new'}`,
            title: 'Enroll Your Canonical Staff Wallet',
            instruction:
              'Authorize the exact request, review the returned enrollment payload and sign it in its short-lived isolated ceremony.',
            actionTarget: enrollmentOpen
              ? 'enrollment-sign'
              : 'workforce-enroll',
            points: [
              {
                target: enrollmentOpen ? null : 'workforce-wallet',
                title: 'Prove Your Own Wallet',
                body: 'The returned canonical UUID payload is signed unchanged. No private key is exported and no transfer is authorized.',
              },
            ],
          }
        : reviewReference
          ? {
              id: `sign:${reviewReference}`,
              title: 'Sign the Exact Safe Intent',
              instruction:
                'Review Safe, chain, recipient/calldata, nonce, digest and your registered wallet, then sign yourself.',
              actionTarget: 'workforce-sign',
              points: [
                {
                  target: 'signing-review',
                  title: 'Independent Human and Wallet Proof',
                  body: 'Fresh provider authorization permits only this purpose-bound ceremony. The real wallet signature is submitted separately.',
                },
              ],
            }
          : {
              id: `workspace:${staffId}`,
              title: 'Prepare or Resume the Existing Operation',
              instruction:
                'Choose your granted resource, prepare the exact request or select an existing proposal, and follow its authoritative state.',
              actionTarget: 'workspace',
              points: [
                {
                  target: 'workspace',
                  title: 'Current Granted Resources Only',
                  body: 'A staff role never signs for another owner. Each independent owner signs in through their own provider session.',
                },
                {
                  target: 'workforce-purpose',
                  title: 'Observe Quorum and Confirmation',
                  body: 'One signature may remain below threshold. Read the existing operation until its actual confirmed, failed or unresolved outcome.',
                },
              ],
            };
}
