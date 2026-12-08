import { createApiCatalogAdapter, createStaticCatalogAdapter, loadCatalog, toMarketplaceCard, cartAvailability, salePrice, cartTotals } from './catalog-adapter.js';
import { buildRequest, needsAddress, requestErrorKey, restoreCart, CART_KEY } from './service-request.js';

(() => {
  // With a configured public API the page shows only published services (or an error/empty state), never Stitch examples.
  const apiBase = (window.KUWAGO_CATALOG_API?.baseUrl || '').replace(/\/+$/,'');
  const adapter = apiBase ? createApiCatalogAdapter(apiBase) : createStaticCatalogAdapter();
  const expectedSource = apiBase ? 'api' : 'static_reference';
  const $ = id => document.getElementById(id);
  const storage = (() => { try { return window.sessionStorage; } catch { return null; } })();
  // The cart survives a reload within the same tab; it is never sent anywhere until the guest submits a request.
  const cart = restoreCart(storage?.getItem(CART_KEY));
  const requestApi = (window.KUWAGO_REQUESTS_API?.baseUrl || '').replace(/\/+$/,'');
  const turnstileSiteKey = window.KUWAGO_REQUESTS_API?.turnstileSiteKey || '';
  const requestsEnabled = Boolean(apiBase && requestApi && turnstileSiteKey);
  let data = { services: [], categories: [] }, catalog = null, loadState = 'loading';
  let activeCategory = 'all', activeService = null, editing = null;
  let language = document.documentElement.lang;
  const lang = () => language === 'es' ? 'es' : 'en';
  const t = key => window.i18n[lang()][`mp.${key}`];
  const categoryName = id => data.categories.find(row => row.id === id)?.translations[lang()].name || t(id) || id;
  const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = (label, action, className = 'mp-button mp-secondary') => {
    const node = el('button', label, className); node.type = 'button'; node.addEventListener('click', action); return node;
  };
  const money = price => new Intl.NumberFormat(lang(), { style:'currency', currency:price.currency, currencyDisplay:'code' }).format(price.amountMinor / 100);
  // Builds the visible price: optional "-N %" tag, crossed-out regular price and discounted price, then duration.
  const priceView = (item, parent = null, forceFrom = false, withDuration = true) => {
    const view = document.createDocumentFragment();
    const discount = item?.discount ?? parent?.discount ?? null;
    const price = item?.referencePrice || parent?.referencePrice;
    if (price) view.append(`${t('from')} ${price.symbol}${price.amount} ${t(price.unit)}`);
    else if (item?.price && item.price.kind !== 'quote') {
      const prefix = forceFrom || item.price.kind === 'from' ? `${t('from')} ` : '';
      const reduced = salePrice(item.price, discount);
      if (reduced) {
        view.append(el('span', `${t('discount')}: `, 'mp-sr-only'), el('span', `-${discount.percent}${lang() === 'es' ? '\u00a0' : ''}%`, 'mp-discount-tag'), ` ${prefix}`,
          el('span', `${t('regularPrice')}: `, 'mp-sr-only'), el('s', money(item.price), 'mp-regular-price'), ' ',
          el('span', `${t('discountedPrice')}: `, 'mp-sr-only'), el('strong', money(reduced), 'mp-sale-price'), ` ${t(item.price.unit)}`);
      } else view.append(`${prefix}${money(item.price)} ${t(item.price.unit)}`);
    } else view.append(t('quote'));
    if (withDuration) view.append(` · ${item?.durationMinutes ?? parent?.durationMinutes ?? '—'} ${t('minutes')}`);
    return view;
  };
  const cardPrice = service => {
    if (!service.options || service.options.length <= 1) return priceView(service);
    const priced = service.options.filter(o => o.price && (o.price.kind === 'fixed' || o.price.kind === 'from'));
    if (!priced.length) return priceView(service);
    // The same percent applies to every option, so the lowest regular price is also the lowest discounted price.
    const lowest = priced.reduce((min, curr) => curr.price.amountMinor < min.price.amountMinor ? curr : min, priced[0]);
    // Options differ in length, so the "From" price carries no duration; the meta line shows the range.
    return priceView(lowest, service, true, false);
  };
  const durationText = service => {
    const values = (service.options?.length > 1 ? service.options.map(o => o.durationMinutes) : [service.durationMinutes]).filter(Number.isInteger);
    if (!values.length) return `— ${t('minutes')}`;
    const min = Math.min(...values), max = Math.max(...values);
    return `${min === max ? min : `${min}–${max}`} ${t('minutes')}`;
  };
  const renderSummary = totals => {
    const subtotal = $('mp-subtotal'), total = $('mp-total-value');
    if (!subtotal || !total) return;
    if (totals.subtotalMinor === null) { subtotal.textContent = t('pending'); total.textContent = t('pending'); return; }
    const amount = `${totals.isMinimum ? `${t('from')} ` : ''}${money({currency:totals.currency,amountMinor:totals.subtotalMinor})}`;
    subtotal.textContent = totals.unpriced ? `${amount} ${t('plusQuote')}` : amount;
    total.textContent = `${amount} ${t('plusTaxes')}`;
  };
  const updateDialogMeta = opt => {
    $('mp-dialog-meta').replaceChildren(`${t(activeService.source === 'stitch_reference' ? 'reference' : 'details')}: `, priceView(opt, activeService));
  };
  function renderOptionChoices(service, selectedId) {
    const fieldset = $('mp-option-choices');
    if (!fieldset) return;
    fieldset.replaceChildren();
    const legend = el('legend', t('chooseOption'));
    legend.setAttribute('data-i18n', 'mp.chooseOption');
    fieldset.append(legend);
    const options = service.options || [];
    for (const opt of options) {
      const label = el('label', '', 'mp-option-choice');
      const radio = document.createElement('input');
      radio.type = 'radio'; radio.name = 'mp-selected-option'; radio.value = opt.id;
      radio.checked = opt.id === selectedId; radio.required = true;
      radio.addEventListener('change', () => {
        if (radio.checked) updateDialogMeta(opt);
      });
      const info = el('div', '', 'mp-option-info');
      const name = el('span', opt[lang()]?.name || opt.translations?.[lang()]?.name || opt.id, 'mp-option-name');
      const meta = el('span', '', 'mp-option-meta'); meta.append(priceView(opt, service));
      info.append(name, meta);
      label.append(radio, info);
      fieldset.append(label);
    }
  }
  function openOptions(service, index = null) {
    if (loadState !== 'ready' || !data.services.some(row => row.id === service.id && row.revisionId === service.revisionId)) return;
    activeService = service; editing = index;
    $('mp-dialog-title').textContent = service[lang()].title;
    $('mp-dialog-desc').textContent = service[lang()].description;
    const selectedOptionId = index !== null ? cart[index].optionId : service.options[0]?.id;
    renderOptionChoices(service, selectedOptionId);
    const chosenOption = service.options?.find(o => o.id === selectedOptionId) || service.options?.[0] || service;
    updateDialogMeta(chosenOption);
    $('mp-option-date').value = index === null ? $('mp-date').value : cart[index].date;
    $('mp-option-travelers').value = index === null ? $('mp-travelers').value : cart[index].travelers;
    $('mp-options').querySelector('[type="submit"]').textContent = t(index === null ? 'add' : 'save');
    $('mp-dialog').showModal();
  }
  function renderCategories() {
    $('mp-category').replaceChildren();
    $('mp-filters').replaceChildren();
    for (const id of ['all', ...data.categories.map(row => row.id)]) {
      const label = id === 'all' ? t('all') : categoryName(id);
      const option = el('option',label); option.value = id; $('mp-category').append(option);
      const filter = button(label, () => {
        activeCategory = id; $('mp-category').value = id; renderCards();
        $('mp-filters').querySelector('[aria-pressed="true"]')?.focus();
      }, 'mp-chip');
      filter.setAttribute('aria-pressed',String(activeCategory === id)); $('mp-filters').append(filter);
    }
    $('mp-category').value = activeCategory;
  }
  function renderCards() {
    $('mp-cards').replaceChildren(); renderCategories();
    $('mp-cards').setAttribute('aria-busy',String(loadState === 'loading'));
    if (loadState === 'loading') { $('mp-results').textContent = t('loading'); return; }
    if (loadState === 'error') {
      $('mp-results').textContent = t('loadError');
      $('mp-cards').append(button(t('retry'),refreshCatalog)); return;
    }
    const query = $('mp-query').value.trim().toLocaleLowerCase(lang());
    const services = data.services.filter(service => (activeCategory === 'all' || service.category === activeCategory) && `${service[lang()].title} ${service[lang()].description}`.toLocaleLowerCase(lang()).includes(query));
    for (const service of services) {
      const card = el('article','','mp-service mp-panel'), media = el('div','','mp-service-media');
      const image = el('img'); image.src = service.image; image.alt = service.alt[lang()]; image.loading = 'lazy'; image.width = 640; image.height = 360;
      media.append(image,el('span',categoryName(service.category),'mp-badge'));
      const content = el('div','','mp-service-content');
      const modality = `${t(service.experienceType === 'private' ? 'privateType' : service.experienceType || 'unspecified')} · ${t(service.venue || 'unspecified')}`;
      content.append(el('h3',service[lang()].title),el('p',service[lang()].description),el('p',`${durationText(service)} · ${modality}`,'mp-meta'));
      if (service.source === 'stitch_reference') content.append(el('small',t('reference'),'mp-reference'));
      const price = el('p','','mp-price'); price.append(cardPrice(service)); content.append(price);
      const actions = el('div','','mp-actions');
      actions.append(button(t('details'),() => openOptions(service)),button(t('options'),() => openOptions(service),'mp-button'));
      content.append(actions); card.append(media,content); $('mp-cards').append(card);
    }
    $('mp-results').textContent = services.length ? `${services.length} ${t('results')}` : t(data.services.length ? 'noResults' : 'emptyCatalog');
  }
  function renderCart() {
    try { storage?.setItem(CART_KEY, JSON.stringify(cart)); } catch { /* private mode or full storage: keep the in-memory cart */ }
    updateRequestButton();
    $('mp-count').textContent = String(cart.length); $('mp-cart-items').replaceChildren();
    if (!cart.length) $('mp-cart-items').append(el('p',t('empty')));
    const totals = cartTotals(cart,catalog); renderSummary(totals);
    cart.forEach((item,index) => {
      const availability = cartAvailability(item,catalog);
      const service = data.services.find(row => row.id === item.id);
      const row = el('div','','mp-cart-item'), content = el('div');
      if (service) { const image = el('img'); image.src = service.image; image.alt = ''; image.width = 64; image.height = 64; row.append(image); }
      const title = service?.[lang()].title || item.id;
      content.append(el('h3',title));
      const option = service?.options?.find(row => row.id === item.optionId);
      const optionName = option ? (option[lang()]?.name || option.translations?.[lang()]?.name || '') : '';
      if (optionName) content.append(el('p', optionName, 'mp-cart-option'));
      if (availability === 'available') content.append(el('p',`${item.date ? new Intl.DateTimeFormat(lang(),{dateStyle:'medium',timeZone:'UTC'}).format(new Date(`${item.date}T12:00:00Z`)) : t('noDate')} · ${item.travelers} ${t('travelers')}`));
      else content.append(el('p',t(availability),'mp-reference'));
      const line = totals.lines[index];
      if (line.status === 'priced') {
        const unit = money({currency:line.currency,amountMinor:line.unitMinor});
        const amount = `${line.kind === 'from' ? `${t('from')} ` : ''}${line.quantity > 1 ? `${unit} × ${line.quantity} = ` : ''}${money({currency:line.currency,amountMinor:line.totalMinor})}`;
        content.append(el('p',amount,'mp-cart-amount'));
      } else if (line.status === 'quote' && availability === 'available') content.append(el('p',t('quote'),'mp-cart-amount'));
      const actions = el('div','','mp-actions');
      if (service && ['available','changed'].includes(availability)) {
        const edit = button(t('edit'),() => openOptions(service,index),'mp-text-button');
        edit.setAttribute('aria-label',`${t('edit')}: ${title}`); actions.append(edit);
      }
      const remove = button(t('remove'),() => { cart.splice(index,1); renderCart(); $('mp-cart-title').focus(); },'mp-text-button');
      remove.setAttribute('aria-label',`${t('remove')}: ${title}`); actions.append(remove);
      content.append(actions); row.append(content); $('mp-cart-items').append(row);
    });
  }
  async function refreshCatalog() {
    loadState = 'loading'; catalog = null; data = {services:[],categories:[]}; renderCards(); renderCart();
    const result = await loadCatalog(adapter,expectedSource);
    loadState = result.status; catalog = result.catalog;
    data = catalog ? {categories:catalog.categories,services:catalog.services.map(service => toMarketplaceCard(service,apiBase))} : {services:[],categories:[]};
    if (!data.categories.some(row => row.id === activeCategory)) activeCategory = 'all';
    renderCards(); renderCart();
  }
  $('mp-cart-title').tabIndex = -1;
  $('mp-search').addEventListener('submit',event => { event.preventDefault(); activeCategory = $('mp-category').value; renderCards(); location.hash = 'experiences'; });
  $('mp-close').addEventListener('click',() => $('mp-dialog').close());
  $('mp-options').addEventListener('submit',event => {
    event.preventDefault();
    if (!activeService || !$('mp-options').reportValidity()) return;
    const selectedRadio = $('mp-option-choices')?.querySelector('input[name="mp-selected-option"]:checked');
    const optionId = selectedRadio ? selectedRadio.value : activeService.options[0]?.id;
    const item = {id:activeService.id,revisionId:activeService.revisionId,optionId,date:$('mp-option-date').value,travelers:Number($('mp-option-travelers').value)};
    if (cartAvailability(item,catalog) !== 'available') { $('mp-dialog').close(); $('mp-results').textContent = t('changed'); return; }
    if (editing === null) cart.push(item); else cart[editing] = item;
    $('mp-dialog').close(); renderCart(); if (editing !== null) $('mp-cart-title').focus();
  });
  document.addEventListener('kuwago:language',event => {
    language = event.detail.lang; renderCards(); renderCart();
    if ($('mp-dialog').open && activeService) {
      $('mp-dialog-title').textContent = activeService[lang()].title;
      $('mp-dialog-desc').textContent = activeService[lang()].description;
      const selectedRadio = $('mp-option-choices')?.querySelector('input[name="mp-selected-option"]:checked');
      const selectedId = selectedRadio ? selectedRadio.value : activeService.options[0]?.id;
      renderOptionChoices(activeService, selectedId);
      const chosenOption = activeService.options?.find(o => o.id === selectedId) || activeService.options?.[0] || activeService;
      updateDialogMeta(chosenOption);
      $('mp-options').querySelector('[type="submit"]').textContent = t(editing === null ? 'add' : 'save');
    }
  });
  // ---- Service request (spec 024): no payment, the cart is sent to Kuwago as a request. ----
  function updateRequestButton() {
    const open = $('mp-request-open'); if (!open) return;
    open.hidden = !requestsEnabled; $('mp-contact-link').classList.toggle('mp-secondary', requestsEnabled);
    $('mp-cart-note').setAttribute('data-i18n', requestsEnabled ? 'mp.cartNoteRequest' : 'mp.cartNote');
    $('mp-cart-note').textContent = t(requestsEnabled ? 'cartNoteRequest' : 'cartNote');
    open.disabled = !(loadState === 'ready' && cart.length && cart.every(item => cartAvailability(item,catalog) === 'available'));
  }
  let properties = null, turnstileToken = '', turnstileWidget = null, sending = false;
  const field = id => $(id);
  const staying = () => document.querySelector('input[name="mp-staying"]:checked')?.value || '';
  function setStatus(key) { const status = $('mp-request-status'); status.textContent = key ? t(key) : ''; status.classList.toggle('mp-error', Boolean(key)); }
  function renderPropertyOptions() {
    const select = field('mp-req-property'); const current = select.value;
    const first = select.options[0]; select.replaceChildren(first); first.textContent = t('propertyChoose');
    for (const property of properties || []) { const option = el('option', property.translations[lang()].name); option.value = property.slug; select.append(option); }
    select.value = current;
  }
  async function loadPropertyList() {
    if (properties) return;
    try {
      const response = await fetch(`${apiBase}/v1/properties`, { credentials:'omit', cache:'no-store', headers:{Accept:'application/json'}, signal:AbortSignal.timeout(5000) });
      if (response.ok) properties = (await response.json()).properties;
    } catch { properties = null; }
    renderPropertyOptions();
  }
  function renderRequestSummary() {
    const box = $('mp-request-summary'); box.replaceChildren();
    const totals = cartTotals(cart,catalog);
    cart.forEach((item,index) => {
      const service = data.services.find(row => row.id === item.id); const option = service?.options?.find(row => row.id === item.optionId);
      const line = totals.lines[index]; const row = el('div');
      const name = `${service?.[lang()].title || item.id}${option ? ` · ${option[lang()]?.name || option.translations?.[lang()]?.name || ''}` : ''}`;
      const amount = line.status === 'priced' ? `${line.kind === 'from' ? `${t('from')} ` : ''}${money({currency:line.currency,amountMinor:line.totalMinor})}` : t('quote');
      row.append(el('span', `${name} (${item.travelers})`), el('span', amount)); box.append(row);
    });
    const total = el('div','','mp-total'); total.append(el('strong', t('total')), el('strong', $('mp-total-value').textContent)); box.append(total);
  }
  function syncStayMode() {
    const mode = staying();
    $('mp-staying-fields').hidden = mode !== 'yes'; $('mp-visitor-fields').hidden = mode !== 'no';
    const required = needsAddress(cart,catalog);
    field('mp-req-address').required = required;
    const hint = $('mp-req-address-hint'); hint.setAttribute('data-i18n', required ? 'mp.addressRequired' : 'mp.addressOptional'); hint.textContent = t(required ? 'addressRequired' : 'addressOptional');
  }
  function loadTurnstile() {
    if (window.turnstile) return Promise.resolve(window.turnstile);
    return new Promise((resolve, reject) => {
      let script = document.getElementById('mp-turnstile-script');
      if (!script) { script = document.createElement('script'); script.id = 'mp-turnstile-script'; script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; script.async = true; document.head.append(script); }
      script.addEventListener('load', () => window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')), { once:true });
      script.addEventListener('error', () => reject(new Error('turnstile')), { once:true });
    });
  }
  async function renderTurnstile() {
    try {
      const turnstile = await loadTurnstile();
      if (turnstileWidget !== null) { turnstile.reset(turnstileWidget); turnstileToken = ''; return; }
      turnstileWidget = turnstile.render('#mp-turnstile', { sitekey:turnstileSiteKey, language:lang(), theme:document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        callback:token => { turnstileToken = token; }, 'expired-callback':() => { turnstileToken = ''; }, 'error-callback':() => { turnstileToken = ''; } });
    } catch { setStatus('errServer'); }
  }
  function openRequest() {
    if (!requestsEnabled || $('mp-request-open').disabled) return;
    $('mp-request-form').hidden = false; $('mp-request-done').hidden = true; setStatus('');
    const dates = cart.map(item => item.date).filter(Boolean).sort();
    for (const id of ['mp-req-stay-from','mp-req-from']) if (!field(id).value && dates.length) field(id).value = dates[0];
    for (const id of ['mp-req-stay-to','mp-req-to']) if (!field(id).value && dates.length) field(id).value = dates.at(-1);
    renderRequestSummary(); syncStayMode(); $('mp-request').showModal();
    void loadPropertyList(); void renderTurnstile();
  }
  async function submitRequest(event) {
    event.preventDefault(); if (sending) return;
    const values = { staying:staying(), property:field('mp-req-property').value, stayFrom:field('mp-req-stay-from').value, stayTo:field('mp-req-stay-to').value,
      from:field('mp-req-from').value, to:field('mp-req-to').value, address:field('mp-req-address').value, name:field('mp-req-name').value, email:field('mp-req-email').value,
      phone:field('mp-req-phone').value, notes:field('mp-req-notes').value, website:field('mp-req-website').value, privacy:field('mp-req-privacy').checked };
    const built = buildRequest(values, cart, catalog, { locale:lang(), turnstileToken });
    document.querySelectorAll('#mp-request-form [aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
    if (built.error) {
      setStatus(built.error);
      const target = built.field === 'mp-staying' ? document.querySelector('input[name="mp-staying"]') : built.field && field(built.field);
      if (target) { target.setAttribute('aria-invalid','true'); target.focus?.(); }
      return;
    }
    sending = true; const submit = $('mp-request-submit'); submit.disabled = true; submit.textContent = t('sending'); setStatus('');
    try {
      const response = await fetch(`${requestApi}/v1/service-requests`, { method:'POST', credentials:'omit', cache:'no-store', headers:{'Content-Type':'application/json',Accept:'application/json'}, body:JSON.stringify(built.payload), signal:AbortSignal.timeout(20000) });
      const body = await response.json().catch(() => ({}));
      if (response.status === 201 && typeof body.requestId === 'string') {
        $('mp-request-code').textContent = body.requestId; $('mp-request-form').hidden = true; $('mp-request-done').hidden = false; $('mp-request-done').focus();
        cart.length = 0; renderCart();
        for (const id of ['mp-req-notes','mp-req-website']) field(id).value = '';
        return;
      }
      setStatus(requestErrorKey(response.status, body.error));
      if (response.status === 409 && body.error !== 'privacy_outdated') { $('mp-request').close(); void refreshCatalog(); }
    } catch { setStatus('errServer'); }
    finally { sending = false; submit.disabled = false; submit.textContent = t('requestSend'); if (!$('mp-request-form').hidden) void renderTurnstile(); }
  }
  $('mp-request-open').addEventListener('click', openRequest);
  $('mp-request-close').addEventListener('click', () => $('mp-request').close());
  $('mp-request-done-close').addEventListener('click', () => $('mp-request').close());
  document.querySelectorAll('input[name="mp-staying"]').forEach(radio => radio.addEventListener('change', syncStayMode));
  $('mp-request-form').addEventListener('submit', submitRequest);
  document.addEventListener('kuwago:language', () => {
    updateRequestButton();
    if ($('mp-request').open) { renderPropertyOptions(); renderRequestSummary(); syncStayMode(); }
  });
  void refreshCatalog();
})();
