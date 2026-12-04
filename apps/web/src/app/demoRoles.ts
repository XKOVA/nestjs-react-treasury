import type { DemoRole } from '../components/Experience.js';
/** Labels only for the server-isolated preview selector; never a source of live authority. */
export const demoRoles: DemoRole[] = [
  {
    id: 'proposer',
    label: 'Proposer',
    detail: 'Prepare a transfer and submit it after quorum.',
    recommended: true,
    extra: false,
  },
  {
    id: 'owner1',
    label: 'Owner One',
    detail: 'Review and add the first simulated owner approval.',
    recommended: false,
    extra: false,
  },
  {
    id: 'owner2',
    label: 'Owner Two',
    detail: 'Add an independent second approval.',
    recommended: false,
    extra: false,
  },
  {
    id: 'owner3',
    label: 'Owner Three',
    detail: 'Try the alternate third owner.',
    recommended: false,
    extra: true,
  },
  {
    id: 'admin',
    label: 'Vault Admin',
    detail: 'Explore setup permissions and stale-review controls.',
    recommended: false,
    extra: true,
  },
  {
    id: 'viewer',
    label: 'Viewer',
    detail: 'Read proposals without mutation permissions.',
    recommended: false,
    extra: true,
  },
  {
    id: 'outsider',
    label: 'Other vault viewer',
    detail: 'Verify isolation from a different vault.',
    recommended: false,
    extra: true,
  },
];
