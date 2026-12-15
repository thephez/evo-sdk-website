// Type pages (813 of them) do not need the 191-operation sidebar: replace the operation groups with
// one link each to the reference index. Keeps every page's sidebar small and the build ~3x lighter.
import { defineRouteMiddleware } from '@astrojs/starlight/route-data';

const OPERATION_GROUPS = new Set(['Queries', 'State transitions']);

export const onRequest = defineRouteMiddleware((context) => {
  const route = context.locals.starlightRoute;
  if (!route.id.startsWith('types/') && route.id !== 'types') return;
  const href = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}reference/`;
  route.sidebar = route.sidebar.map((entry) =>
    entry.type === 'group' && OPERATION_GROUPS.has(entry.label)
      ? { type: 'link', label: entry.label, href, isCurrent: false, badge: undefined, attrs: {} }
      : entry,
  );
});
