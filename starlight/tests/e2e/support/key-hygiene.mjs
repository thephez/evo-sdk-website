// Where key material must never appear after it is typed into the explorer.
/** Returns a list of places (strings) where any of `secrets` was found; [] when clean. */
export async function keyLeaks(page, root, secrets) {
  const found = [];
  const storage = await page.evaluate(() => {
    const dump = (store) => { const out = {}; for (let i = 0; i < store.length; i += 1) { const k = store.key(i); out[k] = store.getItem(k); } return out; };
    return { localStorage: JSON.stringify(dump(window.localStorage)), sessionStorage: JSON.stringify(dump(window.sessionStorage)), cookie: document.cookie, url: window.location.href, history: JSON.stringify(window.history.state ?? null) };
  });
  const code = (await root.getByTestId('explorer-code').count()) ? await root.getByTestId('explorer-code').innerText() : '';
  const places = { ...storage, page_url: page.url(), 'explorer-code': code };
  for (const secret of secrets.filter(Boolean)) {
    for (const [place, text] of Object.entries(places)) {
      if (text.includes(secret) || text.includes(encodeURIComponent(secret))) found.push(place);
    }
  }
  return [...new Set(found)];
}
