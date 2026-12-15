// Sidebar is derived from the generated spec so new operations appear without hand edits.
import fs from 'node:fs';

const spec = JSON.parse(fs.readFileSync(new URL('./generated/spec.json', import.meta.url), 'utf8'));

function operationGroups(group) {
  const categories = new Map();
  for (const op of spec.operations.filter((entry) => entry.group === group)) {
    if (!categories.has(op.category)) categories.set(op.category, { label: op.categoryLabel, collapsed: true, items: [] });
    categories.get(op.category).items.push({ label: op.label, link: `/${op.slug}/` });
  }
  return [...categories.values()];
}

export const sidebar = [
  { label: 'Start here', items: [{ label: 'Overview', link: '/' }, { label: 'Getting started', link: '/guides/getting-started/' }] },
  { label: 'Tools', items: [{ label: 'Playground', link: '/playground/' }, { label: 'Coverage', link: '/reference/coverage/' }, { label: 'AI and machine-readable', link: '/ai/' }] },
  { label: 'Queries', collapsed: false, items: operationGroups('queries') },
  { label: 'State transitions', collapsed: true, items: operationGroups('transitions') },
  { label: 'Types', collapsed: true, items: [{ label: 'Type reference', link: '/types/' }] },
];
