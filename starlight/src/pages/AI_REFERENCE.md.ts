// Legacy URL: the old site linked /AI_REFERENCE.md from every page. Serve the same content as
// /llms-full.txt (a static host cannot redirect, and a copy keeps existing tool configs working).
export { GET } from './llms-full.txt.ts';
