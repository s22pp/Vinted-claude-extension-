import type { BrowserContext } from '@playwright/test';
import { expect, fakeGemini, fakeLabelServer, setGeminiKey, test } from './fixtures';
import { DEFAULT_FAV_NO_OFFER } from '../../src/intelligence/fav-messages';

/** Yesterday at this time (seconds): always the calendar's yesterday, whatever the hour the suite runs (not now − 26 h). */
function sameTimeYesterday(): number {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return Math.floor(d.getTime() / 1000);
}

/** Fake vinted.fr: an HTML page for the tab ERA opens, and JSON with the verified field names only. */
async function fakeVinted(context: BrowserContext, opts: { loggedIn: boolean; bundleFavs?: boolean; shirtDeals?: boolean; extra?: object[]; orders?: object[]; purchases?: object[]; searchMoved?: boolean; sortRefused?: boolean; searchDead?: boolean; searchSamePath?: boolean; searchPageCards?: boolean | 'altOnly'; soldStatusRefused?: boolean; soldPage2Down?: boolean; wardrobePage2Down?: boolean; labelRateLimited?: boolean; labelNeverReady?: boolean; replyFails?: boolean; editForm?: 'ok' | 'ambiguous' | 'twoDescriptions'; lockPrice?: boolean; lockTitle?: boolean; titleMax?: number; draftPriceLocked?: boolean; replyHidden?: boolean; replyStoredButFails?: boolean; readBackDown?: boolean; buyerMessages?: boolean; publishPage?: boolean; offerRateLimited?: boolean; shirtFavourites?: number; item110Title?: string; purchasesSlowMs?: number; onPurchasesRead?: () => void; extraUploads?: boolean }) {
  const calls: { method: string; path: string; csrf: string | null; body?: string | null; at?: number }[] = [];
  // Test fixture only: the wardrobe can change between two imports (listings deleted, published again).
  const state = { saved: false, replies: {} as Record<string, string[]>, hide: new Set<number>(), add: [] as object[], draft: null as object | null, drafts: new Map<number, object>(), published: new Map<number, number>(), labelOrdered: false, hidden101: false, photos: 0, published555: false, deleted: new Map<number, number>() };
  const prices: Record<string, string> = { '101': '59.0' };
  const descriptions: Record<string, string> = { '101': 'Veste Harrington, bon état.' };
  const titles: Record<string, string> = { '101': 'Veste Harrington Ralph Lauren M' };
  const clicked: string[] = [];
  // Test fixture only: Vinted's image server (a tiny JPEG header is enough).
  await context.route('https://images1.vinted.net/**', (route) => route.fulfill({ contentType: 'image/jpeg', body: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]) }));
  await context.route('https://www.vinted.fr/**', (route) => {
    const url = new URL(route.request().url());
    // Test fixture only: the draft's page — « Enregistrer le brouillon » and « Ajouter » (publish); publishing leaves /edit.
    const draftPage = /^\/items\/(\d+)\/(edit|published)$/.exec(url.pathname);
    if (opts.publishPage && draftPage && (draftPage[1] === '555' || state.drafts.has(Number(draftPage[1])))) {
      const id = Number(draftPage[1]);
      if (draftPage[2] === 'edit')
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<html><body><form action="/items/${id}/published" method="get"><label for="title">Titre</label><input id="title" type="text" value="brouillon">
          <button type="button">Enregistrer le brouillon</button><button type="button">Supprimer le brouillon</button><button type="submit">Ajouter</button></form></body></html>`,
        });
      state.published.set(id, Date.now());
      if (id === 555) state.published555 = true;
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<html><body>Annonce publiée</body></html>' });
    }
    if (/^\/items\/\d+\/edit$/.test(url.pathname) && opts.editForm) {
      const id = url.pathname.split('/')[2]!;
      // Test fixture only: a form with a price field, a description, a delete button, a boost button and a save button.
      const second = opts.editForm === 'ambiguous' ? '<label for="p2">Prix de réserve</label><input id="p2" name="price2">' : '';
      const desc = (descriptions[id] ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const title = (titles[id] ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      return route.fulfill({
        // As Vinted serves its pages: UTF-8 (accents in the seller's text read as they are).
        contentType: 'text/html; charset=utf-8',
        body: `<html><body><form id="f">
          <label for="${opts.editForm === 'ambiguous' ? 'p1' : 'price'}">Prix</label><input id="${opts.editForm === 'ambiguous' ? 'p1' : 'price'}" value="59,00">${second}
          <input type="search" placeholder="Rechercher un titre" aria-label="Rechercher">
          <label for="title">Titre</label><input id="title" type="text" maxlength="${opts.titleMax ?? 100}" value="${title}">
          ${
            opts.editForm === 'twoDescriptions'
              ? // Two fields that both say "description", neither named exactly so: which one is meant cannot be told.
                `<label for="d1">Description</label><textarea id="d1">${desc}</textarea><label for="d2">Description courte</label><textarea id="d2"></textarea>`
              : `<label for="description">Description</label><textarea id="description">${desc}</textarea>`
          }
          <button type="button" onclick="fetch('/fake/click?b=delete',{method:'POST'})">Supprimer</button>
          <button type="button" onclick="fetch('/fake/click?b=boost',{method:'POST'})">Booster</button>
          <button type="submit">Enregistrer</button></form>
          <script>document.getElementById('f').addEventListener('submit', async (e) => { e.preventDefault();
            await fetch('/fake/save?id=${id}', { method: 'POST', body: JSON.stringify({ price: document.querySelector('input').value, title: document.getElementById('title').value, description: document.querySelector('textarea').value }) });
            location.href = '/items/${id}'; });</script></body></html>`,
      });
    }
    if (url.pathname === '/fake/save') {
      const id = url.searchParams.get('id')!;
      const saved = JSON.parse(route.request().postData() ?? '{}') as { price: string; title: string; description: string };
      if (!opts.lockPrice) prices[id] = saved.price.replace(',', '.');
      state.saved = true;
      if (!opts.lockTitle) titles[id] = saved.title;
      descriptions[id] = saved.description;
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === '/fake/click') {
      clicked.push(url.searchParams.get('b')!);
      return route.fulfill({ status: 204 });
    }
    if (url.pathname === '/my_orders' && url.searchParams.get('order_type') === 'purchased')
      // Test fixture only: the purchases page calls an orders endpoint ERA learns by observation (late on demand: the
      // purchases page open and answering, still being read, when the seller's next click comes).
      return route.fulfill({ contentType: 'text/html', body: `<html><body>achats<script>setTimeout(() => fetch('/api/v2/my_orders?era_test=purchased&page=1&per_page=20'), ${opts.purchasesSlowMs ?? 0})</script></body></html>` });
    if (url.pathname === '/api/v2/my_orders' && (url.searchParams.get('era_test') === 'purchased' || url.searchParams.get('type') === 'purchased')) {
      opts.onPurchasesRead?.();
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ my_orders: opts.purchases ?? [{ title: 'Veste Harrington Ralph Lauren taille M', price: { amount: '18.0' }, date: '2026-08-01', status: 'Terminée' }] }) });
    }
    if (url.pathname === '/catalog' && opts.searchPageCards) {
      // Test fixture only: as seen on the seller's account (Sept. 2026) — the search page brings its listings with it,
      // calls no search API (only promoted closets), and shows a promoted closet block of another member.
      const q = url.searchParams.get('search_text') ?? '';
      const card = (id: number, title: string) => `<div class="feed-grid__item"><a href="/items/${id}-annonce?referrer=catalog" title="${title}"></a></div>`;
      // Variant: the link names the listing only through its image; brand, size and price are what the card shows.
      if (opts.searchPageCards === 'altOnly') {
        const shown = (id: number, name: string, lines: string[]) => `<div class="feed-grid__item"><a href="/items/${id}-annonce"><img alt="${name}" width="10" height="10"></a>${lines.map((l) => `<p>${l}</p>`).join('')}</div>`;
        return route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: `<html><body><div class="feed-grid">${shown(811, 'Veste Harrington', ['Ralph Lauren', 'M · Très bon état', '45,00 €', '48,85 € incl.'])}${shown(812, 'Blouson Harrington', ['Ralph Lauren', 'L · Bon état', '39,00 €', '41,65 € incl.'])}</div></body></html>`,
        });
      }
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<html><body><div class="closet-promotion">${card(990, 'Pull, marque: Zara, 5,00 €, 5,95 € inclus')}</div><div class="feed-grid">${card(801, 'Veste Harrington, marque: Ralph Lauren, état: Très bon état, taille: M, 45,00 €, 48,85 € inclus')}${card(802, 'Veste Harrington vintage, marque: Ralph Lauren, état: Bon état, taille: L, 38,00 €, 41,60 € inclus')}${card(803, 'Blouson Ralph Lauren, marque: Ralph Lauren, taille: M, 52,00 €, 55,30 € inclus')}</div><script>fetch('/api/v2/promoted_closets?search_text=' + encodeURIComponent(${JSON.stringify(q)}))</script></body></html>`,
      });
    }
    if (url.pathname === '/catalog' && opts.searchSamePath)
      // Test fixture only: the search page calls the same path as ERA (with its own paging), which answers 404 to ERA.
      return route.fulfill({
        contentType: 'text/html',
        body: `<html><body>search<script>fetch('/api/v2/catalog/items?page=1&per_page=96&time=1&search_text=' + encodeURIComponent(${JSON.stringify(url.searchParams.get('search_text') ?? '')}))</script></body></html>`,
      });
    if (url.pathname === '/catalog' && opts.searchMoved)
      // Test fixture only: the search page calls an endpoint ERA does not know yet.
      return route.fulfill({
        contentType: 'text/html',
        body: `<html><body>search<script>fetch('/api/v2/era-test/search?search_text=' + encodeURIComponent(${JSON.stringify(url.searchParams.get('search_text') ?? '')}) + '&page=1&per_page=24')</script></body></html>`,
      });
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const method = route.request().method();
    const record = () => calls.push({ method, path: url.pathname + url.search, csrf: route.request().headers()['x-csrf-token'] ?? null, body: route.request().postData(), at: Date.now() });
    // Test fixture only: a new favourite (member 555 on item 101, an hour ago), as the notifications feed shows it.
    if (url.pathname === '/web/api/notifications/notifications') {
      record();
      const fav = (subject: number) => ({ entry_type: 20, link: 'vintedfr://member?id=555', subject_id: subject, updated_at: new Date(Date.now() - 3_600_000).toISOString() });
      return json({ code: 0, notifications: opts.bundleFavs ? [fav(101), fav(102)] : [fav(101)] });
    }
    // Test fixture only: pages carry a CSRF token like Vinted's, which API calls must echo.
    if (!url.pathname.startsWith('/api/')) return route.fulfill({ contentType: 'text/html', body: '<html><head><meta name="csrf-token" content="t-123"></head><body>vinted</body></html>' });
    record();
    // Test fixture only: conversations, messages, offers — enough to watch what the automations send.
    if (url.pathname === '/api/v2/conversations' && method === 'POST') return json({ conversation: { id: 9001 } });
    if (url.pathname === '/api/v2/conversations/9001')
      return json({ conversation: { messages: [], opposite_user: { id: 555, login: 'alice' }, transaction: { id: 7001, item_title: 'Veste Harrington Ralph Lauren M', offer_price: { amount: '59.0' } } } });
    if (/^\/api\/v2\/conversations\/\d+\/replies$/.test(url.pathname) && opts.replyFails) return json({ code: 500 }, 500);
    // Test fixture only: the orders' conversations (94xx) keep the messages sent, and show them back (unless told not to).
    // Test fixture only: two buyers wrote (95xx) — a plain question about listing 101, and a problem with an order.
    if (opts.buyerMessages && /^\/api\/v2\/conversations\/95\d\d\/replies$/.test(url.pathname) && method === 'POST') {
      (state.replies[url.pathname.split('/')[4]!] ??= []).push((JSON.parse(route.request().postData() ?? '{}') as { reply: { body: string } }).reply.body);
      return json({});
    }
    if (opts.buyerMessages && /^\/api\/v2\/conversations\/95\d\d$/.test(url.pathname)) {
      const id = url.pathname.split('/')[4]!;
      const body = id === '9500' ? 'Bonjour, elle taille comment ?' : 'Bonjour, le colis est arrivé abîmé, je veux un remboursement';
      return json({ conversation: { id: Number(id), item: { id: 101 }, messages: [{ id: 1, entity_type: 'message', entity: { body, user_id: 556 }, created_at_ts: Math.floor(Date.now() / 1000) - 600 }, ...(state.replies[id] ?? []).map((b, i) => ({ id: 10 + i, entity_type: 'message', entity: { body: b, user_id: 100000001 } }))] } });
    }
    if (/^\/api\/v2\/conversations\/94\d\d\/replies$/.test(url.pathname) && method === 'POST') {
      const id = url.pathname.split('/')[4]!;
      (state.replies[id] ??= []).push((JSON.parse(route.request().postData() ?? '{}') as { reply: { body: string } }).reply.body);
      // Vinted kept the message, but the answer is a server error: the send looks failed.
      return opts.replyStoredButFails ? json({ code: 500 }, 500) : json({});
    }
    if (/^\/api\/v2\/conversations\/94\d\d$/.test(url.pathname)) {
      const id = url.pathname.split('/')[4]!;
      return json({ conversation: { id: Number(id), messages: opts.replyHidden ? [] : (state.replies[id] ?? []).map((body, i) => ({ id: i + 1, entity_type: 'message', entity: { body } })) } });
    }
    // Test fixture only: Vinted slowing the seller down (429) on an offer.
    if (/^\/api\/v2\/transactions\/\d+\/offers$/.test(url.pathname) && opts.offerRateLimited) return json({ code: 106 }, 429);
    if (/^\/api\/v2\/conversations\/\d+\/replies$/.test(url.pathname) || /^\/api\/v2\/transactions\/\d+\/offers$/.test(url.pathname) || /offer_requests\/\d+\/(accept|reject)$/.test(url.pathname)) return json({});
    if (url.pathname === '/api/v2/inbox' && opts.buyerMessages)
      return json({ conversations: ['9500', '9501'].map((id) => ({ id: Number(id), updated_at: new Date(Date.now() - 600_000).toISOString(), last_message: { user_id: state.replies[id]?.length ? 100000001 : 556 } })) });
    if (url.pathname === '/api/v2/inbox')
      return json({ conversations: [{ id: 9100, transaction: { id: 7100, item_id: 101, item_title: 'Veste Harrington Ralph Lauren M', item_price: { amount: '59.0' }, offer: { id: 8100, status: 'pending', price: { amount: '40.0' }, user_id: 556 } } }] });
    // Test fixture only: once the form is saved, Vinted cannot be read back (a server error on every read of the listing).
    if (opts.readBackDown && state.saved && (url.pathname === '/api/v2/item_upload/items/101' || url.pathname.startsWith('/api/v2/wardrobe/'))) return json({ code: 500 }, 500);
    if (url.pathname === '/api/v2/users/current') return opts.loggedIn ? json({ user: { id: 100000001, login: 'boutique-test' } }) : json({ code: 100 }, 401);
    // A full first page of the wardrobe (96 listings), then page 2 unavailable.
    if (url.pathname.startsWith('/api/v2/wardrobe/100000001/items') && opts.wardrobePage2Down) {
      if (url.searchParams.get('page') === '2') return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      return json({ items: Array.from({ length: 96 }, (_, i) => ({ id: 5000 + i, title: `Article ${i}`, price: '20.0', view_count: 1, favourite_count: 0, is_draft: false, is_closed: false, is_hidden: false, photos: [] })) });
    }
    if (url.pathname.startsWith('/api/v2/wardrobe/100000001/items'))
      return json({
        items: [
          { id: 101, title: titles['101'], price: { amount: prices['101'], currency_code: 'EUR' }, view_count: 212, favourite_count: 9, brand_title: 'Ralph Lauren', size_title: 'M', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: null, is_main: true, high_resolution: { timestamp: 1756000000 } }] },
          { id: 102, title: "Jean Levi's 501 W32", price: '30.0', view_count: 40, favourite_count: 1, brand_title: '', is_draft: false, is_closed: false, is_hidden: false, photos: [] },
          { id: 103, title: 'Veste Carhartt Detroit M', price: { amount: '80.0' }, view_count: 300, favourite_count: 14, brand_title: 'Carhartt', is_draft: false, is_closed: true, is_hidden: false, photos: [] },
          ...(opts.extra ?? []),
          ...state.add,
        ].filter((it) => !state.hide.has((it as { id: number }).id)),
        pagination: { total_entries: 3 },
      });
    // Test fixture only: Vinted's upload helpers and a draft endpoint that remembers what it was sent.
    if (url.pathname === '/api/v2/item_upload/suggestions/categories' && method === 'POST') return json({ suggested_category_id: 1812 });
    if (url.pathname === '/api/v2/item_upload/brands') return json({ brands: [{ id: 4273, title: 'Polo Ralph Lauren' }, { id: 88, title: 'Ralph Lauren' }] });
    if (url.pathname === '/api/v2/item_upload/size_groups') return json({ size_groups: [{ sizes: [{ id: 207, title: 'S' }, { id: 208, title: 'M' }] }] });
    if (url.pathname === '/api/v2/catalogs/1812/package_sizes') return json({ package_sizes: [{ id: 1 }, { id: 2 }, { id: 3 }] });
    if (url.pathname === '/api/v2/item_upload/drafts' && method === 'POST') {
      state.draft = JSON.parse(route.request().postData() ?? '{}').draft;
      // Test fixture only: drafts numbered from 555, one per copy.
      const id = 555 + state.drafts.size;
      state.drafts.set(id, state.draft!);
      return json({ draft: { id } });
    }
    const draftRead = /^\/api\/v2\/item_upload\/items\/(\d+)$/.exec(url.pathname);
    if (draftRead && (draftRead[1] === '555' || state.drafts.has(Number(draftRead[1])))) {
      const id = Number(draftRead[1]);
      const d = (state.drafts.get(id) ?? state.draft) as { title?: string; price?: string; assigned_photos?: { id: number }[] } | null;
      const published = id === 555 ? state.published555 : state.published.has(id);
      return json({ item: { id, title: d?.title, price: opts.draftPriceLocked ? '25.0' : d?.price, is_draft: !published, photos: (d?.assigned_photos ?? []).map((p) => ({ id: p.id, full_size_url: `https://images1.vinted.net/t/copy/${p.id}.jpeg` })) } });
    }
    // Test fixture only: a listing with no favourite, its photos, the upload route and the delete route.
    if (url.pathname === '/api/v2/photos' && method === 'POST') return json({ photo: { id: 7001 + state.photos++, url: 'https://images1.vinted.net/t/new.jpeg' } });
    // Test fixture only: another listing of the seller's, read for its copy (fields from the wardrobe entry).
    const extraRead = /^\/api\/v2\/item_upload\/items\/(\d+)$/.exec(url.pathname);
    const extra = opts.extraUploads && extraRead && extraRead[1] !== '110' ? (opts.extra ?? []).find((e) => (e as { id: number }).id === Number(extraRead[1])) : undefined;
    if (extra) {
      const e = extra as { id: number; title: string; price: string; brand_title?: string; favourite_count?: number; photos?: { url: string }[] };
      return state.deleted.has(e.id)
        ? json({ code: 404 }, 404)
        : json({ item: { id: e.id, title: e.title, description: `${e.title}, très bon état.`, price: { amount: e.price, currency_code: 'EUR' }, brand: e.brand_title ?? '', size_id: 209, catalog_id: 1803, status_id: 2, package_size_id: 1, color_ids: [9], favourite_count: e.favourite_count ?? 0, is_draft: false, photos: (e.photos ?? []).map((ph, i) => ({ id: i + 1, full_size_url: ph.url })) } });
    }
    if (url.pathname === '/api/v2/item_upload/items/110')
      return state.deleted.has(110)
        ? json({ code: 404 }, 404)
        : json({
            item: {
              id: 110,
              title: opts.item110Title ?? 'Chemise Pierre Cardin L',
              description: 'Chemise Pierre Cardin, coton, très bon état.',
              price: { amount: '25.0', currency_code: 'EUR' },
              brand_id: 5575,
              brand: 'Pierre Cardin',
              size_id: 209,
              catalog_id: 1803,
              status_id: 2,
              package_size_id: 1,
              color_ids: [9],
              favourite_count: opts.shirtFavourites ?? 0,
              is_draft: false,
              photos: [{ id: 1, full_size_url: 'https://images1.vinted.net/t/110/1.jpeg' }, { id: 2, full_size_url: 'https://images1.vinted.net/t/110/2.jpeg' }],
            },
          });
    if (/^\/api\/v2\/items\/\d+\/delete$/.test(url.pathname) && method === 'POST') {
      const id = Number(url.pathname.split('/')[4]);
      state.deleted.set(id, Date.now());
      state.hide.add(id);
      return json({});
    }
    // Test fixture only: an order's conversation, a label Vinted makes after it is ordered, a hide that reads back.
    if (url.pathname === '/api/v2/conversations/9200') return json({ conversation: { transaction: { id: 7200, shipment_id: 6200, shipment: { status: 1 } } } });
    if (url.pathname === '/api/v2/conversations/9201') return json({ conversation: { transaction: { id: 7201, shipment_id: 6201 } } });
    if (url.pathname === '/api/v2/shipments/6201/label_url') return json({ label_url: 'https://labels.example/6201.pdf', code: 0 });
    if (url.pathname === '/api/v2/shipments/6200/label_url' && opts.labelRateLimited) return json({ code: 106 }, 429);
    if (url.pathname === '/api/v2/shipments/6200/label_url' && opts.labelNeverReady) return json({ label_url: null, code: 0 });
    if (url.pathname === '/api/v2/shipments/6200/label_url') return json({ label_url: state.labelOrdered ? 'https://labels.example/6200.pdf' : null, code: 0 });
    if (url.pathname === '/api/v2/user_addresses/default_shipping_address') return json({ user_address: { id: 42 } });
    if (url.pathname === '/api/v2/transactions/7200/shipment/order' && method === 'PUT') {
      state.labelOrdered = true;
      return json({});
    }
    if (url.pathname === '/api/v2/items/101/is_hidden' && method === 'PUT') {
      state.hidden101 = JSON.parse(route.request().postData() ?? '{}').is_hidden === true;
      return json({});
    }
    if (url.pathname === '/api/v2/item_upload/items/101')
      return json({ item: { id: 101, title: titles['101'], description: descriptions['101'], photos: [{ full_size_url: 'https://images1.vinted.net/t/101/1.jpeg' }, { full_size_url: 'https://images1.vinted.net/t/101/2.jpeg' }], price: prices['101'], is_hidden: state.hidden101 } });
    // Test fixture only: the sold Carhartt's own upload data (Vinted's ids for that kind of article).
    if (url.pathname === '/api/v2/item_upload/items/103') return json({ item: { id: 103, title: 'Veste Carhartt Detroit M', catalog_id: 2551, brand_id: 362, brand: 'Carhartt', size_id: 208, status_id: 2, package_size_id: 2, price: '80.0' } });
    if (url.pathname.startsWith('/api/v2/item_upload/items/')) return json({ item: { id: 101, price: prices['101'] } });
    if (url.pathname === '/api/v2/era-test/search')
      return json({ items: [{ id: 9, title: 'Veste Ralph Lauren', price: '50.0', brand_title: 'Ralph Lauren' }], pagination: { total_entries: 120 } });
    if (url.pathname === '/api/v2/catalog/items' && (opts.searchMoved || opts.searchDead || opts.searchSamePath || opts.searchPageCards)) return json({ code: 404 }, 404);
    if (url.pathname === '/api/v2/promoted_closets') return json({ promoted_closets: [], pagination: {}, page_info: {}, code: 0 });
    if (url.pathname === '/api/v2/catalog/items' && opts.sortRefused && url.searchParams.has('order')) return json({ code: 404 }, 404);
    // Test fixture only: a collaboration found under its parts, never under "uniqlo x kaws"; an unknown brand found nowhere.
    if (url.pathname === '/api/v2/catalog/items') {
      const q = (url.searchParams.get('search_text') ?? '').toLowerCase();
      if (opts.shirtDeals && /chemise/.test(q))
        return json({ items: [{ id: 601, title: 'Chemise Oxford Ralph Lauren L', price: '8.0', brand_title: 'Ralph Lauren', url: 'https://www.vinted.fr/items/601-x' }, { id: 602, title: 'Chemise Ralph Lauren slim', price: '40.0', brand_title: 'Ralph Lauren' }], pagination: { total_entries: 2 } });
      if (/zorgblat/.test(q) || /uniqlo x kaws/.test(q)) return json({ items: [], pagination: { total_entries: 0 } });
      if (/kaws/.test(q))
        return json({
          items: Array.from({ length: 10 }, (_, i) => ({ id: 700 + i, title: `T-shirt Uniqlo x Kaws blanc M ${i}`, price: String(14 + i), brand_title: 'UNIQLO', size_title: 'M' })),
          pagination: { total_entries: 10 },
        });
    }
    // Test fixture only: a search for a brand ERA does not know yet returns listings sold under it.
    if (url.pathname === '/api/v2/catalog/items' && /bonobo/i.test(url.searchParams.get('search_text') ?? ''))
      return json({ items: [{ id: 31, title: 'Chemise Bonobo lin', price: '18.0', brand_title: 'Bonobo', size_title: 'L' }, { id: 32, title: 'Chemise en lin Bonobo', price: '22.0', brand_title: 'Bonobo', size_title: 'L' }], pagination: { total_entries: 40 } });
    if (url.pathname === '/api/v2/catalog/items')
      return json({ items: [{ id: 9, title: 'Veste Ralph Lauren', price: '50.0', brand_title: 'Ralph Lauren' }], pagination: { total_entries: 960 } });
    // Vinted refusing `status=all`, with 25 sales over two pages: page 2 must be asked in the plain form too.
    if (url.pathname === '/api/v2/my_orders' && opts.soldStatusRefused) {
      if (url.searchParams.has('status')) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      const page = Number(url.searchParams.get('page') ?? 1);
      const n = page === 1 ? 20 : page === 2 ? 5 : 0;
      return json({ my_orders: Array.from({ length: n }, (_, i) => ({ title: `Article vendu ${page}-${i}`, price: { amount: '20.0' }, date: '2026-09-01', status: 'Terminée' })) });
    }
    // A full first page of sales (one of them a listing of the wardrobe), then page 2 unavailable.
    if (url.pathname === '/api/v2/my_orders' && opts.soldPage2Down) {
      if (url.searchParams.get('page') === '2') return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      const filler = Array.from({ length: 19 }, (_, i) => ({ title: `Article vendu ${i}`, price: { amount: '20.0' }, date: '2026-09-01', status: 'Terminée' }));
      return json({ my_orders: [{ title: 'Veste Carhartt Detroit M', price: { amount: '75.0' }, date: '2026-09-10', status: 'Terminée' }, ...filler] });
    }
    if (url.pathname === '/api/v2/my_orders')
      return json({ my_orders: [{ title: 'Veste Carhartt Detroit M', price: { amount: '75.0' }, date: '2026-09-10', status: 'Terminée' }, ...(opts.orders ?? [])] });
    return json({}, 404);
  });
  return Object.assign(calls, { clicked, prices, descriptions, titles, state });
}

test('one click imports stock + sales, opening vinted.fr by itself', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/onboarding`);
  await page.getByRole('button', { name: /Continuer/ }).click();
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).click();
  await expect(page.getByRole('heading', { name: 'Renseignez vos coûts' })).toBeVisible({ timeout: 20_000 });
  await page.goto(`${base}#/stock?filter=all`);
  await expect(page.locator('tbody tr[aria-rowindex]')).toHaveCount(3);
  await expect(page.getByText('Veste Harrington Ralph Lauren M')).toBeVisible();
  // Costs are never guessed.
  await expect(page.getByText('DÉMO')).toHaveCount(0);
  await page.goto(`${base}#/sales`);
  await expect(page.locator('tr', { hasText: 'Veste Carhartt Detroit M' })).toBeVisible();
  // Read-only and within budget.
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
  expect(calls.length).toBeLessThanOrEqual(5);
  // The tab ERA opened in the background is closed again.
  expect(context.pages().some((p) => p.url().startsWith('https://www.vinted.fr'))).toBe(false);
});

test('re-import updates instead of duplicating', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  const btn = page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first();
  await btn.click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.getByRole('button', { name: /Actualiser/ }).first().click();
  await expect(page.getByText(/0 nouveaux articles · 3 mis à jour/)).toBeVisible({ timeout: 40_000 });
  // The sold order is matched to the sale it already created: still one sale, not two.
  await page.goto(`${base}#/sales`);
  // Sales rows only: the Records card names the best sale too.
  await expect(page.locator('tr', { hasText: 'Veste Carhartt Detroit M' })).toHaveCount(1);
  // Dated by the order (10 Sept.), not by the import day, even though Vinted gave no publication date.
  const row = page.locator('tr', { hasText: 'Veste Carhartt Detroit M' });
  await expect(row).toContainText('10 sept.');
});

test('two sales under the same title stay two sales, import after import', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: true, extra: [{ id: 105, title: 'Veste Carhartt Detroit M', price: '70.0', view_count: 50, favourite_count: 3, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Veste Carhartt Detroit M', price: { amount: '68.0' }, date: '2026-09-18', status: 'Terminée' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.getByRole('button', { name: /Actualiser/ }).first().click();
  await expect(page.getByText(/0 nouveaux articles · 4 mis à jour/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales`);
  await expect(page.locator('tr', { hasText: 'Veste Carhartt Detroit M' })).toHaveCount(2);
});

test('a listing deleted and published again stays ONE article, with its history; a deleted one leaves the stock', async ({ context, base }) => {
  const v = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // On Vinted: the Harrington is deleted then published again (new id, zero views); the Levi's is deleted.
  v.state.hide.add(101);
  v.state.hide.add(102);
  v.state.add.push({ id: 201, title: 'Veste Harrington Ralph Lauren M', price: { amount: '55.0' }, view_count: 3, favourite_count: 0, brand_title: 'Ralph Lauren', size_title: 'M', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: null, is_main: true, high_resolution: { timestamp: 1758700000 } }] });
  await page.getByRole('button', { name: /Actualiser/ }).first().click();
  await expect(page.getByText(/1 republication reconnue/)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText(/1 annonce disparue de Vinted/)).toBeVisible();
  await page.goto(`${base}#/stock?filter=all`);
  const row = page.getByText('Veste Harrington Ralph Lauren M');
  await expect(row).toHaveCount(1);
  await row.click();
  await expect(page.getByText(/l’ancienne annonce avait 212 vues et 9 favoris/)).toBeVisible();
  await expect(page.getByTestId('repost-memory')).toContainText('Republiée 1 fois');
});

test('an order Vinted says needs the seller: first in Today, a checklist, then the printable label in one click', async ({ context, base }) => {
  // Test fixture only: the carrier the label PDF is downloaded from (never the network: the download is then instant).
  const closeCarrier = await fakeLabelServer();
  const calls = await fakeVinted(context, { loggedIn: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/today`);
  await page.getByRole('button', { name: /1 commande attend une action sur Vinted/ }).click();
  await expect(page).toHaveURL(/#\/sales\?ship=1/);
  const card = page.getByTestId('to-ship');
  await expect(card).toContainText('Sweat Nike vintage L');
  await card.getByLabel('Photo de l’article avant emballage (preuve d’état)').check();
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] };
    w.__opened = [];
    window.open = (u?: string | URL) => (w.__opened.push(String(u)), null);
  });
  await card.getByRole('button', { name: 'Obtenir le bordereau' }).click();
  await expect(page.getByText('Bordereau prêt')).toBeVisible({ timeout: 40_000 });
  const put = calls.find((c) => c.method === 'PUT')!;
  expect(put.path).toBe('/api/v2/transactions/7200/shipment/order');
  expect(JSON.parse(put.body!)).toEqual({ seller_address_id: 42, drop_off_type: null, label_type: 'printable' });
  expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(['https://labels.example/6200.pdf']);
  await closeCarrier();
});

test('the icon as a remote control: the Pilote’s state and what is left for the seller, each line opening its screen', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const popup = await context.newPage();
  await popup.goto(base.replace('dashboard.html', 'popup.html'));
  const pilot = popup.getByTestId('glance-pilot');
  await expect(pilot).toContainText('Désactivé : ERA ne fait rien tout seul');
  // What is left for the seller: the physical part — here the parcel to pack and drop off.
  const ship = popup.getByTestId('glance-you').locator('[data-task="toShip"]');
  await expect(ship).toContainText('1 colis à emballer et déposer');
  const opened = context.waitForEvent('page');
  await ship.click();
  await (await opened).waitForURL(/dashboard\.html#\/parcels$/);
  // Switched on in Pilote: the icon says when the next round is.
  await page.goto(`${base}#/automations`);
  await page.getByTestId('pilot').getByLabel('Activer les tournées automatiques').check();
  await expect(pilot).toContainText(/Prochaine tournée à \d+ h/);
  await expect(pilot).toContainText('Actif');
});

test('label: Vinted limits the requests while ERA looks for it → nothing ordered, everything stops', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, labelRateLimited: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales?ship=1`);
  const card = page.getByTestId('to-ship');
  await card.getByLabel('Photo de l’article avant emballage (preuve d’état)').check();
  await card.getByRole('button', { name: 'Obtenir le bordereau' }).click();
  // A block while ERA looks for the label: never taken for "no label yet" (the budget's halt also refuses what follows).
  await expect.poll(() => calls.filter((c) => c.path.includes('/label_url')).length, { timeout: 40_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(3000);
  expect(calls.filter((c) => c.method !== 'GET')).toEqual([]);
  expect(calls.some((c) => c.path.includes('default_shipping_address'))).toBe(false);
});

test('label ordered but not made yet: a second click looks again, never orders a second time', async ({ context, base }) => {
  test.setTimeout(150_000);
  const calls = await fakeVinted(context, { loggedIn: true, labelNeverReady: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales?ship=1`);
  const card = page.getByTestId('to-ship');
  await card.getByLabel('Photo de l’article avant emballage (preuve d’état)').check();
  const orders = () => calls.filter((c) => c.method === 'PUT' && c.path.endsWith('/shipment/order')).length;
  await card.getByRole('button', { name: 'Obtenir le bordereau' }).click();
  await expect(page.getByText(/pas encore fabriqué/).first()).toBeVisible({ timeout: 60_000 });
  expect(orders()).toBe(1);
  await card.getByRole('button', { name: 'Obtenir le bordereau' }).click();
  await expect(page.getByText(/déjà commandé/).first()).toBeVisible({ timeout: 30_000 });
  expect(orders()).toBe(1);
});

test('not logged in: clear message, Vinted tab brought forward', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: false });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/Connectez-vous à Vinted/)).toBeVisible({ timeout: 20_000 });
  expect(context.pages().some((p) => p.url().startsWith('https://www.vinted.fr'))).toBe(true);
});

test('statuses: posted / reserved / sold are filterable, and sold items get a price in one step', async ({ context, base }) => {
  await fakeVinted(context, {
    loggedIn: true,
    extra: [
      { id: 104, title: 'Pull Lacoste L', price: '35.0', view_count: 80, favourite_count: 3, brand_title: 'Lacoste', is_draft: false, is_closed: false, is_hidden: false, is_reserved: true, photos: [] },
      { id: 105, title: 'Sweat Stone Island XL', price: '110.0', view_count: 150, favourite_count: 6, brand_title: 'Stone Island', is_draft: false, is_closed: true, is_hidden: false, photos: [] },
    ],
    // An old sale whose listing is no longer in the wardrobe.
    orders: [{ title: 'Chemise Burberry M', price: { amount: '48.0' }, date: '2026-03-02', status: 'Terminée' }],
  });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/5 nouveaux articles/)).toBeVisible({ timeout: 40_000 });

  await page.goto(`${base}#/stock`);
  await expect(page.getByRole('button', { name: /Réservés\s*1/ })).toBeVisible();
  await page.getByRole('button', { name: /Réservés/ }).click();
  await expect(page.locator('tbody tr[aria-rowindex]')).toHaveCount(1);
  await expect(page.locator('tbody tr[aria-rowindex]').first()).toContainText('Pull Lacoste L');
  await page.getByRole('button', { name: /^Vendus/ }).click();
  await expect(page.locator('tbody tr[aria-rowindex]')).toHaveCount(3);

  // The old order is a real sale even though its listing is gone.
  await page.goto(`${base}#/sales?p=all`);
  await page.getByRole('button', { name: 'Tout' }).click();
  await expect(page.getByText('Chemise Burberry M')).toBeVisible();
  // Sold on Vinted without an order → to complete, inline.
  await expect(page.getByRole('heading', { name: 'Ventes à compléter' })).toBeVisible();
  await page.getByLabel(/Prix encaissé — Sweat Stone Island XL/).fill('100');
  await page.getByRole('button', { name: 'Valider' }).click();
  await expect(page.getByRole('heading', { name: 'Ventes à compléter' })).toHaveCount(0);
  await expect(page.locator('tbody').getByText('Sweat Stone Island XL')).toBeVisible();
});

test('connection diagnostic pinpoints the failing link and produces a report', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  for (const s of ['Extension (service worker)', 'Onglet vinted.fr', 'Session Vinted', 'Lecture du dressing', 'Recherche de comparables'])
    await expect(page.locator('#diagnostic li').filter({ hasText: s }).getByText('✓')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#diagnostic')).toContainText('connecté · id 100000001');
  await expect(page.locator('#diagnostic')).toContainText('≥ 960');
});

test('diagnostic stops at the session when logged out', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: false });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const session = page.locator('#diagnostic li').filter({ hasText: 'Session Vinted' });
  // 40 s like every first read here: the background vinted.fr tab may need its one reload (see ensureVintedTab);
  // alone this step takes 17–19 s, under a full parallel run it went past 20 s.
  await expect(session.getByText('✗')).toBeVisible({ timeout: 40_000 });
  await expect(session).toContainText('NOT_LOGGED_IN · HTTP 401 · /api/v2/users/current');
  await expect(page.locator('#diagnostic li').filter({ hasText: 'Lecture du dressing' })).toHaveCount(0);
});

test('search moved (404): ERA learns the endpoint from Vinted’s own search page, then uses it', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, searchMoved: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const catalog = page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' });
  await expect(catalog.getByText('✓')).toBeVisible({ timeout: 40_000 });
  await expect(catalog).toContainText('via /api/v2/era-test/search');
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
  // The learned endpoint is reused directly next time (no second discovery). Two catalog/items tries
  // happened once: the default form, then the plain form a production tool uses.
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  await expect(page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' }).getByText('✓')).toBeVisible({ timeout: 20_000 });
  expect(calls.filter((c) => c.path.startsWith('/api/v2/catalog/items')).length).toBe(2);
});

test('search unreachable everywhere: the report lists every try, the journal keeps it', async ({ context, base }) => {
  // Every search form fails, then the search page is opened: ~35 s at best, and the diagnostic may first reopen
  // its vinted.fr tab (see importThenOpen). The wait below needs room inside the test's own time.
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true, searchDead: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const catalog = page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' });
  await expect(catalog.getByText('✗')).toBeVisible({ timeout: 60_000 });
  await expect(catalog).toContainText('forme par défaut /api/v2/catalog/items → HTTP 404');
  await expect(catalog).toContainText('forme simple → HTTP 404');
  await expect(page.getByText('Journal technique (dernières erreurs Vinted)')).toBeVisible();
});

test('search page on the same path, refused all the same: every try reported, nothing learned, the search paused', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true, searchSamePath: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const catalog = page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' });
  await expect(catalog.getByText('✗')).toBeVisible({ timeout: 60_000 });
  // One report with every try — never a bare "HTTP 404" — and what Vinted's own search page called.
  await expect(catalog).toContainText('forme par défaut /api/v2/catalog/items → HTTP 404');
  await expect(catalog).toContainText('forme simple → HTTP 404');
  await expect(catalog).toContainText('adresse de la page de recherche /api/v2/catalog/items → HTTP 404');
  await expect(catalog).toContainText('même chemin que la page de Vinted');
  await expect(catalog).toContainText('appels observés sur la page de recherche : /api/v2/catalog/items');
  // The address that failed is not kept; the search is paused (no call that can only fail again).
  const stored = await page.evaluate(async () => {
    const req = indexedDB.open('era-intelligence');
    const db: IDBDatabase = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    const get = (key: string) =>
      new Promise<unknown>((r) => {
        const q = db.transaction('settings').objectStore('settings').get(key);
        q.onsuccess = () => r((q.result as { value?: unknown } | undefined)?.value ?? null);
      });
    return { template: await get('vintedSearchTemplate'), down: (await get('vintedSearchDown')) as { until: number } | null };
  });
  expect(stored.template).toBeNull();
  expect(stored.down!.until).toBeGreaterThan(Date.now());
  // ERA's own calls (they carry the page's CSRF token; the page's own search call does not here): three, all GET.
  expect(calls.filter((c) => c.path.startsWith('/api/v2/catalog/items') && c.csrf !== null)).toHaveLength(3);
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
});

test('API search gone (404), results only on the search page: comparables read from its cards, then straight from the page', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true, searchPageCards: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const catalog = page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' });
  await expect(catalog.getByText('✓')).toBeVisible({ timeout: 60_000 });
  // The three listings of the grid, not the promoted closet's; no total on the page: unknown, never 0.
  await expect(catalog).toContainText('3 comparables · total ? · via la page de recherche Vinted');
  const apiSearch = () => calls.filter((c) => c.path.startsWith('/api/v2/catalog/items') && c.csrf !== null).length;
  expect(apiSearch()).toBe(2);
  // promoted_closets is never taken for a search.
  expect(calls.some((c) => c.path.startsWith('/api/v2/promoted_closets') && c.csrf !== null)).toBe(false);
  // Next time: straight to the page, no API call that can only answer 404.
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  await expect(page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' }).getByText('✓')).toBeVisible({ timeout: 60_000 });
  expect(apiSearch()).toBe(2);
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
});

test('search refuses the sort parameter (404): the plain form works, no page discovery, CSRF echoed', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, sortRefused: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const catalog = page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' });
  await expect(catalog.getByText('✓')).toBeVisible({ timeout: 40_000 });
  const search = calls.filter((c) => c.path.startsWith('/api/v2/catalog/items'));
  expect(search.map((c) => c.path.includes('order='))).toEqual([true, false]);
  expect(search.every((c) => c.csrf === 't-123')).toBe(true);
  expect(calls.some((c) => c.path.includes('era-test'))).toBe(false);
});

/**
 * Imports the stock, then opens the jacket. 40 s like every import here: when the background vinted.fr tab's first load
 * fails, ERA reloads it once before reading (see ensureVintedTab).
 */
async function importThenOpen(page: import('@playwright/test').Page, base: string) {
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/stock?filter=listed`);
  await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Veste Harrington' }).click();
}

test('price edit on Vinted: only the price, saved, then verified on Vinted', async ({ context, base }) => {
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const page = await context.newPage();
  await importThenOpen(page, base);
  await page.getByRole('button', { name: 'Modifier le prix sur Vinted' }).click();
  await page.getByLabel('Nouveau prix').fill('49');
  await page.getByRole('button', { name: 'Appliquer sur Vinted', exact: true }).click();
  await expect(page.getByText('Prix mis à jour sur Vinted : 49 €')).toBeVisible({ timeout: 40_000 });
  expect(fake.prices['101']).toBe('49');
  expect(fake.clicked).toEqual([]); // never delete, never boost
  await expect(page.locator('header').getByText('49 €')).toBeVisible();
  // Next to the action, the route is no longer "experimental" once seen working here.
  await expect(page.locator('.card', { hasText: 'Prix sur Vinted' }).getByText('Vérifié ici')).toBeVisible();
  // Journaled like every write, so the integration shows what was seen working (here: the fake, not the real account).
  await page.goto(`${base}#/settings`);
  const row = page.locator('.integ__row', { hasText: 'Modification de prix' });
  await expect(row).toContainText('Vérifié ici · 1');
  await expect(row).toHaveAttribute('data-state', 'VERIFIED');
});

test('a cost unknown in the stock table: the field is in the row, typed and saved there, the row is not opened', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/stock?filter=listed`);
  // The jeans: no cost known, no other advice before it.
  const row = page.locator('tbody tr[aria-rowindex]').filter({ hasText: '501 W32' });
  await row.getByTestId('inline-cost').click();
  const field = row.getByLabel('Prix d’achat');
  await expect(field).toBeFocused();
  await field.fill('18');
  await field.press('Enter');
  await expect(page).toHaveURL(/#\/stock/);
  await expect(row.getByTestId('inline-cost')).toHaveCount(0);
  await expect(row).toContainText('18 €');
});

test('ambiguous form: nothing is saved on Vinted', async ({ context, base }) => {
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ambiguous' });
  const page = await context.newPage();
  await importThenOpen(page, base);
  await page.getByRole('button', { name: 'Modifier le prix sur Vinted' }).click();
  await page.getByLabel('Nouveau prix').fill('49');
  await page.getByRole('button', { name: 'Appliquer sur Vinted', exact: true }).click();
  await expect(page.getByText('Modification annulée avant enregistrement')).toBeVisible({ timeout: 40_000 });
  expect(fake.prices['101']).toBe('59.0');
});

test('price saved but Vinted cannot be read back: said "not confirmed", never done nor failed', async ({ context, base }) => {
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok', readBackDown: true });
  const page = await context.newPage();
  await importThenOpen(page, base);
  await page.getByRole('button', { name: 'Modifier le prix sur Vinted' }).click();
  await page.getByLabel('Nouveau prix').fill('49');
  await page.getByRole('button', { name: 'Appliquer sur Vinted', exact: true }).click();
  await expect(page.getByText('Prix 49 € enregistré, non confirmé')).toBeVisible({ timeout: 40_000 });
  expect(fake.prices['101']).toBe('49');
  // ERA's own copy is left as it was (not verified): the next import aligns it.
  await expect(page.locator('header').getByText('59 €')).toBeVisible();
  await page.goto(`${base}#/settings`);
  await expect(page.locator('.integ__row', { hasText: 'Modification de prix' })).not.toHaveAttribute('data-state', 'VERIFIED');
});

test('Vinted refuses the price: ERA says so instead of claiming success', async ({ context, base }) => {
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok', lockPrice: true });
  const page = await context.newPage();
  await importThenOpen(page, base);
  await page.getByRole('button', { name: 'Modifier le prix sur Vinted' }).click();
  await page.getByLabel('Nouveau prix').fill('49');
  await page.getByRole('button', { name: 'Appliquer sur Vinted', exact: true }).click();
  await expect(page.getByText('Vinted n’a pas pris le nouveau prix')).toBeVisible({ timeout: 40_000 });
  expect(fake.prices['101']).toBe('59.0');
  // The failure is the integration's current state, with what Vinted showed.
  await page.goto(`${base}#/settings`);
  const row = page.locator('.integ__row', { hasText: 'Modification de prix' });
  await expect(row).toHaveAttribute('data-state', 'FAILING');
  await expect(row).toContainText('NOT_APPLIED · Vinted affiche toujours 59');
});

test('purchases: real buying prices imported and attached to stock by themselves when the match is sure', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/stock`);
  // A sure match: attached with no click — its real cost on the article, nothing left « à rattacher ».
  await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Veste Harrington' }).click();
  // 18 € + 0,70 € + 5 % buyer protection = 19,60 €
  await expect(page.locator('header').getByText('19,60 €')).toBeVisible({ timeout: 45_000 });
  await page.goto(`${base}#/stock`);
  await expect(page.getByText('1 achat Vinted à rattacher')).toHaveCount(0);
});

test('automations: a simulation sends nothing; a real run writes only whitelisted requests, with the page token', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  await page.getByLabel('Activer pour les nouveaux favoris').check();
  await page.getByLabel('Activer le tri des offres reçues').check();
  const log = page.getByTestId('auto-log');
  // Messages without an offer: the seller keeps only the "vous" one they like, shown on their own listing.
  const noOffer = page.getByTestId('messages-no-offer');
  await expect(noOffer).toContainText('la veste Ralph Lauren');
  await noOffer.getByRole('checkbox').nth(0).uncheck();
  await noOffer.getByRole('checkbox').nth(1).uncheck();
  await noOffer.getByRole('checkbox').nth(3).check();

  // Simulation: reads only. The purchase cost is unknown: the floor is optional, the offer goes at −10 % alone.
  const before = calls.length;
  await page.getByRole('button', { name: 'Simuler', exact: true }).first().click();
  await expect(log).toContainText('offre 54,00 €', { timeout: 30_000 });
  expect(calls.slice(before).every((c) => c.method === 'GET')).toBe(true);

  // Real run on the new favourite: open the conversation, send the message, make the offer — nothing else.
  await page.getByRole('button', { name: 'Lancer maintenant' }).first().click();
  const sent = 'Hello ! J’ai vu ton favori sur la veste Ralph Lauren 🙂 Je te fais 54 € au lieu de 59 €, l’offre t’attend dans la conversation.';
  const writes = () => calls.filter((c) => c.method !== 'GET');
  // (The simulation already logged this text: wait for the real writes.)
  await expect.poll(() => writes().length, { timeout: 60_000 }).toBe(3);
  await expect(log).toContainText(sent);
  expect(writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations', 'POST /api/v2/conversations/9001/replies', 'POST /api/v2/transactions/7001/offers']);
  expect(JSON.parse(writes()[1]!.body!).reply.body).toBe(sent);
  expect(JSON.parse(writes()[0]!.body!)).toEqual({ initiator: 'seller_enters_notification', item_id: 101, opposite_user_id: 555 });
  expect(JSON.parse(writes()[2]!.body!)).toEqual({ offer: { price: '54.00', currency: 'EUR' } });
  expect(writes().map((w) => w.csrf)).toEqual(['t-123', 't-123', 't-123']);

  // Offer received: 40 € on 59 € (68 %) → one counter-offer at 92 % → 55 €.
  await page.getByRole('button', { name: 'Lancer maintenant' }).nth(1).click();
  await expect(log).toContainText('contre-offre 55,00 €', { timeout: 60_000 });
  const counter = writes().slice(3);
  expect(counter.map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/transactions/7100/offers']);
  expect(JSON.parse(counter[0]!.body!)).toEqual({ offer: { price: '55.00', currency: 'EUR' } });
});

for (const hidden of [false, true])
  test(`parcel delivered → one message to the buyer, once${hidden ? '; not shown back in the conversation → said not confirmed' : ', read back in the conversation'}`, async ({ context, base }) => {
    test.setTimeout(120_000);
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    const calls = await fakeVinted(context, {
      loggedIn: true,
      replyHidden: hidden,
      orders: [
        { title: 'Jean Levi’s 501 W32', price: { amount: '30.0' }, date: day(3), status: 'Colis livré', conversation_id: 9401, transaction_id: 7401 },
        { title: 'Chemise Oxford Ralph Lauren L', price: { amount: '25.0' }, date: day(2), status: 'En cours de livraison', conversation_id: 9402, transaction_id: 7402 },
        { title: 'Pull Lacoste L', price: { amount: '22.0' }, date: day(4), status: 'Colis livré' },
        { title: 'Sweat Nike M', price: { amount: '18.0' }, date: day(40), status: 'Colis livré', conversation_id: 9403, transaction_id: 7403 },
      ],
    });
    const page = await context.newPage();
    await page.goto(`${base}#/settings`);
    await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
    await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
    await page.goto(`${base}#/automations`);
    const card = page.getByTestId('auto-delivered');
    await card.getByLabel('Activer le message après livraison').check();
    await expect(card.getByTestId('auto-delivered-preview')).toContainText('Votre colis est bien arrivé : merci beaucoup pour votre achat ! Si l’article vous a plu, n’hésitez pas à valider la commande et à me laisser une évaluation');
    // The status words of the imported sales, and how ERA reads them, without a call.
    const seen = card.getByTestId('auto-delivered-statuses');
    await expect(seen).toContainText(/Colis livré ×\d ✓/);
    await expect(seen).toContainText('En cours de livraison');
    await expect(seen).not.toContainText('En cours de livraison ✓');
    const log = page.getByTestId('auto-log');
    const writes = () => calls.filter((c) => c.method !== 'GET');

    // Simulation: reads only; the delivered order is found, the one on its way is not.
    await card.getByRole('button', { name: 'Simuler', exact: true }).click();
    await expect(log).toContainText('Jean Levi’s 501 W32 · Colis livré', { timeout: 30_000 });
    await expect(log).toContainText('Vinted ne donne pas la conversation de cette commande');
    await expect(log).toContainText('commande trop ancienne');
    expect(writes()).toEqual([]);

    // Real run: one message, in that order's conversation, nothing else.
    await card.getByRole('button', { name: 'Lancer maintenant' }).click();
    await expect.poll(() => writes().length, { timeout: 60_000 }).toBe(1);
    expect(writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations/9401/replies']);
    const body = JSON.parse(writes()[0]!.body!).reply.body as string;
    expect(body).toMatch(/^Bonjour ! Votre colis est bien arrivé : merci beaucoup pour votre achat !/);
    expect(body).toMatch(/abonnez-vous à mon compte pour ne pas les manquer\. Bonne (journée|soirée) !$/);
    await expect(log).toContainText(hidden ? 'envoyé, pas relu dans la conversation (non confirmé)' : 'relu dans la conversation', { timeout: 30_000 });

    // Another pass: the same order is never messaged twice.
    await card.getByRole('button', { name: 'Lancer maintenant' }).click();
    await expect(log.locator('tr', { hasText: 'Colis livré → message' }).first()).toContainText('0 faites', { timeout: 60_000 });
    expect(writes()).toHaveLength(1);
  });

test('parcel delivered: a send that failed without a clear refusal is looked for in the conversation, never sent twice', async ({ context, base }) => {
  test.setTimeout(120_000);
  const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
  const calls = await fakeVinted(context, { loggedIn: true, replyStoredButFails: true, orders: [{ title: 'Jean Levi’s 501 W32', price: { amount: '30.0' }, date: day(3), status: 'Colis livré', conversation_id: 9401, transaction_id: 7401 }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  const card = page.getByTestId('auto-delivered');
  await card.getByLabel('Activer le message après livraison').check();
  const log = page.getByTestId('auto-log');
  const writes = () => calls.filter((c) => c.method !== 'GET');
  await card.getByRole('button', { name: 'Lancer maintenant' }).click();
  await expect(log).toContainText('HTTP 500', { timeout: 60_000 });
  expect(writes()).toHaveLength(1);
  // Next pass: the message is in the conversation (Vinted kept it): nothing is sent again.
  await card.getByRole('button', { name: 'Lancer maintenant' }).click();
  await expect(log).toContainText('déjà dans la conversation (envoi précédent arrivé) : rien renvoyé', { timeout: 60_000 });
  expect(writes()).toHaveLength(1);
  expect(calls.state.replies['9401']).toHaveLength(1);
});

test('autopilot round: refresh, then the automations switched on, then what is left — the Vinted tab it opened is closed', async ({ context, base }) => {
  test.setTimeout(150_000);
  const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
  const calls = await fakeVinted(context, { loggedIn: true, orders: [{ title: 'Jean Levi’s 501 W32', price: { amount: '30.0' }, date: day(3), status: 'Colis livré', conversation_id: 9401, transaction_id: 7401 }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  // Direct mode: the delivered message and the offers are on by default — the round runs them.
  await expect(page.getByTestId('auto-delivered').getByLabel('Activer le message après livraison')).toBeChecked();
  const pilot = page.getByTestId('pilot');
  await pilot.getByLabel('Activer les tournées automatiques').check();
  await expect(pilot.getByTestId('pilot-next')).toContainText(/Prochaine tournée : .* à (9|13|21) h\./);
  await expect(pilot.getByLabel('Tournée 3', { exact: true })).toHaveValue('21');
  await expect(pilot).toContainText('Colis livrés ✓');
  await expect(pilot).toContainText('Offres reçues ✓');
  const before = calls.length;
  // Counted as Chrome sees them (a tab on an error page still has its vinted.fr address).
  const vintedTabs = () => context.serviceWorkers().at(-1)!.evaluate(() => chrome.tabs.query({ url: 'https://www.vinted.fr/*' }).then((ts) => ts.length));
  const tabsBefore = await vintedTabs();
  await pilot.getByRole('button', { name: 'Lancer une tournée maintenant' }).click();
  await expect(page.getByTestId('auto-log').locator('tr', { hasText: 'Pilote automatique' }).first()).toContainText(/Tournée de \d+ h faite/, { timeout: 90_000 });
  const row = page.getByTestId('auto-log').locator('tr', { hasText: 'Pilote automatique' }).first();
  await expect(row).toContainText('1 remerciement (colis livré)');
  // The round's footprint on Vinted, said in the notice; the message sent is in the contacts database, shown measured.
  await expect(row).toContainText(/Vinted : \d+ requêtes pour toute la tournée/);
  await expect(page.getByTestId('outcomes-messages')).toContainText('Colis livré → remerciement');
  await expect(page.getByTestId('outcomes-messages')).toContainText('1 en attente');
  // Today: what is left for the seller first (« Pour vous »), then the day on one rail — this round done, at its hour.
  await page.goto(`${base}#/today`);
  const timeline = page.getByTestId('day-timeline');
  // At the hour it ran: this hour, or the one before when the round ran at 16:59 and is checked at 17:00.
  const ranAt = new Date().getHours();
  await expect(timeline.locator(`[data-round="${ranAt}"][data-status="DONE"], [data-round="${(ranAt + 23) % 24}"][data-status="DONE"]`).first()).toContainText('Terminée');
  // Nothing physical waiting in this round's data: said in one line, no empty « 0 » cards.
  await expect(page.getByTestId('day-physical')).toContainText('Rien à faire de votre côté pour l’instant');
  await page.goto(`${base}#/automations`);
  // The week's task, on demand: the review, and the data gathered saved as a CSV in the downloads — no Vinted call.
  await expect(pilot).toContainText('Tâche de la semaine ✓');
  const callsBeforeWeek = calls.length;
  // On the week's chosen day (Monday by default) the round above already did the week's task and saved its CSV: the
  // click is checked for what it adds — one CSV more, exactly — whatever the day the tests run.
  const csvDownloads = () =>
    context.serviceWorkers().at(-1)!.evaluate(async () => (await chrome.downloads.search({})).filter((d) => d.url.startsWith('data:text/csv')).map((d) => [d.state, decodeURIComponent(d.url.split(',')[1]!), d.id] as const));
  const csvBefore = new Set((await csvDownloads()).map((d) => d[2]));
  await pilot.getByRole('button', { name: 'Faire la tâche de la semaine maintenant' }).click();
  const week = page.getByTestId('auto-log').locator('tr', { hasText: 'Tâche de la semaine' }).first();
  await expect(week).toContainText('Bilan de la semaine', { timeout: 30_000 });
  // Under Playwright Chrome renames downloads (the name, ERA-bilans/semaine-AAAA-MM-JJ.csv, is in the unit test).
  await expect(week).toContainText(/Données relevées : \S+/);
  expect(calls.length).toBe(callsBeforeWeek);
  const csv = (await csvDownloads()).filter((d) => !csvBefore.has(d[2]));
  expect(csv.length).toBe(1);
  expect(csv[0]![0]).toBe('complete');
  expect(csv[0]![1]).toContain('Colis livré → remerciement');
  // The round read the stock and sales again, then sent the one message and answered the pending offer (offers on by
  // default), nothing else.
  const mine = calls.slice(before);
  expect(mine.some((c) => c.path.startsWith('/api/v2/wardrobe/'))).toBe(true);
  expect(mine.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`).sort()).toEqual(['POST /api/v2/conversations/9401/replies', 'POST /api/v2/transactions/7100/offers']);
  // A tab the round opened in the background is closed again: no more vinted.fr tabs than before.
  await expect.poll(vintedTabs, { timeout: 10_000 }).toBeLessThanOrEqual(tabsBefore);
});

test('price analysis without a brand on Vinted: searches the title’s words, never "inconnue", and learns the brand', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, extra: [{ id: 106, title: 'Chemise Bonobo lin L', price: '20.0', view_count: 12, favourite_count: 0, brand_title: '', is_draft: false, is_closed: false, is_hidden: false, photos: [] }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // The Levi's has no brand field either: the title gives it.
  await page.goto(`${base}#/stock?filter=all`);
  await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Jean Levi' }).click();
  await expect(page.getByTestId('item-facts')).toHaveText(/^Levi’s/);
  await page.goto(`${base}#/stock?filter=all`);
  await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Chemise Bonobo' }).click();
  await expect(page.getByTestId('item-facts')).not.toContainText('Bonobo');
  await page.getByRole('button', { name: /analyse/i }).first().click();
  await expect(page.getByTestId('item-facts')).toHaveText(/^Bonobo/, { timeout: 40_000 });
  const searches = calls.filter((c) => c.path.startsWith('/api/v2/catalog/items')).map((c) => new URL(`https://x${c.path}`).searchParams.get('search_text'));
  expect(searches.length).toBeGreaterThan(0);
  expect(searches.every((q) => q && /bonobo/.test(q) && !/inconnu/i.test(q))).toBe(true);
  // Its own listing was read once on Vinted before searching (verified route).
  expect(calls.some((c) => c.path === '/api/v2/item_upload/items/106')).toBe(true);
});

test('workshop → a Vinted DRAFT prefilled with Vinted’s own ids, read back, never published', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, extra: [{ id: 107, title: 'Pull Ralph Lauren M', price: '0', view_count: 0, favourite_count: 0, brand_title: 'Ralph Lauren', size_title: 'M', status: 'Très bon état', is_draft: true, is_closed: false, is_hidden: false, photos: [] }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/workshop`);
  await page.locator('.wq__row', { hasText: 'Pull Ralph Lauren M' }).first().click();
  await page.getByLabel('Prix', { exact: true }).fill('35');
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] };
    w.__opened = [];
    window.open = (u?: string | URL) => (w.__opened.push(String(u)), null);
  });
  await page.getByRole('button', { name: 'Créer le brouillon sur Vinted' }).click();
  await expect(page.getByText('Brouillon créé sur Vinted')).toBeVisible({ timeout: 40_000 });
  const posted = calls.find((c) => c.method === 'POST' && c.path === '/api/v2/item_upload/drafts')!;
  const draft = JSON.parse(posted.body!).draft;
  expect(draft).toMatchObject({ catalog_id: 1812, brand_id: 88, size_id: 208, status_id: 2, package_size_id: 2, price: '35.00', currency: 'EUR', assigned_photos: [] });
  expect(draft.title).toMatch(/E[0-9A-Z]{4}$/);
  // Only a draft: nothing published, the seller opens it on Vinted to add the photos.
  expect(calls.filter((c) => c.method !== 'GET').map((c) => c.path)).toEqual(['/api/v2/item_upload/suggestions/categories', '/api/v2/item_upload/drafts']);
  expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual(['https://www.vinted.fr/items/555/edit']);
  await expect(page.getByRole('button', { name: 'Ouvrir le brouillon Vinted' })).toBeVisible();
});

test('hide a listing on Vinted from its page: sent, read back, status follows', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await importThenOpen(page, base);
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('button', { name: 'Masquer sur Vinted' }).click();
  await expect(page.getByText('Annonce masquée')).toBeVisible({ timeout: 40_000 });
  await expect(page.getByText('Confirmé par Vinted.')).toBeVisible();
  const put = calls.find((c) => c.method === 'PUT')!;
  expect([put.path, JSON.parse(put.body!)]).toEqual(['/api/v2/items/101/is_hidden', { is_hidden: true }]);
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Réafficher sur Vinted' })).toBeVisible();
});

test('repost without loss: a draft copy with the same photos, the old listing deleted only once the copy is live', async ({ context, base }) => {
  // Two imports and two spaced writes (≥ 12 s apart), under the 12-calls-per-minute limit, as on a real account.
  test.setTimeout(300_000);
  const shirt = { id: 110, title: 'Chemise Pierre Cardin L', price: '25.0', view_count: 18, favourite_count: 0, brand_title: 'Pierre Cardin', size_title: 'L', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/110/1.jpeg', is_main: true }] };
  const calls = await fakeVinted(context, { loggedIn: true, publishPage: true, extra: [shirt] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const open = async () => {
    await page.goto(`${base}#/stock?filter=all`);
    await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Chemise Pierre Cardin L' }).click();
    await page.evaluate(() => {
      const w = window as unknown as { __opened: string[] };
      w.__opened = [];
      window.open = (u?: string | URL) => (w.__opened.push(String(u)), null);
    });
  };
  await open();
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('button', { name: 'Copier en brouillon' }).click();
  await page.getByRole('button', { name: 'Créer la copie en brouillon' }).click();
  await expect(page.getByText('Copie créée en brouillon')).toBeVisible({ timeout: 40_000 });
  // Same fields, Vinted's own ids, and the photos sent again — nothing published, nothing deleted.
  const draft = JSON.parse(calls.find((c) => c.method === 'POST' && c.path === '/api/v2/item_upload/drafts')!.body!).draft;
  expect(draft).toMatchObject({ title: 'Chemise Pierre Cardin L', price: '25.00', brand_id: 5575, size_id: 209, catalog_id: 1803, status_id: 2, package_size_id: 1, color_ids: [9], assigned_photos: [{ id: 7001, orientation: 0 }, { id: 7002, orientation: 0 }] });
  expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).toEqual(['/api/v2/photos', '/api/v2/photos', '/api/v2/item_upload/drafts']);
  // Vinted is not opened: the copy is published from ERA.
  expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual([]);
  await expect(page.getByTestId('repost-pending')).toContainText('brouillon');

  // Not published yet: ERA refuses to delete the old listing.
  await page.getByRole('button', { name: 'Supprimer l’ancienne annonce' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer l’ancienne annonce' }).click();
  await expect(page.getByText(/pas encore publiée/)).toBeVisible({ timeout: 20_000 });
  expect(calls.some((c) => c.path.endsWith('/delete'))).toBe(false);
  await page.keyboard.press('Escape');

  // The copy published from ERA (the draft page's « Ajouter », read back): the next import joins it to the SAME article.
  await page.getByRole('button', { name: 'Publier la copie sur Vinted' }).click();
  await expect(page.getByText('Copie publiée sur Vinted')).toBeVisible({ timeout: 60_000 });
  expect(calls.state.published555).toBe(true);
  calls.state.add.push({ ...shirt, id: 555, view_count: 0 });
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Actualiser/ }).first().click();
  // The per-minute limit may hold the import back for up to a minute: waited, never bypassed.
  await expect(page.getByText(/1 republication reconnue/)).toBeVisible({ timeout: 120_000 });
  await open();
  await expect(page.getByText('Chemise Pierre Cardin L').first()).toBeVisible();
  await expect(page.getByTestId('repost-pending')).toContainText('La copie est en ligne');
  await page.getByRole('button', { name: 'Supprimer l’ancienne annonce' }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Supprimer l’ancienne annonce' }).click();
  await expect(page.getByText('Ancienne annonce supprimée').first()).toBeVisible({ timeout: 120_000 });
  expect(calls.filter((c) => c.path.endsWith('/delete')).map((c) => c.path)).toEqual(['/api/v2/items/110/delete']);
  await expect(page.getByTestId('repost-pending')).toHaveCount(0);
  await expect(page.getByText(/copie faite par ERA/)).toBeVisible();
  await page.goto(`${base}#/stock?filter=all`);
  await expect(page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Chemise Pierre Cardin L' })).toHaveCount(1);
});

for (const locked of [false, true])
  test(`repost at a new price: the copy sent at that price${locked ? ', Vinted reading back another → said, the copy kept waiting' : ', read back'}`, async ({ context, base }) => {
    test.setTimeout(120_000);
    const shirt = { id: 110, title: 'Chemise Pierre Cardin L', price: '25.0', view_count: 18, favourite_count: 0, brand_title: 'Pierre Cardin', size_title: 'L', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/110/1.jpeg', is_main: true }] };
    // The purchases page slow to answer: the copy is asked while ERA still reads them in their own tab, and waits for it
    // (that tab closes once done: borrowed, it would vanish mid-copy).
    let purchasesReadAt = 0;
    const calls = await fakeVinted(context, { loggedIn: true, extra: [shirt], draftPriceLocked: locked, purchasesSlowMs: 8000, onPurchasesRead: () => (purchasesReadAt = Date.now()) });
    const page = await context.newPage();
    await page.goto(`${base}#/settings`);
    await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
    await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
    await page.goto(`${base}#/stock?filter=all`);
    await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Chemise Pierre Cardin L' }).click();
    await page.evaluate(() => {
      window.open = () => null;
    });
    await page.getByRole('button', { name: 'Actions', exact: true }).click();
    await page.getByRole('button', { name: 'Copier en brouillon' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Prix de la copie')).toHaveValue(/^25(,00)?$/);
    await expect(dialog).toContainText('La copie garde le prix actuel');
    await dialog.getByLabel('Prix de la copie').fill('22');
    await expect(dialog).toContainText(/La copie partira à 22\s€ au lieu de 25\s€/);
    const clickedAt = Date.now();
    await dialog.getByRole('button', { name: 'Créer la copie en brouillon' }).click();
    const draft = async () => JSON.parse(calls.find((c) => c.method === 'POST' && c.path === '/api/v2/item_upload/drafts')?.body ?? '{}').draft;
    if (!locked) {
      await expect(page.getByText('Copie créée en brouillon')).toBeVisible({ timeout: 40_000 });
      expect(await draft()).toMatchObject({ title: 'Chemise Pierre Cardin L', price: '22.00', brand_id: 5575 });
      // Begun once the purchases were read, not in the middle: the copy's first read of the listing comes after them.
      expect(purchasesReadAt).toBeGreaterThan(clickedAt);
      expect(calls.find((c) => c.path === '/api/v2/item_upload/items/110' && c.at! >= clickedAt)!.at!).toBeGreaterThan(purchasesReadAt);
      await page.goto(`${base}#/automations`);
      await expect(page.getByText(/prix 25,00\s€ → 22,00\s€, relu/)).toBeVisible();
    } else {
      await expect(page.getByText(/relu à 25,00\s€ au lieu de 22,00\s€/).first()).toBeVisible({ timeout: 40_000 });
      expect(await draft()).toMatchObject({ price: '22.00' });
      // The copy exists on Vinted: kept waiting (never made twice), never announced as done.
      await expect(page.getByText('Copie créée en brouillon')).toHaveCount(0);
      await expect(page.getByTestId('repost-pending')).toContainText('brouillon');
    }
    // The old listing is never touched here.
    expect(calls.some((c) => c.path.endsWith('/delete'))).toBe(false);
  });

test('a listing with favourites: the loss said in numbers — nothing can be sent until the seller accepts it', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await importThenOpen(page, base);
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('button', { name: 'Copier en brouillon' }).click();
  await expect(page.getByTestId('repost-loss')).toContainText('Cette annonce a 9 favori(s) et 212 vues');
  const create = page.getByRole('button', { name: 'Créer la copie en brouillon' });
  await expect(create).toBeDisabled();
  await page.getByLabel(/J’accepte de perdre ces 9 favori\(s\)/).check();
  await expect(create).toBeEnabled();
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
});

test('all labels at once: each order handled in turn, each PDF saved under a clear name', async ({ context, base }) => {
  test.setTimeout(180_000);
  const closeCarrier = await fakeLabelServer();
  const sold = (id: number, title: string) => ({ id, title, price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] });
  const calls = await fakeVinted(context, {
    loggedIn: true,
    extra: [sold(104, 'Sweat Nike vintage L'), sold(106, 'Polo Lacoste M')],
    orders: [
      { title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' },
      { title: 'Polo Lacoste M', price: { amount: '30.0' }, date: '2026-09-21', status: 'Envoi à préparer', item_id: 106, conversation_id: 9201, transaction_user_status: 'needs_action' },
    ],
  });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/5 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales?ship=1`);
  await page.getByRole('button', { name: 'Tous les bordereaux (2)' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Récupérer et enregistrer' }).click();
  const batch = page.getByTestId('labels-batch');
  await expect(batch).toContainText('Polo Lacoste M', { timeout: 120_000 });
  // The ready label is only fetched; the other one is ordered, like Vinted's own button — nothing else is sent.
  expect(calls.filter((c) => c.method !== 'GET').map((c) => c.path)).toEqual(['/api/v2/transactions/7200/shipment/order']);
  // Both PDFs really downloaded by the browser (names: see the unit test; under Playwright, Chrome renames files).
  await expect(batch.getByText('Enregistré', { exact: true })).toHaveCount(2);
  await expect(page.getByText('2 bordereaux enregistrés')).toBeVisible();
  const files = await page.evaluate(async () => {
    const c = (globalThis as unknown as { chrome: { downloads: { search: (q: object) => Promise<{ url: string; state: string; mime: string }[]> } } }).chrome;
    return (await c.downloads.search({})).map((d) => [d.url, d.state, d.mime]);
  });
  // (The copy of the data saved after the new sales is a download too: not a label.)
  files.splice(0, files.length, ...files.filter((f) => f[2] !== 'application/json'));
  expect(files.sort()).toEqual([
    ['https://labels.example/6200.pdf', 'complete', 'application/pdf'],
    ['https://labels.example/6201.pdf', 'complete', 'application/pdf'],
  ]);
  await closeCarrier();
});

test('autopilot with labels: the labels of the orders to ship are ready as PDF at the end of the round', async ({ context, base }) => {
  test.setTimeout(180_000);
  const closeCarrier = await fakeLabelServer();
  const sold = (id: number, title: string) => ({ id, title, price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] });
  const calls = await fakeVinted(context, {
    loggedIn: true,
    extra: [sold(104, 'Sweat Nike vintage L'), sold(106, 'Polo Lacoste M')],
    orders: [
      { title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' },
      { title: 'Polo Lacoste M', price: { amount: '30.0' }, date: '2026-09-21', status: 'Envoi à préparer', item_id: 106, conversation_id: 9201, transaction_user_status: 'needs_action' },
    ],
  });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/5 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  const pilot = page.getByTestId('pilot');
  await pilot.getByLabel('Activer les tournées automatiques').check();
  await pilot.getByLabel(/Préparer les bordereaux des colis à envoyer/).check();
  await expect(pilot).toContainText('Bordereaux ✓');
  await pilot.getByRole('button', { name: 'Lancer une tournée maintenant' }).click();
  const row = page.getByTestId('auto-log').locator('tr', { hasText: 'Pilote automatique' }).first();
  await expect(row).toContainText('2 bordereaux prêts (Téléchargements/ERA-bordereaux)', { timeout: 150_000 });
  await expect(row).toContainText('2 colis à déposer');
  // The ready label only fetched, the other one ordered like Vinted's own button: the only shipment write of the round
  // (the offers agent, on by default, answered the pending offer too).
  expect(calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('/offers')).map((c) => `${c.method} ${c.path}`)).toEqual(['PUT /api/v2/transactions/7200/shipment/order']);
  await closeCarrier();
});

test('a label the browser cannot download is reported as not saved, never as saved', async ({ context, base }) => {
  test.setTimeout(120_000);
  // No carrier server running: Vinted gives a label URL, the download fails.
  await fakeVinted(context, { loggedIn: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9201, transaction_user_status: 'needs_action' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales?ship=1`);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await page.getByTestId('to-ship').getByRole('button', { name: 'Obtenir le bordereau' }).click();
  await expect(page.getByText(/PDF non enregistré/)).toBeVisible({ timeout: 60_000 });
});

test('relist a similar article: from a sale to a workshop sheet to a Vinted draft with the model’s own ids', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/stock?filter=all`);
  await page.locator('tbody tr[aria-rowindex]').filter({ hasText: 'Veste Carhartt Detroit M' }).click();
  await page.getByRole('button', { name: 'Actions', exact: true }).click();
  await page.getByRole('button', { name: 'Remettre en vente un similaire' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Taille (étiquette)').fill('L');
  await dialog.getByLabel('Coût d’achat (chacun)').fill('20');
  await dialog.getByRole('button', { name: 'Créer la fiche' }).click();
  // Straight into the workshop sheet, the real sale price as reference.
  await expect(page).toHaveURL(/#\/workshop\/item_/);
  await expect(page.getByTestId('relist-ref')).toContainText('vendu 75');
  await expect(page.getByLabel('Prix', { exact: true })).toHaveValue(/75/);
  await page.evaluate(() => {
    window.open = () => null;
  });
  const before = calls.length;
  await page.getByRole('button', { name: 'Créer le brouillon sur Vinted' }).click();
  await expect(page.getByText('Brouillon créé sur Vinted')).toBeVisible({ timeout: 40_000 });
  // Category and brand from the sold listing itself: no category suggestion asked, no brand search.
  const after = calls.slice(before);
  expect(after.filter((c) => c.method !== 'GET').map((c) => c.path)).toEqual(['/api/v2/item_upload/drafts']);
  expect(after.some((c) => c.path.startsWith('/api/v2/item_upload/brands'))).toBe(false);
  const draft = JSON.parse(after.find((c) => c.path === '/api/v2/item_upload/drafts')!.body!).draft;
  // A different size (L): not the model's size id; the category's sizes are asked instead (none match in the fixture).
  expect(draft).toMatchObject({ catalog_id: 2551, brand_id: 362, brand: 'Carhartt', size_id: null, price: '75.00' });
});

test('price analysis: a search that finds nothing is widened; when all find nothing, the searches are shown', async ({ context, base }) => {
  test.setTimeout(150_000);
  const tee = (id: number, title: string, brand: string) => ({ id, title, price: '35.0', view_count: 5, favourite_count: 0, brand_title: brand, size_title: 'M', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [] });
  const calls = await fakeVinted(context, { loggedIn: true, extra: [tee(108, 'UNIQLO x KAWS T-shirt homme blanc motif graphique bleu – Taille M – Très bon état · ✓', 'UNIQLO x KAWS'), tee(109, 'T-shirt Zorgblat graphique M', 'Zorgblat')] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/5 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const analyze = async (title: string) => {
    await page.goto(`${base}#/stock?filter=all`);
    await page.locator('tbody tr[aria-rowindex]').filter({ hasText: title }).click();
    await page.getByRole('button', { name: 'Analyser le marché' }).click();
  };
  await analyze('UNIQLO x KAWS');
  await expect(page.getByText(/Analysé/).first()).toBeVisible({ timeout: 60_000 });
  const searched = calls.filter((c) => c.path.startsWith('/api/v2/catalog/items')).map((c) => new URL(`https://x${c.path}`).searchParams.get('search_text'));
  expect(searched).toEqual(['UNIQLO x KAWS t-shirt', 'KAWS t-shirt']);
  await expect(page.getByText('Aucun comparable fiable')).toHaveCount(0);

  await analyze('Zorgblat');
  await expect(page.getByTestId('search-trace')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('search-trace')).toContainText('« Zorgblat t-shirt » → 0 annonces lues');
  await expect(page.getByTestId('search-trace').locator('li')).toHaveCount(3);
});

test('missing costs: the matching Vinted purchase in one click, the others typed one after the other', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/today`);
  await page.getByRole('button', { name: /coûts d’achat manquent/ }).click();
  const costs = page.getByTestId('costs');
  // The Harrington was bought on Vinted (purchases are read right after the stock): a sure match, attached by itself
  // (18 € + protection = 19,60 €) — it leaves the missing costs.
  await expect(costs).not.toContainText('Veste Harrington Ralph Lauren M', { timeout: 30_000 });
  // The sold Carhartt comes first among the rest: type, Enter, the next field is focused.
  const carhartt = costs.getByLabel('Coût d’achat de Veste Carhartt Detroit M');
  await carhartt.fill('25');
  await carhartt.press('Enter');
  await expect(costs.getByLabel("Coût d’achat de Jean Levi's 501 W32")).toBeFocused();
  await expect(costs.getByLabel('Coût d’achat de Veste Carhartt Detroit M')).toHaveCount(0);
});

test('dispute file: the article as described, the checks ticked with their time, the conversation — printable', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, brand_title: 'Nike', size_title: 'L', is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales?ship=1`);
  const card = page.getByTestId('to-ship');
  await card.getByLabel('Photo de l’article avant emballage (preuve d’état)').check();
  await card.getByRole('button', { name: 'Dossier d’envoi' }).click();
  const dossier = page.getByTestId('dossier');
  await expect(dossier).toContainText('Sweat Nike vintage L');
  await expect(dossier).toContainText('20/09/2026');
  await expect(dossier).toContainText('https://www.vinted.fr/inbox/9200');
  await expect(dossier.locator('li', { hasText: 'Photo de l’article avant emballage' })).toContainText('coché le');
  await expect(dossier.locator('li', { hasText: 'Conforme aux photos et à la description' })).toContainText('non coché');
});

test('listing quality: what holds each listing back, from what Vinted shows; descriptions read on demand', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/quality`);
  const table = page.getByTestId('quality');
  const row = table.locator('tr', { hasText: 'Veste Harrington Ralph Lauren M' });
  // One photo in the wardrobe; the description is not returned there: said, not assumed.
  await expect(row).toContainText('seulement 1 photos');
  await expect(row).toContainText('non lu : description');
  await page.getByRole('button', { name: /Lire \d+ descriptions? sur Vinted/ }).click();
  await expect(page.getByText(/annonces? lues?/).first()).toBeVisible({ timeout: 40_000 });
  await expect(row).toContainText('description très courte');
  await expect(row).toContainText('aucune mesure à plat');
  await expect(row).not.toContainText('non lu : description');
});

test('bundle offer: one member favourites two listings — one message for both, nothing else', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true, bundleFavs: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  await page.getByLabel('Activer pour les nouveaux favoris').check();
  await expect(page.getByLabel('Offre groupée quand un membre met plusieurs de vos articles en favori')).toBeChecked();
  await page.getByRole('button', { name: 'Lancer maintenant' }).first().click();
  const writes = () => calls.filter((c) => c.method !== 'GET');
  await expect.poll(() => writes().length, { timeout: 60_000 }).toBe(2);
  expect(writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations', 'POST /api/v2/conversations/9001/replies']);
  // The floor is optional: an unknown cost adds none, the known ones still hold the price — 89 € −15 % → 76 €.
  expect(JSON.parse(writes()[1]!.body!).reply.body).toBe('Hello ! J’ai vu tes favoris sur la veste Ralph Lauren et le jean Levi’s 🙂 Si tu les prends ensemble en lot, je te fais 76 € au lieu de 89 €.');
  await expect(page.getByTestId('auto-log')).toContainText('Offre groupée');
});

test('bundle message refused by Vinted (500): never re-sent article by article in the same pass', async ({ context, base }) => {
  test.setTimeout(180_000);
  const calls = await fakeVinted(context, { loggedIn: true, bundleFavs: true, replyFails: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  await page.getByLabel('Activer pour les nouveaux favoris').check();
  await page.getByRole('button', { name: 'Lancer maintenant' }).first().click();
  await expect(page.getByTestId('auto-log')).toContainText('Offre groupée', { timeout: 60_000 });
  // The pass's end (its summary line): writes are 12 s apart, so what would follow has had its time.
  await expect(page.getByTestId('auto-log')).toContainText('Passage', { timeout: 90_000 });
  // One conversation, one refused reply — then nothing: the member is not messaged once per article.
  expect(calls.filter((c) => c.method !== 'GET').map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations', 'POST /api/v2/conversations/9001/replies']);
});

test('favourite: the message reached the member, the offer after it was stopped (429) — counted as sent, never as a failure', async ({ context, base }) => {
  test.setTimeout(150_000);
  const calls = await fakeVinted(context, { loggedIn: true, offerRateLimited: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // An offer is planned after the message (the floor is optional; the Harrington's cost, its Vinted purchase, is
  // attached by itself once purchases are read).
  await page.goto(`${base}#/automations`);
  await page.getByLabel('Activer pour les nouveaux favoris').check();
  await page.getByRole('button', { name: 'Lancer maintenant' }).first().click();
  const log = page.getByTestId('auto-log');
  await expect(log).toContainText('message envoyé, offre non envoyée', { timeout: 90_000 });
  // The pass says what reached Vinted: one sent, no failure — and stops there.
  await expect(log.locator('tr', { hasText: 'Favoris → message / offre' }).first()).toContainText('1 faites', { timeout: 30_000 });
  await expect(log.locator('tr', { hasText: 'Favoris → message / offre' }).first()).toContainText('0 échecs');
  expect(calls.filter((c) => c.method !== 'GET').map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations', 'POST /api/v2/conversations/9001/replies', 'POST /api/v2/transactions/7001/offers']);
  // The Pilote tile says it: worked once here, the last try refused by Vinted; an agent never run says so too.
  await expect(page.getByTestId('proof-fav')).toHaveAttribute('data-state', 'REFUSED');
  await expect(page.getByTestId('proof-fav')).toContainText('Marché 1 fois ici, dernier essai refusé par Vinted');
  await expect(page.getByTestId('proof-replies')).toContainText('Pas encore essayé sur votre compte');
});

test('favourite messages learnt from the seller’s results: the wording members answer most is said, then sent', async ({ context, base }) => {
  test.setTimeout(150_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // Test fixture only: 20 messages sent with each of the two default wordings (no offer), 5 days ago — the second one
  // answered 12 times, the first twice. (Without learning, this member would get the first wording.)
  const [first, second] = DEFAULT_FAV_NO_OFFER;
  await page.evaluate(async ([a, b]) => {
    const idb = await new Promise<IDBDatabase>((ok, ko) => {
      const r = indexedDB.open('era-intelligence');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
    const tx = idb.transaction('contacts', 'readwrite');
    const at = Date.now() - 5 * 86_400_000;
    for (let i = 0; i < 20; i++)
      for (const [v, k, answered] of [[a, 'a', 2], [b, 'b', 12]] as const)
        tx.objectStore('contacts').put({ id: `seed-${k}${i}`, at, kind: 'FAV_MESSAGE', conversationId: `${k}${i}`, itemId: null, title: 'Seed', variant: v, askCents: null, offerCents: null, delayMs: null, repliedAt: i < answered ? at + 3_600_000 : null, soldAt: null, soldCents: null });
    await new Promise((done) => (tx.oncomplete = done));
    idb.close();
  }, [first!, second!]);
  await page.goto(`${base}#/automations`);
  await page.reload();
  const learning = page.getByTestId('outcomes-learning');
  await expect(learning.locator('li[data-state="BEST"]')).toContainText('ERA envoie désormais surtout « Salut ! Merci pour ton favori');
  await expect(learning.locator('li[data-state="BEST"]')).toContainText('60 % de réponses sur 20, contre 10 %');
  await page.getByLabel('Activer pour les nouveaux favoris').check();
  // Message only: the wording learnt is the one without an offer.
  await page.getByTestId('auto-fav').getByRole('button', { name: 'Message seul' }).click();
  await page.getByRole('button', { name: 'Lancer maintenant' }).first().click();
  const writes = () => calls.filter((c) => c.method !== 'GET');
  await expect.poll(() => writes().length, { timeout: 60_000 }).toBe(2);
  expect(JSON.parse(writes()[1]!.body!).reply.body).toMatch(/^Salut ! Merci pour ton favori sur .+ Tu veux des photos en plus ou les mesures \? Demande-moi\.$/);
  await expect(page.getByTestId('auto-log')).toContainText('formulation la plus répondue (60 % sur 20)');
});

test('parcels to watch: a parcel sent long ago and still not delivered is flagged, with its conversation', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-10', status: 'Colis envoyé', item_id: 104, conversation_id: 9200 }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/sales`);
  const card = page.getByTestId('parcels');
  await expect(card).toContainText('Sweat Nike vintage L');
  await expect(card).toContainText(/en route depuis \d+ j/);
  await expect(card).toContainText('au moins');
  // The finished Carhartt order is not flagged.
  await expect(card).not.toContainText('Carhartt');
  await page.goto(`${base}#/today`);
  await expect(page.getByTestId('daily-run')).toContainText('Colis à surveiller');
});

test('icon badge counts the orders to ship; automatic refresh is scheduled only once switched on', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true, extra: [{ id: 104, title: 'Sweat Nike vintage L', price: '25.0', view_count: 10, favourite_count: 2, is_draft: false, is_closed: true, is_hidden: false, photos: [] }], orders: [{ title: 'Sweat Nike vintage L', price: { amount: '25.0' }, date: '2026-09-20', status: 'Envoi à préparer', item_id: 104, conversation_id: 9200, transaction_user_status: 'needs_action' }] });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  expect(await sw.evaluate(async () => (await chrome.alarms.get('era-refresh')) ?? null)).toBeNull();
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await expect.poll(() => sw.evaluate(() => chrome.action.getBadgeText({})), { timeout: 10_000 }).toBe('1');
  await page.getByLabel('Actualiser automatiquement').check();
  await expect.poll(() => sw.evaluate(async () => (await chrome.alarms.get('era-refresh'))?.periodInMinutes ?? null), { timeout: 10_000 }).toBe(360);
  await page.getByLabel('Actualiser automatiquement').uncheck();
  await expect.poll(() => sw.evaluate(async () => (await chrome.alarms.get('era-refresh')) ?? null), { timeout: 10_000 }).toBeNull();
});

test('sales list: Vinted refuses status=all → page 1 and page 2 both read in the plain form, no sale dropped', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, soldStatusRefused: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const sold = calls.filter((c) => c.path.startsWith('/api/v2/my_orders') && c.path.includes('type=sold')).map((c) => c.path);
  // Refused once, then the plain form for both pages — never asking page 2 again with the refused parameter.
  expect(sold).toEqual([
    '/api/v2/my_orders?type=sold&status=all&page=1&per_page=20',
    '/api/v2/my_orders?type=sold&page=1&per_page=20',
    '/api/v2/my_orders?type=sold&page=2&per_page=20',
  ]);
});

test('sales list: page 2 unavailable → the sales of page 1 are kept, never dropped with it', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, soldPage2Down: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  // The 20 sales of page 1 recorded (before: page 2's 404 dropped them all, 0).
  await expect(page.getByText(/ 20 ventes rapprochées/)).toBeVisible({ timeout: 40_000 });
  expect(calls.some((c) => c.path.includes('type=sold') && c.path.includes('page=2'))).toBe(true);
});

test('search page whose links name the listing only by image: the price read from what the card shows', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true, searchPageCards: 'altOnly' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Lancer le diagnostic' }).click();
  const catalog = page.locator('#diagnostic li').filter({ hasText: 'Recherche de comparables' });
  await expect(catalog.getByText('✓')).toBeVisible({ timeout: 60_000 });
  await expect(catalog).toContainText('2 comparables · total ? · via la page de recherche Vinted');
});

test('wardrobe page 2 unavailable: page 1 imported, nothing taken as gone, never a failed import', async ({ context, base }) => {
  const calls = await fakeVinted(context, { loggedIn: true, wardrobePage2Down: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  // Before: page 2's 404 failed the whole import.
  await expect(page.getByText(/96 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  expect(calls.some((c) => c.path.includes('/wardrobe/') && c.path.includes('page=2'))).toBe(true);
});

test('scheduled automations stop short of the reserve kept for the seller’s clicks; above it they run', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // Favourites automation switched on, as the Automations screen saves it.
  await page.evaluate(async () => {
    const req = indexedDB.open('era-intelligence');
    const db: IDBDatabase = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    await new Promise((r) => {
      const tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put({ key: 'automations', value: { enabled: true, everyMinutes: 30, fav: { enabled: true }, offers: { enabled: false } } });
      tx.oncomplete = r;
    });
  });
  // A scheduled pass needs a vinted.fr tab the seller has open (the one the import left may not answer under the test
  // browser): one, as the seller would have it.
  const vinted = await context.newPage();
  await vinted.goto('https://www.vinted.fr/');
  const favReads = () => calls.filter((c) => c.path.startsWith('/web/api/notifications')).length;
  const fire = () => sw.evaluate(() => chrome.alarms.create('era-auto', { when: Date.now() + 200 }));
  // Prudent mode (Réglages): 15 calls left in the session — under the reserve of 20, the scheduled pass does not start,
  // and says why, once.
  await sw.evaluate(() => chrome.storage.local.set({ eraExecMode: 'PRUDENT' }));
  await sw.evaluate(() => chrome.storage.session.set({ eraBudget: { calls: [], total: 45, halted: null } }));
  await fire();
  await page.goto(`${base}#/automations`);
  await expect(page.getByTestId('auto-log')).toContainText('gardées pour vos actions', { timeout: 20_000 });
  expect(favReads()).toBe(0);
  // The cost of the schedule is said next to it, and the pause with the calls left.
  await expect(page.getByTestId('schedule-cost')).toContainText('requêtes par heure');
  await expect(page.getByTestId('budget-left')).toContainText('Programmations en pause');
  // 21 left: the pass starts, reads once (21 → 20), then every further call is refused — nothing sent.
  const writes = () => calls.filter((c) => c.method !== 'GET').length;
  await sw.evaluate(() => chrome.storage.session.set({ eraBudget: { calls: [], total: 39, halted: null } }));
  await fire();
  await expect.poll(favReads, { timeout: 30_000 }).toBe(1);
  await page.waitForTimeout(3000);
  expect(writes()).toBe(0);
  expect(await sw.evaluate(async () => ((await chrome.storage.session.get('eraBudget')) as { eraBudget: { total: number } }).eraBudget.total)).toBe(40);
  // 50 left: the pass runs.
  await sw.evaluate(() => chrome.storage.session.set({ eraBudget: { calls: [], total: 10, halted: null } }));
  await fire();
  await expect.poll(writes, { timeout: 30_000 }).toBeGreaterThan(0);
});

test('analyse the whole stock on Vinted (search read on the page): stops short of the reserve, then every listed article analysed', async ({ context, base }) => {
  test.setTimeout(200_000);
  await fakeVinted(context, { loggedIn: true, searchPageCards: true });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/tools`);
  const run = page.getByRole('button', { name: 'Analyser le stock (2)' });
  // Prudent mode, 20 calls left: a batch of up to 4 searches an article would eat the seller's reserve — nothing
  // started, said.
  await sw.evaluate(() => chrome.storage.local.set({ eraExecMode: 'PRUDENT' }));
  await sw.evaluate(() => chrome.storage.session.set({ eraBudget: { calls: [], total: 40, halted: null } }));
  await run.click();
  await expect(page.getByText('0 articles analysés, 2 laissés pour plus tard')).toBeVisible({ timeout: 20_000 });
  // Enough left: both listed articles analysed, from the search page's cards.
  await sw.evaluate(() => chrome.storage.session.set({ eraBudget: { calls: [], total: 0, halted: null } }));
  await run.click();
  await expect(page.getByText('2 articles analysés', { exact: true })).toBeVisible({ timeout: 180_000 });
});

test('integrations card: one click checks the reads; the search seen working turns verified, by the route it used', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true, searchPageCards: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  const search = page.locator('.integ__row', { hasText: 'Recherche de comparables' });
  await expect(search).toHaveAttribute('data-state', 'UNTESTED');
  await page.getByRole('button', { name: 'Vérifier maintenant (lectures seules)' }).click();
  // The API answers 404 here; the listings are read on the search page: verified here, through that route.
  await expect(search).toHaveAttribute('data-state', 'VERIFIED', { timeout: 90_000 });
  await expect(search).toContainText('Vérifié ici · 1');
  // The search turns green mid-check; the rest of the reads land once the whole check is done.
  await expect(page.locator('.integ__row', { hasText: 'Import du stock' })).toContainText('lu sur votre compte', { timeout: 60_000 });
  await expect(page.getByTestId('integ-summary')).toContainText('sur 13 vérifiées sur cet appareil');
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
  // Where the session's budget went, by use.
  await expect(page.getByTestId('budget-uses')).toContainText('recherche');
  await expect(page.getByTestId('budget-uses')).toContainText('import');
});

test('account check: every read ERA relies on, once each, read-only; the result shows on each integration', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: 'Vérification complète (12 lectures)' }).click();
  const diag = page.locator('#diagnostic');
  await expect(diag.getByText('Tailles d’une catégorie (brouillons)')).toBeVisible({ timeout: 60_000 });
  await expect(diag.locator('li')).toHaveCount(14);
  // The reads the writing tools rely on: an order's conversation (none yet: said), the address (never its content).
  await expect(diag).toContainText('aucune vente avec sa conversation');
  await expect(diag).toContainText('adresse d’expédition par défaut présente (contenu non repris ici)');
  await expect(diag).toContainText('description lue');
  // What the "parcel delivered" message relies on, from the same read: the status words and the order's conversation.
  await expect(diag).toContainText('conversation sur 0/1 · statuts : « Terminée »');
  expect(calls.every((c) => c.method === 'GET')).toBe(true);
  expect(calls.length).toBeLessThanOrEqual(14);
  const stock = page.locator('.integ__row', { hasText: 'Import du stock' });
  await expect(stock).toContainText('lu sur votre compte');
  // The fixture's wardrobe carries no reservation flag: said, not assumed.
  await expect(page.locator('.integ__row', { hasText: 'Statut « réservé »' })).toContainText('échec');
});

test('marks on Vinted pages: your niche under your max, above it, not yours — from the page alone', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  // Test fixture only: a search page with listing cards (link titles carry title, brand, price).
  const card = (id: number, title: string) => `<div class="feed-grid__item"><a href="/items/${id}-x" title="${title}">${title}</a></div>`;
  await context.route('https://www.vinted.fr/catalog**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><div id="grid">${card(501, 'Chemise Oxford Ralph Lauren, taille: L, 11,00 €, 12,25 € inclus')}${card(502, 'Chemise Ralph Lauren slim, 25,00 €')}${card(503, 'Chemise Lacoste, 9,00 €')}${card(101, 'Chemise Ralph Lauren à moi, 10,00 €')}</div></body></html>`,
    }),
  );
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  // The onboarding tab opened at install (it publishes the empty niches of a fresh install) is closed by the fixture.
  // No « Expérimental » label next to the switch (direct mode: no labels at all).
  const before = await context.newPage();
  await before.goto(`${base}#/settings`);
  await expect(before.locator('label', { hasText: 'Repères ERA sur les pages Vinted' })).not.toContainText('Expérimental');
  await before.close();
  await sw.evaluate(() =>
    chrome.storage.local.set({
      eraOverlayNiches: [{ brand: 'ralph lauren', category: 'SHIRT', label: 'Ralph Lauren · Chemise', maxVintedPriceCents: 1200, medianSaleCents: 3000, lowSaleCents: 2400, highSaleCents: 3500, sold: 9, avoid: false }],
      eraOwnListings: ['101'],
    }),
  );
  const page = await context.newPage();
  await page.goto('https://www.vinted.fr/catalog?search_text=chemise');
  const mark = (id: number) => page.locator(`.feed-grid__item:has(a[href^="/items/${id}"]) [data-era-mark]`);
  await expect(mark(501)).toHaveText('ERA ✓ marge ~17,75 €', { timeout: 15_000 });
  await expect(mark(502)).toHaveText('ERA · votre max 12 €');
  await expect(mark(503)).toHaveCount(0);
  await expect(mark(101)).toHaveCount(0);
  // More cards arrive (infinite scroll): marked too.
  await page.evaluate(() => document.getElementById('grid')!.insertAdjacentHTML('beforeend', '<div class="feed-grid__item"><a href="/items/504-x" title="Chemise Polo Ralph Lauren, 8,00 €">x</a></div>'));
  await expect(mark(504)).toHaveText(/ERA ✓/);
  // An item page: the chip comes from the page's product data; moving to another item inside Vinted's app
  // (no reload) replaces it — never the previous item's chip left on the new page.
  const ld = (name: string, price: string) => `<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name, brand: { name: 'Ralph Lauren' }, offers: { price } })}</script>`;
  await context.route('https://www.vinted.fr/items/601**', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<html><head>${ld('Chemise Oxford Ralph Lauren', '10.00')}</head><body><div style="width:360px"><div data-testid="item-price">10,00 €</div></div></body></html>` }));
  await page.goto('https://www.vinted.fr/items/601-chemise');
  const chip = page.locator('[data-era-mark="PAGE"]');
  // A 36 px bar: « Cote ERA » (your own price range in the niche) and the estimated margin, then your max, your sales,
  // and a way into ERA.
  await expect(chip).toContainText('Cote ERA : 24–35 € · Marge est. +18,80 €');
  await expect(chip).toContainText('✓ sous votre max 12 €');
  await expect(chip).toContainText('vendu 9× par vous');
  // Under the price, in a column as narrow as Vinted's: nothing spills out of the bar, the button included.
  const fits = () =>
    chip.evaluate((h) => {
      const bar = h.shadowRoot!.querySelector<HTMLElement>('.bar')!.getBoundingClientRect();
      const btn = h.shadowRoot!.querySelector('button')!.getBoundingClientRect();
      return bar.width <= 361 && btn.right <= bar.right && btn.bottom <= bar.bottom;
    });
  expect(await fits()).toBe(true);
  // The bar (in its own shadow root) opens ERA's buy analysis, prefilled with this listing.
  const [analysis] = await Promise.all([context.waitForEvent('page'), chip.getByRole('button', { name: 'Analyser dans ERA' }).click()]);
  await expect.poll(() => analysis.url()).toMatch(/#\/buy\?vinted=1&title=Chemise\+Oxford\+Ralph\+Lauren/);
  await analysis.close();
  await page.evaluate((html) => {
    history.pushState({}, '', '/items/602-chemise');
    for (const x of document.querySelectorAll('script[type="application/ld+json"]')) x.remove();
    document.head.insertAdjacentHTML('beforeend', html);
  }, ld('Chemise Ralph Lauren slim', '25.00'));
  await expect(chip).toContainText('Cote ERA : 24–35 € · Marge est. +3,05 €');
  await expect(chip).toContainText('au-dessus de votre max 12 €');
  await expect(chip).not.toContainText('✓');
  await expect(chip).toHaveCount(1);
  // Switched off in ERA: every mark goes.
  await sw.evaluate(() => chrome.storage.local.set({ eraOverlayOn: false }));
  await expect(page.locator('[data-era-mark]')).toHaveCount(0);
  // Not a single request to Vinted's API for this.
  expect(calls.filter((c) => c.path.startsWith('/api/'))).toHaveLength(0);
  // Seen working on this device: still no label, the switch stays.
  const after = await context.newPage();
  await after.goto(`${base}#/settings`);
  const row = after.locator('label', { hasText: 'Repères ERA sur les pages Vinted' });
  await expect(row).toBeVisible();
  await expect(row).not.toContainText('Expérimental');
});

test('buy alerts: your niche searched, a listing under your max kept and shown once', async ({ context, base }) => {
  test.setTimeout(150_000);
  const sold = (id: number) => ({ id, title: `Chemise Ralph Lauren Oxford ${id}`, price: '30.0', view_count: 20, favourite_count: 2, brand_title: 'Ralph Lauren', is_draft: false, is_closed: true, is_hidden: false, photos: [] });
  const order = (id: number, day: string) => ({ title: `Chemise Ralph Lauren Oxford ${id}`, price: { amount: '30.0' }, date: day, status: 'Terminée', item_id: id });
  await fakeVinted(context, { loggedIn: true, shirtDeals: true, extra: [sold(301), sold(302), sold(303)], orders: [order(301, '2026-09-01'), order(302, '2026-09-08'), order(303, '2026-09-15')] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/6 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/buy?tab=scan`);
  const card = page.getByTestId('buy-alerts');
  await card.getByLabel('M’alerter quand une annonce passe sous mon prix max').check();
  await card.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await expect(page.getByText('1 nouvelle affaire')).toBeVisible({ timeout: 40_000 });
  await expect(card).toContainText('Chemise Oxford Ralph Lauren L');
  await expect(card).not.toContainText('slim');
  // Already shown: not announced again.
  await card.getByRole('button', { name: 'Vérifier maintenant' }).click();
  await expect(page.getByText('0 nouvelles affaires')).toBeVisible({ timeout: 40_000 });
});

test('download my photos: every photo of each live listing, a folder per listing; addresses read once when unknown', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const box = page.getByTestId('photo-export');
  await box.getByRole('button', { name: 'Télécharger les photos' }).click();
  // The Harrington's addresses were not in the wardrobe: read once; the Levi's has none anywhere.
  await expect(page.getByTestId('photo-result')).toContainText('2 photos de 2 annonces', { timeout: 60_000 });
  await expect(page.getByTestId('photo-result')).toContainText('1 annonce(s) sans photo');
  expect(calls.filter((c) => c.path.startsWith('/api/v2/item_upload/items/')).map((c) => c.path).sort()).toEqual(['/api/v2/item_upload/items/101', '/api/v2/item_upload/items/102']);
  const urls = await page.evaluate(async () => {
    const c = (globalThis as unknown as { chrome: { downloads: { search: (q: object) => Promise<{ url: string }[]> } } }).chrome;
    return (await c.downloads.search({})).map((d) => d.url).sort();
  });
  // (The copy of the data saved after the import's sale is not a photo.)
  expect(urls.filter((u) => !u.startsWith('data:application/json'))).toEqual(['https://images1.vinted.net/t/101/1.jpeg', 'https://images1.vinted.net/t/101/2.jpeg']);
});

test('replies in Vinted messaging: the open conversation’s listing, never another one listed beside it', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true });
  // Test fixture only: the list of conversations on the side (one about the jacket), the open one about the jeans.
  await context.route('https://www.vinted.fr/inbox/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><aside><a href="/inbox/9100">Alice</a> <a href="/items/101-veste">Veste Harrington Ralph Lauren M</a></aside>
        <main><header><a href="/items/102-jean">Jean Levi's 501 W32</a></header>
        <div style="margin-top:400px"><textarea id="msg" rows="3" style="width:500px"></textarea></div></main></body></html>`,
    }),
  );
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect.poll(() => sw.evaluate(async () => Object.keys(((await chrome.storage.local.get('eraReplyKit')).eraReplyKit as { items?: object } | undefined)?.items ?? {})), { timeout: 15_000 }).toContain('102');
  const inbox = await context.newPage();
  await inbox.goto('https://www.vinted.fr/inbox/9101');
  const open = inbox.locator('[data-era-replies="button"]');
  await expect(open).toBeVisible({ timeout: 15_000 });
  await open.click();
  await expect(inbox.locator('[data-era-replies="menu"]')).toContainText('ERA · Jean Levi');
});

test('replies in Vinted messaging: your templates filled for the conversation’s listing, written in the box, never sent', async ({ context, base }) => {
  test.setTimeout(120_000);
  const calls = await fakeVinted(context, { loggedIn: true });
  // Test fixture only: a conversation page linking its listing, with a message box that records how it is typed into.
  await context.route('https://www.vinted.fr/inbox/**', (route) =>
    route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: `<html><body><header><a href="/items/101-veste">Veste Harrington Ralph Lauren M</a></header>
        <div style="margin-top:400px"><textarea id="msg" rows="3" style="width:500px"></textarea>
        <button type="button" onclick="fetch('/fake/click?b=send',{method:'POST'})">Envoyer</button></div>
        <script>window.__inputs=[];document.getElementById('msg').addEventListener('input',(e)=>window.__inputs.push(e.inputType));</script></body></html>`,
    }),
  );
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId('replies-settings')).toBeVisible();
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await expect.poll(() => sw.evaluate(async () => Object.keys(((await chrome.storage.local.get('eraReplyKit')).eraReplyKit as { items?: object } | undefined)?.items ?? {})), { timeout: 15_000 }).toContain('101');

  const inbox = await context.newPage();
  await inbox.goto('https://www.vinted.fr/inbox/9100');
  const open = inbox.locator('[data-era-replies="button"]');
  await expect(open).toBeVisible({ timeout: 15_000 });
  await open.click();
  const menu = inbox.locator('[data-era-replies="menu"]');
  await expect(menu).toContainText('ERA · Veste Harrington Ralph Lauren M');
  await menu.locator('[data-era-reply="OFFER_COUNTER"]').click();
  const box = inbox.locator('#msg');
  await expect(box).toHaveValue(/^Bonjour, merci pour votre offre ! Je peux vous le laisser à \d+\s€, c’est mon meilleur prix\.$/);
  expect(await inbox.evaluate(() => (window as unknown as { __inputs: string[] }).__inputs)).toContain('insertText');
  // A second reply is added after the first, never replacing what is typed.
  await open.click();
  await menu.locator('[data-era-reply="SHIPPING"]').click();
  await expect(box).toHaveValue(/meilleur prix\. Bonjour, j’envoie sous 24 h/);
  // The quick replies above the box (isolated from Vinted's page in a shadow root): one click writes, never sends.
  await box.fill('');
  await inbox.locator('[data-era-chip="OFFER_COUNTER"]').click();
  await expect(box).toHaveValue(/^Bonjour, merci pour votre offre !/);
  // Written, never sent: no click on "Envoyer", no message request.
  expect(calls.clicked).not.toContain('send');
  expect(calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
  // Switched off in ERA: the button goes.
  await sw.evaluate(() => chrome.storage.local.set({ eraRepliesOn: false }));
  await expect(open).toBeHidden();
});

test('automatic backup and full CSV exports: a dated copy in Downloads once switched on, sales and articles as CSV', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const auto = page.getByTestId('auto-backup');
  await auto.getByLabel('Sauvegarde automatique').check();
  await expect(page.getByText('Sauvegarde enregistrée')).toBeVisible({ timeout: 20_000 });
  await expect(auto.getByLabel('Fréquence de la sauvegarde automatique')).toHaveValue('7');
  const files = await page.evaluate(async () => {
    const c = (globalThis as unknown as { chrome: { downloads: { search: (q: object) => Promise<{ url: string; state: string; mime: string }[]> } } }).chrome;
    return (await c.downloads.search({})).map((d) => [d.url.slice(0, 29), d.state, d.mime]);
  });
  // The periodic copy, switched on here; and the copy saved after the import's new sale (one kept in the rotation).
  expect(files).toEqual([
    ['data:application/json;base64,', 'complete', 'application/json'],
    ['data:application/json;base64,', 'complete', 'application/json'],
  ]);
  const rotation = await context.serviceWorkers().at(-1)!.evaluate(async () => ((await chrome.storage.local.get('eraSaleBackups')) as { eraSaleBackups?: unknown[] }).eraSaleBackups ?? []);
  expect(rotation).toHaveLength(1);
  await expect(page.getByTestId('backup')).toContainText('Dernière sauvegarde');
  // Full exports, one click each.
  const [sales] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Mes ventes \(CSV/ }).click()]);
  expect(sales.suggestedFilename()).toMatch(/^era-ventes-\d{4}-\d{2}-\d{2}\.csv$/);
  const [items] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Mes articles \(CSV/ }).click()]);
  expect(items.suggestedFilename()).toMatch(/^era-articles-\d{4}-\d{2}-\d{2}\.csv$/);
  const text = await (await import('node:fs/promises')).readFile((await items.path())!, 'utf8');
  expect(text).toContain('Veste Harrington Ralph Lauren M');
});

test('photo check: every photo of the live listings read from Vinted’s image servers, the ones to retake said — no API call, nothing modified', async ({ context, base }) => {
  test.setTimeout(120_000);
  const withPhotos = { id: 120, title: 'Chemise Oxford Ralph Lauren L', price: '35.0', view_count: 30, favourite_count: 2, brand_title: 'Ralph Lauren', size_title: 'L', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ full_size_url: 'https://images1.vinted.net/t/120/1.png' }, { full_size_url: 'https://images1.vinted.net/t/120/2.png' }] };
  const calls = await fakeVinted(context, { loggedIn: true, extra: [withPhotos] });
  // Test fixture only: a real small image (ERA's own 128 px icon) — too small for Vinted, so "to retake".
  const png = (await import('node:fs')).readFileSync('.output/chrome-mv3/icon/128.png');
  await context.route('https://images1.vinted.net/t/120/**', (route) => route.fulfill({ contentType: 'image/png', body: png }));
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const before = calls.length;
  await page.goto(`${base}#/quality`);
  const card = page.getByTestId('photo-audit');
  await card.getByRole('button', { name: 'Contrôler 2 photos' }).click();
  await expect(page.getByText('2 photos contrôlées', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText('Chemise Oxford Ralph Lauren L');
  await expect(card).toContainText(/2 à (refaire|améliorer)/);
  await expect(card).toContainText('basse résolution');
  await expect(card.getByRole('button', { name: /Contrôler/ })).toHaveCount(0);
  // Images only: not a single call to Vinted's API for this.
  expect(calls.slice(before).filter((c) => c.path.startsWith('/api/'))).toHaveLength(0);
});

test('parcels on a map around home: steps from Vinted statuses, the pickup point placed only once Vinted gives it', async ({ context, base }) => {
  test.setTimeout(150_000);
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const calls = await fakeVinted(context, { loggedIn: true, purchases: [{ title: 'Chemise Oxford Ralph Lauren L', price: { amount: '12.0' }, date: day, status: 'Colis disponible au point relais', conversation_id: 9301 }] });
  // Test fixture only: the order's conversation carries a pickup point with coordinates (shape assumed, UNVERIFIED).
  await context.route('https://www.vinted.fr/api/v2/conversations/9301', (route) => {
    calls.push({ method: 'GET', path: '/api/v2/conversations/9301', csrf: null });
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ conversation: { transaction: { id: 7301, shipment: { id: 8301, tracking_code: 'MR123', carrier: { name: 'Mondial Relay' }, pickup_point: { name: 'Relais Tabac de la Gare', address_line: '12 rue Jean Jaurès', postal_code: '63000', city: 'Clermont-Ferrand', latitude: 45.7772, longitude: 3.087 } } }, opposite_user: { id: 1, city: 'Ailleurs', latitude: 48.85, longitude: 2.35 } } }),
    });
  });
  // Test fixture only: map tiles served locally (the real ones come from OpenStreetMap).
  const png = (await import('node:fs')).readFileSync('.output/chrome-mv3/icon/128.png');
  await context.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ contentType: 'image/png', body: png }));
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // The parcel waiting at the pickup point is in the daily run (purchases are read right after the stock).
  await page.goto(`${base}#/today`);
  await expect(page.getByTestId('daily-run')).toContainText('Chemise Oxford Ralph Lauren L', { timeout: 40_000 });
  // Home is the seller's own place, stored on this device (test fixture: a made-up home in Clermont-Ferrand).
  await page.evaluate(async () => {
    const req = indexedDB.open('era-intelligence');
    const db: IDBDatabase = await new Promise((r) => (req.onsuccess = () => r(req.result)));
    await new Promise((r) => {
      const tx = db.transaction('settings', 'readwrite');
      tx.objectStore('settings').put({ key: 'homePlace', value: { lat: 45.7797, lng: 3.0863, label: 'chez moi' } });
      tx.oncomplete = r;
    });
  });
  await page.goto(`${base}#/sales`);
  await page.getByRole('link', { name: 'Colis' }).click();
  await expect(page).toHaveURL(/#\/parcels/);
  // The 5 km ring's legend, from the stored home.
  await expect(page.getByTestId('pmap-legend')).toHaveText('45.7797° N, 3.0863° E · RAYON 5 KM');
  const parcel = page.getByTestId('parcel').filter({ hasText: 'Chemise Oxford Ralph Lauren L' });
  await expect(parcel.locator('li.is-now')).toHaveText('Au point relais', { timeout: 20_000 });
  await expect(parcel).toContainText('au moins 3 j');
  await expect(page.locator('.pmap-home')).toBeVisible();
  // Nothing placed before Vinted says where: no parcel marker on the map.
  await expect(page.locator('.pmap path.leaflet-interactive')).toHaveCount(0);
  const before = calls.length;
  await parcel.getByRole('button', { name: 'Localiser' }).click();
  await expect(page.getByText('1 lieu trouvé dans la commande')).toBeVisible({ timeout: 20_000 });
  await expect(parcel).toContainText('Point relais : Relais Tabac de la Gare · 12 rue Jean Jaurès · 63000 Clermont-Ferrand');
  await expect(parcel).toContainText(/à 0,\d km de chez vous/);
  await expect(parcel).toContainText('Mondial Relay · MR123');
  await expect(page.locator('.pmap path.leaflet-interactive')).toHaveCount(1);
  // One read, of that order only (the other member's location is never used).
  expect(calls.slice(before).map((c) => c.path)).toEqual(['/api/v2/conversations/9301']);
  // Home can be moved on the map, and forgotten (then no ring, no legend, no distance).
  await page.getByRole('button', { name: 'Déplacer chez moi' }).click();
  await page.getByTestId('parcel-map').click({ position: { x: 60, y: 60 } });
  await expect(page.getByTestId('pmap-legend')).not.toHaveText('45.7797° N, 3.0863° E · RAYON 5 KM');
  await page.getByRole('button', { name: 'Oublier chez moi' }).click();
  await expect(page.getByRole('button', { name: 'Oublier chez moi' })).toHaveCount(0);
  await expect(page.getByTestId('pmap-legend')).toHaveCount(0);
});

test('complete a description: the seller’s text kept, blanks to fill first, then replaced on Vinted and read back', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/quality`);
  await page.getByRole('button', { name: /Lire \d+ descriptions? sur Vinted/ }).click();
  await expect(page.getByText(/annonces? lues?/).first()).toBeVisible({ timeout: 40_000 });
  const row = page.getByTestId('quality').locator('tr', { hasText: 'Veste Harrington Ralph Lauren M' });
  await row.getByRole('button', { name: 'Compléter la description' }).click();
  const dialog = page.getByRole('dialog');
  const text = dialog.getByTestId('describe-text');
  // The seller's own text first, word for word; what is missing below; measures ERA does not know left blank.
  await expect(text).toHaveValue(/^Veste Harrington, bon état\.\n\n• Taille : M\n/);
  await expect(text).toHaveValue(/Mesures à plat : .*__/);
  await expect(dialog).toContainText('à remplir avec vos mesures');
  await expect(dialog.getByRole('button', { name: /Remplacer sur Vinted/ })).toBeDisabled();
  await text.fill((await text.inputValue()).replace(/__/g, '60'));
  await dialog.getByRole('button', { name: /Remplacer sur Vinted/ }).click();
  await expect(dialog).toContainText('sera remplacée sur Vinted');
  await dialog.getByRole('button', { name: 'Confirmer et remplacer' }).click();
  await expect(page.getByText('Description remplacée sur Vinted')).toBeVisible({ timeout: 40_000 });
  expect(fake.descriptions['101']).toMatch(/^Veste Harrington, bon état\.\n\n• Taille : M\n/);
  expect(fake.descriptions['101']).toContain('60 cm');
  // Only the description changed: the price field was sent back as it was (59,00), no other button was touched.
  expect(fake.prices['101']).toBe('59.00');
  expect(fake.clicked).toEqual([]);
});

async function openSeries(context: BrowserContext, base: string) {
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/tools`);
  await page.getByRole('button', { name: /Titres et descriptions en série/ }).click();
  return { page, dialog: page.getByRole('dialog') };
}

test('titles in series: prepared for the listings ticked, sent one per click, only the title saved, read back on Vinted', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const { dialog } = await openSeries(context, base);
  await dialog.getByLabel('Texte à ajouter').fill('vintage');
  // Only live listings with a Vinted id are offered (the sold Carhartt is not).
  await expect(dialog.getByLabel('Veste Carhartt Detroit M')).toHaveCount(0);
  await dialog.getByLabel('Veste Harrington Ralph Lauren M').check();
  await expect(dialog).toContainText('Devient : Veste Harrington Ralph Lauren M vintage');
  await expect(dialog).toContainText('relue sur Vinted avant la suivante');
  await dialog.getByTestId('series-start').click();
  await expect(dialog.getByTestId('series-run')).toContainText('Annonce 1 sur 1');
  await dialog.getByTestId('series-send').click();
  await expect(dialog.getByTestId('series-done')).toContainText('Relu sur Vinted', { timeout: 40_000 });
  await expect(dialog).toContainText('Série terminée.');
  expect(fake.titles['101']).toBe('Veste Harrington Ralph Lauren M vintage');
  // Only the title: the price went back as it was, the description untouched, no other button clicked.
  expect(fake.prices['101']).toBe('59.00');
  expect(fake.descriptions['101']).toBe('Veste Harrington, bon état.');
  expect(fake.clicked).toEqual([]);
  // The same series again: ERA already sees the word at the end, nothing is sent.
  await dialog.getByRole('button', { name: 'Nouvelle série' }).click();
  await dialog.getByLabel('Texte à ajouter').fill('vintage');
  await dialog.getByLabel(/^Veste Harrington Ralph Lauren M/).check();
  await expect(dialog).toContainText('Déjà présent : rien à changer');
  await expect(dialog.getByTestId('series-start')).toBeDisabled();
  // Another brand put in the title (Carhartt on a Ralph Lauren): the shield blocks it, nothing can be sent.
  await dialog.getByLabel('Changement').selectOption('replace');
  await dialog.getByLabel(/Texte à remplacer/).fill('Harrington');
  await dialog.getByLabel(/Remplacer par/).fill('Carhartt');
  await expect(dialog).toContainText('Bloqué par le bouclier (« carhartt »)');
  await expect(dialog.getByTestId('series-start')).toBeDisabled();
});

test('titles in series: Vinted keeps the old title → said as a failure, never as done', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok', lockTitle: true });
  const { dialog } = await openSeries(context, base);
  await dialog.getByLabel('Texte à ajouter').fill('vintage');
  await dialog.getByLabel('Veste Harrington Ralph Lauren M').check();
  await dialog.getByTestId('series-start').click();
  await dialog.getByTestId('series-send').click();
  await expect(dialog.getByTestId('series-done')).toContainText('Échec', { timeout: 40_000 });
  await expect(dialog.getByTestId('series-done')).toContainText('Vinted affiche toujours l’ancien titre');
  expect(fake.titles['101']).toBe('Veste Harrington Ralph Lauren M');
});

test('descriptions in series: the text added to what the Vinted page holds (ERA has no copy), read back', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const { dialog } = await openSeries(context, base);
  await dialog.getByLabel('Champ').selectOption('description');
  await dialog.getByLabel('Texte à ajouter').fill('Envoi sous 48 h.');
  await dialog.getByLabel('Veste Harrington Ralph Lauren M').check();
  await expect(dialog).toContainText('Appliqué à la description lue sur la page Vinted');
  await dialog.getByTestId('series-start').click();
  await dialog.getByTestId('series-send').click();
  await expect(dialog.getByTestId('series-done')).toContainText('Relu sur Vinted', { timeout: 40_000 });
  // The seller's text kept word for word, the addition as its own paragraph; the title untouched.
  expect(fake.descriptions['101']).toBe('Veste Harrington, bon état.\n\nEnvoi sous 48 h.');
  expect(fake.titles['101']).toBe('Veste Harrington Ralph Lauren M');
  expect(fake.clicked).toEqual([]);
});

test('description written with Gemini: the seller’s text kept, what is not in ERA’s facts flagged, sent only once seen', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const seen = await fakeGemini(context, { reply: 'Coupe droite, 100 % coton.' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await setGeminiKey(page, base);
  await page.goto(`${base}#/quality`);
  await page.getByRole('button', { name: /Lire \d+ descriptions? sur Vinted/ }).click();
  await expect(page.getByText(/annonces? lues?/).first()).toBeVisible({ timeout: 40_000 });
  await page.getByTestId('quality').locator('tr', { hasText: 'Veste Harrington Ralph Lauren M' }).getByRole('button', { name: 'Compléter la description' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Rédiger avec Gemini' }).click();
  // The seller's own text first, word for word; Gemini's addition below it.
  await expect(dialog.getByTestId('describe-text')).toHaveValue('Veste Harrington, bon état.\n\nCoupe droite, 100 % coton.');
  // ERA knows no composition for this jacket: the number and the material are flagged.
  await expect(dialog.getByTestId('draft-issues')).toContainText('chiffre « 100 »');
  await expect(dialog.getByTestId('draft-issues')).toContainText('matière « coton »');
  await expect(dialog.getByRole('button', { name: /Remplacer sur Vinted/ })).toBeDisabled();
  await dialog.getByLabel(/J’ai vérifié ces points/).check();
  await dialog.getByRole('button', { name: /Remplacer sur Vinted/ }).click();
  await dialog.getByRole('button', { name: 'Confirmer et remplacer' }).click();
  await expect(page.getByText('Description remplacée sur Vinted')).toBeVisible({ timeout: 40_000 });
  expect(fake.descriptions['101']).toBe('Veste Harrington, bon état.\n\nCoupe droite, 100 % coton.');
  // What went to Google: the facts ERA knows and the seller's text to keep, nothing sent by itself.
  const gen = seen.filter((x) => x.method === 'POST');
  expect(gen).toHaveLength(1);
  expect(JSON.stringify(gen[0]!.body)).toContain('Veste Harrington, bon état.');
});

test('complete a description: changed on Vinted since ERA read it → nothing saved, the seller’s newer text kept', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/quality`);
  await page.getByRole('button', { name: /Lire \d+ descriptions? sur Vinted/ }).click();
  await expect(page.getByText(/annonces? lues?/).first()).toBeVisible({ timeout: 40_000 });
  // The seller rewrites the description on Vinted after ERA read it.
  fake.descriptions['101'] = 'Veste Harrington, réécrite sur Vinted.';
  await page.getByTestId('quality').locator('tr', { hasText: 'Veste Harrington Ralph Lauren M' }).getByRole('button', { name: 'Compléter la description' }).click();
  const dialog = page.getByRole('dialog');
  const text = dialog.getByTestId('describe-text');
  await text.fill((await text.inputValue()).replace(/__/g, '60'));
  await dialog.getByRole('button', { name: /Remplacer sur Vinted/ }).click();
  await dialog.getByRole('button', { name: 'Confirmer et remplacer' }).click();
  await expect(page.getByText(/la description a changé sur Vinted depuis la lecture d’ERA/).first()).toBeVisible({ timeout: 40_000 });
  expect(fake.descriptions['101']).toBe('Veste Harrington, réécrite sur Vinted.');
  expect(fake.clicked).toEqual([]);
});

test('complete a description on an ambiguous page (two description fields): nothing is saved on Vinted', async ({ context, base }) => {
  test.setTimeout(120_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'twoDescriptions' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/quality`);
  await page.getByRole('button', { name: /Lire \d+ descriptions? sur Vinted/ }).click();
  await expect(page.getByText(/annonces? lues?/).first()).toBeVisible({ timeout: 40_000 });
  await page.getByTestId('quality').locator('tr', { hasText: 'Veste Harrington Ralph Lauren M' }).getByRole('button', { name: 'Compléter la description' }).click();
  const dialog = page.getByRole('dialog');
  const text = dialog.getByTestId('describe-text');
  await text.fill((await text.inputValue()).replace(/__/g, '60'));
  await dialog.getByRole('button', { name: /Remplacer sur Vinted/ }).click();
  await dialog.getByRole('button', { name: 'Confirmer et remplacer' }).click();
  await expect(page.getByText('Modification annulée avant enregistrement')).toBeVisible({ timeout: 40_000 });
  expect(fake.descriptions['101']).toBe('Veste Harrington, bon état.');
  expect(fake.clicked).toEqual([]);
});

test('after a real import: every screen and tab opens with zero errors', async ({ context, base }) => {
  test.setTimeout(180_000);
  await fakeVinted(context, { loggedIn: true, purchases: [{ title: 'Pull Lacoste L', price: { amount: '12.0' }, date: '2026-09-20', status: 'Disponible au point relais', conversation_id: 9301 }] });
  const png = (await import('node:fs')).readFileSync('.output/chrome-mv3/icon/128.png');
  await context.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ contentType: 'image/png', body: png }));
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror ${page.url()} · ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console ${page.url()} · ${m.text()}`);
  });
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  for (const r of ['today', 'stock', 'workshop', 'capital', 'quality', 'sales', 'parcels', 'accounting', 'market', 'buy', 'buy?tab=list', 'insights?tab=review', 'insights?tab=you', 'report', 'tools', 'automations', 'settings']) {
    await page.goto(`${base}#/${r}`);
    await page.waitForTimeout(600);
    await expect(page.getByTestId('error-boundary'), r).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('Monday’s digest: off by default, switched on in Pilotage → a weekly alarm; its text previewed from the real data', async ({ context, base }) => {
  test.setTimeout(120_000);
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  expect(await sw.evaluate(async () => (await chrome.alarms.get('era-digest')) ?? null)).toBeNull();
  await page.goto(`${base}#/insights?tab=review`);
  const card = page.getByTestId('digest');
  await expect(card).toContainText(/Semaine : /);
  await expect(card).toContainText('Mises en ligne :');
  await card.getByLabel('M’envoyer le bilan chaque lundi').check();
  await expect.poll(() => sw.evaluate(async () => (await chrome.alarms.get('era-digest'))?.periodInMinutes ?? null), { timeout: 10_000 }).toBe(7 * 24 * 60);
  // The alarm is set for a Monday, 9:00.
  const when = await sw.evaluate(async () => (await chrome.alarms.get('era-digest'))!.scheduledTime);
  expect(new Date(when).getDay()).toBe(1);
  expect(new Date(when).getHours()).toBe(9);
  await card.getByLabel('M’envoyer le bilan chaque lundi').uncheck();
  await expect.poll(() => sw.evaluate(async () => (await chrome.alarms.get('era-digest')) ?? null), { timeout: 10_000 }).toBeNull();
});

test('buyers’ messages: a plain question answered from ERA’s facts, a problem with an order waiting in ERA and sent from ERA', async ({ context, base }) => {
  test.setTimeout(150_000);
  const calls = await fakeVinted(context, { loggedIn: true, buyerMessages: true });
  const seen = await fakeGemini(context, { reply: 'Bonjour ! Elle est en taille M, en très bon état.' });
  const page = await context.newPage();
  await setGeminiKey(page, base);
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  const card = page.getByTestId('auto-replies');
  await card.getByLabel('Répondre aux messages des acheteurs').check();
  await card.getByRole('button', { name: 'Lancer maintenant' }).click();
  // The plain question: answered by itself, with what ERA knows (size M, condition), in the conversation.
  await expect.poll(() => calls.filter((c) => c.method === 'POST').map((c) => c.path), { timeout: 60_000 }).toContain('/api/v2/conversations/9500/replies');
  expect(seen.filter((x) => x.method === 'POST').length).toBe(1);
  expect(JSON.stringify(seen.find((x) => x.method === 'POST')!.body)).toContain('Taille (étiquette) : M');
  // The problem with an order: never a machine answer — it waits in ERA, written and sent by the seller from ERA.
  const waiting = page.getByTestId('pending-reply');
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText('le colis est arrivé abîmé');
  await expect(waiting).toContainText('Problème de commande : à vous');
  expect(calls.filter((c) => c.method === 'POST').map((c) => c.path)).not.toContain('/api/v2/conversations/9501/replies');
  await waiting.getByLabel('Votre réponse').fill('Je suis désolé, envoyez-moi une photo et je regarde avec vous.');
  await waiting.getByRole('button', { name: 'Envoyer' }).click();
  await expect.poll(() => calls.filter((c) => c.method === 'POST').map((c) => c.path), { timeout: 60_000 }).toContain('/api/v2/conversations/9501/replies');
  await expect(page.getByTestId('pending-reply')).toHaveCount(0);
  // Both in the journal and in the contacts database.
  await expect(page.getByTestId('auto-log').locator('tr', { hasText: 'envoyé depuis ERA' }).first()).toBeVisible();
  await expect(page.getByTestId('outcomes-messages')).toContainText('Réponse à un acheteur');
});

test('autopilot price cut: the one the plan says is due, verified on Vinted, never under the floor once the cost is known', async ({ context, base }) => {
  test.setTimeout(200_000);
  const fake = await fakeVinted(context, { loggedIn: true, editForm: 'ok' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  const pilot = page.getByTestId('pilot');
  await pilot.getByLabel('Activer les tournées automatiques').check();
  await pilot.getByLabel(/Faire les baisses de prix prévues par votre plan/).check();
  await expect(pilot).toContainText('Baisses de prix ✓');
  const rows = page.getByTestId('auto-log').locator('tr', { hasText: 'Pilote automatique' });
  // The plan's cut due is made, one, read back on Vinted. The Harrington's cost (its Vinted purchase, 19,60 €, attached
  // by itself) sets the floor: cost + margin, never under it.
  await pilot.getByRole('button', { name: 'Lancer une tournée maintenant' }).click();
  await expect(rows.first()).toContainText('prix baissé : Veste Harrington Ralph Lauren M 59,00 €', { timeout: 120_000 });
  const now = Number(fake.prices['101']);
  expect(now).toBeLessThan(59);
  expect(now).toBeGreaterThanOrEqual(23);
});


test('workshop → my photos chosen in ERA, the draft made with them, published from ERA and read back — Vinted never opened', async ({ context, base }) => {
  test.setTimeout(150_000);
  const fake = await fakeVinted(context, { loggedIn: true, publishPage: true, extra: [{ id: 107, title: 'Pull Ralph Lauren M', price: '0', view_count: 0, favourite_count: 0, brand_title: 'Ralph Lauren', size_title: 'M', status: 'Très bon état', is_draft: true, is_closed: false, is_hidden: false, photos: [] }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/workshop`);
  await page.locator('.wq__row', { hasText: 'Pull Ralph Lauren M' }).first().click();
  await page.getByLabel('Prix', { exact: true }).fill('35');
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] };
    w.__opened = [];
    window.open = (u?: string | URL) => (w.__opened.push(String(u)), null);
  });
  // The seller's own photos, as taken, in their order.
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
  await page.getByLabel('Choisir mes photos').setInputFiles([
    { name: 'face.jpg', mimeType: 'image/jpeg', buffer: jpeg },
    { name: 'etiquette.jpg', mimeType: 'image/jpeg', buffer: jpeg },
  ]);
  await expect(page.getByText('2 photo(s) choisie(s)')).toBeVisible();
  await page.getByRole('button', { name: 'Créer le brouillon sur Vinted' }).click();
  await expect(page.getByText('Brouillon créé sur Vinted')).toBeVisible({ timeout: 40_000 });
  const draft = JSON.parse(fake.find((c) => c.method === 'POST' && c.path === '/api/v2/item_upload/drafts')!.body!).draft;
  expect(draft.assigned_photos).toEqual([{ id: 7001, orientation: 0 }, { id: 7002, orientation: 0 }]);
  expect(await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)).toEqual([]);
  // Published from ERA: the draft page's « Ajouter », never « Enregistrer le brouillon » nor « Supprimer » — then read back.
  await page.getByRole('button', { name: 'Publier sur Vinted' }).click();
  await expect(page.getByText('Publiée sur Vinted')).toBeVisible({ timeout: 60_000 });
  expect(fake.state.published555).toBe(true);
  await page.goto(`${base}#/automations`);
  await expect(page.getByTestId('auto-log').locator('tr', { hasText: 'brouillon 555 publié' }).first()).toContainText('relu sur Vinted');
});

test('simulated round: every agent reads and says what it would do — nothing sent to Vinted, even with nothing switched on', async ({ context, base }) => {
  test.setTimeout(150_000);
  const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
  const calls = await fakeVinted(context, { loggedIn: true, orders: [{ title: 'Jean Levi’s 501 W32', price: { amount: '30.0' }, date: day(3), status: 'Colis livré', conversation_id: 9401, transaction_id: 7401 }] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // 19 requests left in the session: under the scheduled rounds' reserve of 20 — a round the seller starts by hand
  // still runs (it keeps only 5 for an urgent click), and the panel says so.
  const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  await sw.evaluate(() => chrome.storage.local.set({ eraExecMode: 'PRUDENT' }));
  await sw.evaluate(() => chrome.storage.session.set({ eraBudget: { calls: [], total: 41, lastAt: Date.now(), halted: null } }));
  await page.goto(`${base}#/automations`);
  await expect(page.getByTestId('pilot-budget')).toContainText('19 requêtes sur 60');
  await expect(page.getByTestId('pilot-budget')).toHaveAttribute('data-level', 'low');
  await expect(page.getByTestId('pilot-budget')).toContainText('une tournée lancée à la main peut encore passer');
  await expect(page.getByTestId('pilot-budget')).toContainText('De nouveau plein vers');
  const before = calls.length;
  await page.getByTestId('pilot').getByRole('button', { name: 'Simuler une tournée (rien n’est envoyé)' }).click();
  const row = page.getByTestId('auto-log').locator('tr', { hasText: 'Simulation de tournée' }).first();
  await expect(row).toContainText('rien n’a été envoyé', { timeout: 90_000 });
  // The delivered parcel: the thank-you it would send, the offer it would counter — and not one write.
  await expect(row).toContainText('ERA ferait :');
  await expect(row).toContainText('1 remerciement (colis livré)');
  expect(calls.slice(before).filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`)).toEqual([]);
  // Drawn on the panel as it went: each step done or skipped, the requests it used, nothing sent.
  const live = page.getByTestId('round-live');
  await expect(live).toHaveAttribute('data-running', 'false');
  await expect(live).toContainText('Simulation terminée à');
  await expect(live.locator('[data-step="refresh"]')).toHaveAttribute('data-state', 'DONE');
  await expect(live.locator('[data-step="delivered"]')).toHaveAttribute('data-state', 'DONE');
  await expect(live.locator('[data-step="delivered"]')).toHaveAttribute('aria-label', 'Colis livrés : fait · 1');
  await expect(live.locator('[data-step="labels"]')).toHaveAttribute('data-state', 'SKIP');
  await expect(page.getByTestId('round-live-calls')).toContainText(/\d+ requêtes Vinted/);
  await expect(page.getByTestId('pending-reply')).toHaveCount(0);
});

test('autopilot repost: a listing stalling 30 days with no favourite — copied with its photos, published, read back, the old one deleted', async ({ context, base }) => {
  test.setTimeout(300_000);
  // Listed long ago (photo timestamp), no favourite: the only one eligible (the others have favourites or no date).
  const shirt = { id: 110, title: 'Chemise Pierre Cardin L', price: '25.0', view_count: 18, favourite_count: 0, brand_title: 'Pierre Cardin', size_title: 'L', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/110/1.jpeg', is_main: true, high_resolution: { timestamp: 1756000000 } }] };
  const calls = await fakeVinted(context, { loggedIn: true, publishPage: true, extra: [shirt] });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/automations`);
  const pilot = page.getByTestId('pilot');
  await pilot.getByLabel('Activer les tournées automatiques').check();
  await pilot.getByLabel(/Republier les annonces qui stagnent/).check();
  await expect(pilot).toContainText('Republications ✓');
  const before = calls.length;
  await pilot.getByRole('button', { name: 'Lancer une tournée maintenant' }).click();
  const row = page.getByTestId('auto-log').locator('tr', { hasText: 'Pilote automatique' }).first();
  await expect(row).toContainText('republié : Chemise Pierre Cardin L', { timeout: 240_000 });
  // The copy (photos sent again, the draft), published from its page, then the old listing deleted — nothing else written.
  // (The offers agent, on by default, answered the pending offer in the same round: not part of the repost.)
  expect(calls.slice(before).filter((c) => c.method !== 'GET' && !c.path.endsWith('/offers')).map((c) => c.path)).toEqual(['/api/v2/photos', '/api/v2/photos', '/api/v2/item_upload/drafts', '/api/v2/items/110/delete']);
  expect(calls.state.published555).toBe(true);
});

test('the seller’s « À republier » list: any article, its favourites accepted in numbers — reposted by the round, ERA’s own reposts off', async ({ context, base }) => {
  test.setTimeout(300_000);
  // Test fixture only: a listing with 3 favourites (ERA would never repost it by itself).
  const shirt = { id: 110, title: 'Chemise Pierre Cardin L', price: '25.0', view_count: 18, favourite_count: 3, brand_title: 'Pierre Cardin', size_title: 'L', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/110/1.jpeg', is_main: true, high_resolution: { timestamp: 1756000000 } }] };
  const calls = await fakeVinted(context, { loggedIn: true, publishPage: true, extra: [shirt], shirtFavourites: 3 });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // Chosen in Stock: what it loses is said, and nothing is added until the seller accepts it.
  await page.goto(`${base}#/stock`);
  await page.getByRole('checkbox', { name: 'Chemise Pierre Cardin L' }).check();
  await page.getByRole('button', { name: 'Ajouter à la prochaine tournée' }).click();
  const modal = page.getByTestId('choose-reposts');
  await expect(modal.getByTestId('repost-loss')).toContainText('À perdre : 3 favori(s) sur 1 annonce(s), et 18 vues au total.');
  const add = modal.getByRole('button', { name: 'Ajouter à « À republier » (1)' });
  await expect(add).toBeDisabled();
  await modal.getByLabel(/J’accepte de perdre ces 3 favori\(s\)/).check();
  await add.click();
  await expect(page.getByText('1 article(s) dans « À republier »')).toBeVisible();
  // On the Pilote screen: next in line, with what the seller accepted.
  await page.goto(`${base}#/automations`);
  const list = page.getByTestId('chosen-reposts');
  await expect(list.locator('li[data-state="next"]')).toContainText('Chemise Pierre Cardin L');
  await expect(list).toContainText('3 favori(s) acceptés');
  const pilot = page.getByTestId('pilot');
  await pilot.getByLabel('Activer les tournées automatiques').check();
  await expect(pilot.getByLabel(/Republier les annonces qui stagnent/)).not.toBeChecked();
  const before = calls.length;
  await pilot.getByRole('button', { name: 'Lancer une tournée maintenant' }).click();
  const row = page.getByTestId('auto-log').locator('tr', { hasText: 'Pilote automatique' }).first();
  await expect(row).toContainText('republié (votre liste) : Chemise Pierre Cardin L', { timeout: 240_000 });
  // The copy (photos, draft), published from its page, the old listing deleted — nothing else written; off the list.
  // (The offers agent, on by default, answered the pending offer in the same round: not part of the repost.)
  expect(calls.slice(before).filter((c) => c.method !== 'GET' && !c.path.endsWith('/offers')).map((c) => c.path)).toEqual(['/api/v2/photos', '/api/v2/photos', '/api/v2/item_upload/drafts', '/api/v2/items/110/delete']);
  expect(calls.state.published555).toBe(true);
  await expect(page.getByTestId('chosen-reposts')).toHaveCount(0);
});

test('« Republier maintenant »: a jacket published yesterday with 9 favourites, the Pilote off — copied, deleted, then put back online, in the seller’s order', async ({ context, base }) => {
  test.setTimeout(300_000);
  // Test fixture only: a jacket put online yesterday, 57 views and 9 favourites — the seller's own choice to repost it.
  const yesterday = sameTimeYesterday();
  const jacket = { id: 110, title: 'Veste Baracuta G9 M', price: '65.0', view_count: 57, favourite_count: 9, brand_title: 'Baracuta', size_title: 'M', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/110/1.jpeg', is_main: true, high_resolution: { timestamp: yesterday } }] };
  const calls = await fakeVinted(context, { loggedIn: true, publishPage: true, extra: [jacket], shirtFavourites: 9, item110Title: 'Veste Baracuta G9 M' });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/4 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // The wait between deletion and publication, in Réglages: 3 to 10 minutes unless the seller changes it (none here,
  // for the test).
  const wait = page.getByTestId('repost-wait');
  await expect(wait.getByLabel('Attente minimum (min)')).toHaveValue('3');
  await expect(wait.getByLabel('Attente maximum (min)')).toHaveValue('10');
  await wait.getByLabel('Attente minimum (min)').fill('0');
  await wait.getByLabel('Attente maximum (min)').fill('0');
  await wait.getByLabel('Attente maximum (min)').blur();
  await expect(wait.getByLabel('Attente minimum (min)')).toHaveValue('0');
  // The Pilote is off: nothing waits for a round.
  await page.goto(`${base}#/automations`);
  await expect(page.getByTestId('pilot').getByLabel('Activer les tournées automatiques')).not.toBeChecked();
  // Chosen in Stock: one article, « Republier maintenant ».
  await page.goto(`${base}#/stock`);
  await page.getByRole('checkbox', { name: 'Veste Baracuta G9 M' }).check();
  const bar = page.getByRole('region', { name: '1 article sélectionné' });
  await expect(bar.getByRole('button', { name: 'Ajouter à la prochaine tournée' })).toBeVisible();
  // The cost is on the button, in the seller's numbers; one click starts — no confirmation.
  await expect(bar.getByRole('button', { name: 'Republier maintenant' })).toHaveAttribute('title', /57 vues, 9 favoris/);
  const before = calls.length;
  await bar.getByRole('button', { name: 'Republier maintenant' }).click();
  const dialog = page.getByTestId('repost-now');
  await expect(dialog).toContainText('Taille M / Publiée hier');
  // Four steps, live; then « Annonce republiée », with the new listing's link.
  await expect(page.getByRole('heading', { name: /Republication en cours|Annonce republiée/ })).toBeVisible();
  await expect(dialog.locator('li[data-step="copy"]')).toBeVisible();
  await expect(dialog.locator('li[data-step="wait"]')).toBeVisible();
  await expect(dialog.getByTestId('repost-now-done')).toBeVisible({ timeout: 240_000 });
  await expect(dialog.locator('li[data-step="publish"]')).toHaveAttribute('data-status', 'done');
  await expect(dialog.getByRole('button', { name: 'Ouvrir la nouvelle annonce' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Annonce republiée' })).toBeVisible();
  // The sheet keeps the article and shows its new listing at once (read back online), not after the next import.
  await page.keyboard.press('Escape');
  await expect(page.locator('tbody tr', { hasText: 'Veste Baracuta G9 M' })).toContainText('Aujourd’hui');
  // In the seller's order: the copy (same photos sent again, the draft), the old listing deleted, then the draft published.
  expect(calls.slice(before).filter((c) => c.method !== 'GET').map((c) => c.path)).toEqual(['/api/v2/photos', '/api/v2/photos', '/api/v2/item_upload/drafts', '/api/v2/items/110/delete']);
  expect(calls.state.published555).toBe(true);
  expect(calls.state.deleted.get(110)!).toBeLessThan(calls.state.published.get(555)!);
  expect(calls.state.draft).toMatchObject({ title: 'Veste Baracuta G9 M' });
  // Still off: the gesture did not need it, and did not switch it on.
  await page.goto(`${base}#/automations`);
  await expect(page.getByTestId('pilot').getByLabel('Activer les tournées automatiques')).not.toBeChecked();
});

test('« Republier maintenant » for two articles: one after the other, each copied, deleted, waited for, put back online — the wait taken up by an alarm', async ({ context, base }) => {
  test.setTimeout(360_000);
  const yesterday = sameTimeYesterday();
  // Test fixture only: two of the seller's listings, chosen together in the stock.
  const jacket = { id: 110, title: 'Veste Baracuta G9 M', price: '65.0', view_count: 57, favourite_count: 0, brand_title: 'Baracuta', size_title: 'M', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/110/1.jpeg', is_main: true, high_resolution: { timestamp: yesterday } }] };
  const oxford = { id: 111, title: 'Chemise Oxford Pierre Cardin L', price: '30.0', view_count: 12, favourite_count: 0, brand_title: 'Pierre Cardin', size_title: 'L', status: 'Très bon état', is_draft: false, is_closed: false, is_hidden: false, photos: [{ url: 'https://images1.vinted.net/t/111/1.jpeg', is_main: true, high_resolution: { timestamp: yesterday } }] };
  const calls = await fakeVinted(context, { loggedIn: true, publishPage: true, extra: [jacket, oxford], item110Title: 'Veste Baracuta G9 M', extraUploads: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/5 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // One minute each, at the least and at the most (Réglages).
  const wait = page.getByTestId('repost-wait');
  await wait.getByLabel('Attente minimum (min)').fill('1');
  await wait.getByLabel('Attente maximum (min)').fill('1');
  await wait.getByLabel('Attente maximum (min)').blur();
  await expect(wait.getByLabel('Attente maximum (min)')).toHaveValue('1');
  await page.goto(`${base}#/stock`);
  await page.getByRole('checkbox', { name: 'Veste Baracuta G9 M' }).check();
  await page.getByRole('checkbox', { name: 'Chemise Oxford Pierre Cardin L' }).check();
  await page.getByRole('region', { name: '2 articles sélectionnés' }).getByRole('button', { name: 'Republier maintenant (2)' }).click();
  const dialog = page.getByTestId('repost-now');
  await expect(page.getByRole('heading', { name: 'Republication en cours' })).toBeVisible();
  const queue = dialog.getByTestId('repost-queue');
  // In the stock's order: whichever comes first goes first.
  const first = queue.locator('li[data-item]').nth(0);
  const second = queue.locator('li[data-item]').nth(1);
  const firstId = (await first.textContent())!.includes('Veste Baracuta') ? 110 : 111;
  const secondId = firstId === 110 ? 111 : 110;
  // The first is copied and deleted, then waits — offline, the second still in line behind it.
  await expect(first).toHaveAttribute('data-outcome', 'WAITING', { timeout: 120_000 });
  await expect(first).toContainText(/Remise en ligne dans (\d+ min \d+ s|\d+ s)/);
  await expect(second).toHaveAttribute('data-outcome', 'QUEUED');
  // The wait is in Chrome's hands (an alarm at its end), not in the page's.
  const [worker] = context.serviceWorkers();
  const alarm = await worker!.evaluate(() => chrome.alarms.get('era-repost'));
  expect(alarm?.scheduledTime ?? 0).toBeGreaterThan(Date.now() + 20_000);
  // The seller ends the first wait now; the second article then goes through, and its wait is taken up by the alarm.
  await first.getByRole('button', { name: 'Remettre en ligne maintenant' }).click();
  await expect(first).toHaveAttribute('data-outcome', 'DONE', { timeout: 120_000 });
  await expect(second).toHaveAttribute('data-outcome', 'WAITING', { timeout: 120_000 });
  await expect(second).toHaveAttribute('data-outcome', 'DONE', { timeout: 150_000 });
  await expect(page.getByRole('heading', { name: 'Annonces republiées' })).toBeVisible();
  await expect(dialog.getByTestId('repost-now-done')).toContainText('2 annonce(s) republiée(s)');
  // Each in the seller's order, one article after the other; the second waited its minute before going back online.
  expect(calls.filter((c) => c.method !== 'GET' && /delete|drafts/.test(c.path)).map((c) => c.path)).toEqual(['/api/v2/item_upload/drafts', `/api/v2/items/${firstId}/delete`, '/api/v2/item_upload/drafts', `/api/v2/items/${secondId}/delete`]);
  expect(calls.state.deleted.get(firstId)!).toBeLessThan(calls.state.published.get(555)!);
  expect(calls.state.published.get(555)!).toBeLessThan(calls.state.deleted.get(secondId)!);
  expect(calls.state.published.get(556)! - calls.state.deleted.get(secondId)!).toBeGreaterThan(55_000);
  // Both back in the stock as the same articles, online today.
  await page.keyboard.press('Escape');
  await expect(page.locator('tbody tr', { hasText: 'Veste Baracuta G9 M' })).toContainText('Aujourd’hui');
  await expect(page.locator('tbody tr', { hasText: 'Chemise Oxford Pierre Cardin L' })).toContainText('Aujourd’hui');
});

test('an anti-bot check shown on a Vinted page: everything stops, like a 403 — never answered, never worked around', async ({ context, base }) => {
  await fakeVinted(context, { loggedIn: true });
  // Test fixture only: a Vinted page that shows DataDome's check in a frame.
  await context.route('https://www.vinted.fr/fake-challenge', (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<html><body>Vinted<iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=test"></iframe></body></html>' }));
  await context.route('https://geo.captcha-delivery.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<html><body>check</body></html>' }));
  const vinted = await context.newPage();
  await vinted.goto('https://www.vinted.fr/fake-challenge');
  const [worker] = context.serviceWorkers();
  await expect.poll(async () => ((await worker!.evaluate(() => chrome.storage.local.get('eraHalt'))) as { eraHalt?: { code: string } }).eraHalt?.code ?? null, { timeout: 20_000 }).toBe('NETWORK_403');
  // The seller sees it: requests suspended, in Réglages — and when ERA takes up again by itself (no restart needed).
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await expect(page.getByText(/Requêtes suspendues après un blocage Vinted · reprise automatique à/)).toBeVisible({ timeout: 15_000 });
  // The pause over: calls go again by themselves.
  await worker!.evaluate(() => chrome.storage.local.set({ eraHalt: { code: 'NETWORK_403', until: Date.now() - 1000 } }));
  await page.reload();
  await expect(page.getByTestId('exec-mode-line')).toContainText('Direct sans limite locale · Reprise auto activée');
  await expect(page.getByText(/Requêtes suspendues/)).toHaveCount(0);
});

test('the shop: ERA opens on it, the camera walks from room to room and stops drawing once there; reduced motion: drawn once, in place', async ({ context, base }) => {
  test.setTimeout(90_000);
  await fakeVinted(context, { loggedIn: true });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted/ }).first().click();
  await expect(page.getByText(/3 nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  // The seller looking at ERA (the import's Vinted tab put it behind: a tab behind gets almost no frames).
  await page.bringToFront();
  const scene = page.getByTestId('era-scene');
  await expect(scene).toHaveAttribute('data-room', 'settings');
  // Without a graphics card (WebGL drawn by the processor, as in this test browser), the scene is drawn once: its walk
  // would cost ten times a page's own work. « Animations : Complètes » asks for the walk anyway.
  const software = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl && ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ''));
  });
  if (software) await expect(scene).toHaveAttribute('data-state', 'static');
  await page.getByRole('group', { name: 'Animations' }).getByRole('button', { name: 'Complètes' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'full');
  // Drawn while the camera moves, then not one frame more.
  await expect(scene).toHaveAttribute('data-state', 'idle', { timeout: 15_000 });
  await page.locator('.nav a[href="#/stock"]').click();
  await expect(scene).toHaveAttribute('data-room', 'stock');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Stock');
  await expect(scene).toHaveAttribute('data-state', 'idle', { timeout: 15_000 });
  // After the walk nothing is left tilted: the page and its blocks stand straight (dialogs stay where they belong).
  await expect.poll(() => page.evaluate(() => [document.getElementById('main')!, ...Array.from(document.getElementById('main')!.children)].map((el) => getComputedStyle(el).transform).filter((t) => t !== 'none').length)).toBe(0);
  await expect(page.locator('html')).not.toHaveAttribute('data-era-walk', /.+/);
  // An article: into the stock room — the scene stays in it.
  await page.goto(`${base}#/sales`);
  await expect(scene).toHaveAttribute('data-room', 'sales');
  // Reduced motion: drawn once where it belongs, no flight, no walk.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${base}#/today`);
  await expect(scene).toHaveAttribute('data-room', 'today');
  await expect(scene).toHaveAttribute('data-state', 'static');
});

test('« Relance déblocage trésorerie »: a parcel delivered 30 h ago, the order not validated — one courteous message on the seller’s click, read back, never twice', async ({ context, base }) => {
  test.setTimeout(120_000);
  const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
  const calls = await fakeVinted(context, {
    loggedIn: true,
    orders: [
      { title: 'Jean Levi’s 501 W32', price: { amount: '30.0' }, date: day(3), status: 'Colis livré', conversation_id: 9401, transaction_id: 7401 },
      { title: 'Chemise Oxford Ralph Lauren L', price: { amount: '25.0' }, date: day(2), status: 'En cours de livraison', conversation_id: 9402, transaction_id: 7402 },
    ],
  });
  const page = await context.newPage();
  await page.goto(`${base}#/settings`);
  await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
  await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
  await page.goto(`${base}#/parcels`);
  const card = page.getByTestId('cash-nudges');
  // Delivered just now (as ERA saw it at the import): not yet 24 h.
  await expect(card).toContainText('Aucun colis livré depuis plus de 24 h');
  // Test fixture: the delivery seen 30 h ago.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('era-intelligence');
        req.onsuccess = () => {
          const tx = req.result.transaction('sales', 'readwrite');
          const store = tx.objectStore('sales');
          store.openCursor().onsuccess = (e) => {
            const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
            if (!c) return;
            if (c.value.vintedConversationId === '9401') c.update({ ...c.value, vintedStatusSince: Date.now() - 30 * 3_600_000 });
            c.continue();
          };
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  const row = page.getByTestId('cash-nudges').locator('.nudge-row');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Jean Levi’s 501 W32');
  await expect(row).toContainText('livré il y a 30 h');
  const writes = () => calls.filter((c) => c.method !== 'GET');
  const before = writes().length;
  await row.getByRole('button', { name: 'Envoyer' }).click();
  await expect(page.getByText('Relance envoyée')).toBeVisible({ timeout: 40_000 });
  const sent = writes().slice(before);
  expect(sent.map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations/9401/replies']);
  expect(JSON.parse(sent[0]!.body!).reply.body).toContain('valider la commande sur Vinted');
  // Once per sale: it leaves the list.
  await expect(page.getByTestId('cash-nudges').locator('.nudge-row')).toHaveCount(0);
});

test.describe('ERA Shield', () => {
  test.use({ vintedWrites: 'OFF' });
  test('a fresh install writes nothing on Vinted: the import reads, a message is refused before it leaves, and the switch in Réglages lets it through', async ({ context, base }) => {
    test.setTimeout(120_000);
    const day = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
    const calls = await fakeVinted(context, {
      loggedIn: true,
      orders: [{ title: 'Jean Levi’s 501 W32', price: { amount: '30.0' }, date: day(3), status: 'Colis livré', conversation_id: 9401, transaction_id: 7401 }],
    });
    const page = await context.newPage();
    await page.goto(`${base}#/settings`);
    await expect(page.getByTestId('write-gate')).toContainText('Actions sur Vinted · désactivées');
    // Reading is never gated: the import goes through.
    await page.getByRole('button', { name: /Importer mon stock Vinted|Actualiser/ }).first().click();
    await expect(page.getByText(/nouveaux articles/)).toBeVisible({ timeout: 40_000 });
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const req = indexedDB.open('era-intelligence');
          req.onsuccess = () => {
            const tx = req.result.transaction('sales', 'readwrite');
            const store = tx.objectStore('sales');
            store.openCursor().onsuccess = (e) => {
              const c = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
              if (!c) return;
              if (c.value.vintedConversationId === '9401') c.update({ ...c.value, vintedStatusSince: Date.now() - 30 * 3_600_000 });
              c.continue();
            };
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error);
          };
        }),
    );
    await page.goto(`${base}#/parcels`);
    await page.reload();
    const row = page.getByTestId('cash-nudges').locator('.nudge-row');
    await expect(row).toHaveCount(1);
    const writes = () => calls.filter((c) => c.method !== 'GET');
    await row.getByRole('button', { name: 'Envoyer' }).click();
    await expect(page.getByText('Actions sur Vinted désactivées').first()).toBeVisible({ timeout: 20_000 });
    expect(writes()).toEqual([]);
    // Not sent: still offered.
    await expect(page.getByTestId('cash-nudges').locator('.nudge-row')).toHaveCount(1);
    // The seller allows it once, in Réglages: the same click now sends one message.
    await page.goto(`${base}#/settings`);
    await page.getByTestId('write-gate').getByRole('switch').click();
    await expect(page.getByTestId('write-gate')).toContainText('Actions sur Vinted · activées');
    await page.goto(`${base}#/parcels`);
    await page.getByTestId('cash-nudges').locator('.nudge-row').getByRole('button', { name: 'Envoyer' }).click();
    await expect(page.getByText('Relance envoyée')).toBeVisible({ timeout: 40_000 });
    expect(writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v2/conversations/9401/replies']);
  });
});
