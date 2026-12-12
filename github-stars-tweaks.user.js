// ==UserScript==
// @name         GitHub Stars Tweaks
// @namespace    https://github.com/
// @version      1.3.1
// @description  GitHub stars page tweaks
// @author       Ckrvxr
// @license      Apache-2.0
// @icon         https://github.githubassets.com/favicons/favicon.svg
// @homepageURL  https://github.com/Ckrvxr/github-stars-tweaks
// @match        https://github.com/*
// @run-at       document-start
// @downloadURL https://update.greasyfork.org/scripts/603172/GitHub%20Stars%20Tweaks.user.js
// @updateURL https://update.greasyfork.org/scripts/603172/GitHub%20Stars%20Tweaks.meta.js
// ==/UserScript==

(() => {
  'use strict';

  const ORIGIN = 'https://github.com';
  const NAME_COLLATOR = new Intl.Collator(undefined, { sensitivity: 'accent' });

  function getRoute(value) {
    let url;
    try {
      url = new URL(value, ORIGIN);
    } catch {
      return null;
    }
    if (url.origin !== ORIGIN) return null;

    const list = url.pathname.match(/^\/stars\/([^/]+)\/lists\/([^/]+)\/?$/);
    if (list) return { owner: list[1], kind: 'list', slug: list[2] };

    const profile = url.pathname.match(/^\/([^/]+)\/?$/);
    if (profile && url.searchParams.get('tab') === 'stars') {
      return { owner: profile[1], kind: 'all', slug: null };
    }
    return null;
  }

  function extractLists(doc, owner) {
    const lists = [];
    const seen = new Set();
    for (const anchor of doc.querySelectorAll('#profile-lists-container a[href]')) {
      const route = getRoute(anchor.getAttribute('href'));
      const name = anchor.querySelector('h3')?.textContent.trim();
      if (!route || route.kind !== 'list' || route.owner.toLowerCase() !== owner.toLowerCase() || !name) continue;
      const href = new URL(anchor.getAttribute('href'), ORIGIN).pathname;
      if (seen.has(href)) continue;
      seen.add(href);
      const countText = anchor.querySelector('.color-fg-muted')?.textContent.trim() || '';
      const count = countText.match(/^[\d,]+/)?.[0] || null;
      lists.push({ name, href, count });
    }
    return lists;
  }

  function revealSelection(container, selected) {
    const bounds = container.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    if (item.left < bounds.left) container.scrollLeft -= bounds.left - item.left;
    else if (item.right > bounds.right) container.scrollLeft += item.right - bounds.right;
  }

  function getProfileElements(doc) {
    const frame = doc.getElementById('user-profile-frame');
    const layout = frame?.closest('.Layout') || null;
    const sidebar = layout?.querySelector(':scope > .Layout-sidebar') || null;
    return { frame, layout, sidebar };
  }

  function buildStarsUrl(owner, filters) {
    const url = new URL(`/${owner}`, ORIGIN);
    url.searchParams.set('tab', 'stars');
    if (filters.query) url.searchParams.set('q', filters.query);
    if (filters.type) url.searchParams.set('type', filters.type);
    if (filters.language) url.searchParams.set('language', filters.language);
    if (filters.sort === 'updated' || filters.sort === 'stars') {
      url.searchParams.set('sort', filters.sort);
      url.searchParams.set('direction', 'desc');
    }
    return url.href;
  }

  function nextPageUrl(doc, route) {
    for (const link of doc.querySelectorAll('.paginate-container a[href]')) {
      const rel = (link.getAttribute('rel') || '').split(/\s+/);
      if (!rel.includes('next') && link.textContent.trim() !== 'Next') continue;
      const url = new URL(link.getAttribute('href'), ORIGIN);
      const next = getRoute(url.href);
      if (next && next.kind === route.kind && next.owner.toLowerCase() === route.owner.toLowerCase() &&
          (next.kind !== 'list' || next.slug === route.slug)) return url.href;
    }
    return null;
  }

  function filterRepositoriesByMembership(repositories, membership) {
    return membership ? repositories.filter(repository => membership.has(repository.key)) : repositories;
  }

  function orderRepositoriesByMembership(repositories, membership) {
    const byKey = new Map(repositories.map(repository => [repository.key, repository]));
    return [...membership].filter(key => byKey.has(key)).map(key => byKey.get(key));
  }

  function sortRepositoriesByName(repositories) {
    return [...repositories].sort((left, right) => {
      const [leftOwner, leftName] = left.key.slice(1).split('/');
      const [rightOwner, rightName] = right.key.slice(1).split('/');
      return NAME_COLLATOR.compare(leftOwner, rightOwner) || NAME_COLLATOR.compare(leftName, rightName);
    });
  }

  function hasRepositoryFilters(filters) {
    return !!(filters.query || filters.type || filters.language);
  }

  function getRepositoryLoadPlan(route, filters) {
    if (filters.sort === 'name') return 'name';
    const hasFilters = hasRepositoryFilters(filters);
    if (route.kind !== 'list') return 'search';
    if (filters.sort !== 'default') return 'search-list';
    return hasFilters ? 'filtered-list-order' : 'native-list';
  }

  const DAY = 86400000;
  const GREEN_AFTER_DAYS = 30;
  const YELLOW_AFTER_DAYS = 180;
  const RED_AFTER_DAYS = 365;

  // Position on a green -> yellow -> red ramp: 0 up to a month, 0.5 at half a
  // year, 1 at a year. Logarithmic, so weeks, months and quarters are evenly
  // spaced the way people read "how long ago".
  function ageRatio(days) {
    if (!(days > GREEN_AFTER_DAYS)) return 0;
    if (days >= RED_AFTER_DAYS) return 1;
    return days <= YELLOW_AFTER_DAYS ?
      0.5 * Math.log(days / GREEN_AFTER_DAYS) / Math.log(YELLOW_AFTER_DAYS / GREEN_AFTER_DAYS) :
      0.5 + 0.5 * Math.log(days / YELLOW_AFTER_DAYS) / Math.log(RED_AFTER_DAYS / YELLOW_AFTER_DAYS);
  }

  if (typeof module === 'object' && module.exports && typeof window === 'undefined') {
    module.exports = { getRoute, extractLists, revealSelection, getProfileElements,
      buildStarsUrl, nextPageUrl, filterRepositoriesByMembership, orderRepositoriesByMembership,
      sortRepositoriesByName, getRepositoryLoadPlan, ageRatio };
    return;
  }

  const STYLE = `
    html.gst-pending main .Layout { visibility: hidden !important; }
    body.gst-active main .gst-container { max-width: 1200px !important; margin-inline: auto !important; }
    body.gst-active main .gst-layout {
      display: grid !important;
      grid-template-columns: 224px minmax(0, 1fr) !important;
      gap: 24px !important;
      align-items: start;
      padding-block: 24px 32px;
    }
    body.gst-active main .gst-layout > .Layout-sidebar,
    body.gst-active main .gst-layout > .Layout-main { width: auto !important; min-width: 0; margin: 0 !important; }
    body.gst-active main .gst-layout > .Layout-sidebar { align-self: stretch; }
    body.gst-active main .gst-layout > .Layout-sidebar > :not(#gst-navigation) { display: none !important; }
    #gst-navigation {
      position: sticky;
      top: 64px;
      z-index: 90;
      max-height: calc(100vh - 80px);
      overflow: auto;
      padding: 4px 0 16px;
      color: var(--fgColor-default, var(--color-fg-default, #1f2328));
      font-size: 14px;
    }
    #gst-navigation:has(#gst-manage-menu[open]) { overflow: visible !important; }
    #gst-navigation .gst-section { display: flex; align-items: center; justify-content: space-between; margin: 18px 8px 7px; color: var(--fgColor-muted, var(--color-fg-muted, #656d76)); font-size: 12px; font-weight: 600; }
    #gst-manage-menu { position: relative; display: inline-block; }
    #gst-manage-menu summary { list-style: none; }
    #gst-manage-menu summary::-webkit-details-marker { display: none; }
    #gst-manage { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: inherit; cursor: pointer; font-size: 20px; line-height: 1; user-select: none; }
    #gst-manage:hover, #gst-manage-menu[open] > #gst-manage { background: var(--bgColor-neutral-muted, var(--color-neutral-muted, #eaeef2)); color: var(--fgColor-default, var(--color-fg-default, #1f2328)); }
    .gst-menu-dropdown {
      position: absolute;
      top: calc(100% + 4px);
      right: 0;
      z-index: 100;
      width: max-content;
      min-width: 180px;
      padding: 8px 0;
      background-color: var(--bgColor-default, var(--color-canvas-default, #fff));
      border: 1px solid var(--borderColor-muted, var(--color-border-muted, #d0d7de));
      border-radius: 12px;
      box-shadow: var(--shadow-floating-large, 0 8px 24px rgba(140, 149, 159, 0.2));
    }
    .gst-menu-item {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      box-sizing: border-box;
      padding: 6px 16px;
      font-size: 14px;
      line-height: 20px;
      font-weight: 400;
      color: var(--fgColor-default, var(--color-fg-default, #1f2328));
      text-align: left;
      text-decoration: none;
      background: transparent;
      border: 0;
      border-radius: 0;
      cursor: pointer;
      white-space: nowrap;
    }
    .gst-menu-item:hover:not(:disabled) {
      background-color: var(--bgColor-neutral-muted, var(--color-neutral-muted, #eaeef2));
      color: var(--fgColor-default, var(--color-fg-default, #1f2328));
    }
    .gst-menu-item:focus {
      outline: none;
      background-color: var(--bgColor-neutral-muted, var(--color-neutral-muted, #eaeef2));
    }
    .gst-menu-item:disabled {
      color: var(--fgColor-muted, var(--color-fg-muted, #8c959f));
      cursor: not-allowed;
      background: transparent !important;
    }
    .gst-menu-item .octicon {
      flex-shrink: 0;
      color: var(--fgColor-muted, var(--color-fg-muted, #656d76));
      fill: currentColor;
    }
    .gst-menu-item:disabled .octicon {
      color: var(--fgColor-muted, var(--color-fg-muted, #8c959f));
      opacity: 0.6;
    }
    .gst-menu-item--danger:not(:disabled) {
      color: var(--fgColor-danger, var(--color-danger-fg, #cf222e));
    }
    .gst-menu-item--danger:not(:disabled) .octicon {
      color: var(--fgColor-danger, var(--color-danger-fg, #cf222e));
    }
    .gst-menu-item--danger:hover:not(:disabled) {
      background-color: var(--bgColor-danger-muted, rgba(255, 129, 130, 0.15));
    }
    .gst-menu-divider {
      height: 1px;
      margin: 8px 0;
      background-color: var(--borderColor-muted, var(--color-border-muted, #d0d7de));
    }
    #gst-navigation .gst-link {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 10px;
      min-height: 34px;
      padding: 7px 8px;
      border-radius: 6px;
      color: inherit;
      line-height: 20px;
      text-decoration: none;
    }
    #gst-navigation .gst-link:hover { background: var(--bgColor-neutral-muted, var(--color-neutral-muted, #f3f4f6)); }
    #gst-navigation .gst-link[aria-current="page"] {
      background: var(--bgColor-neutral-muted, var(--color-neutral-muted, #eaeef2));
      font-weight: 600;
    }
    #gst-navigation .gst-name { min-width: 0; overflow-wrap: anywhere; }
    #gst-navigation .gst-count { flex: none; color: var(--fgColor-muted, var(--color-fg-muted, #656d76)); font-size: 12px; font-variant-numeric: tabular-nums; font-weight: 400; }
    #gst-navigation .gst-message { margin: 6px 8px; color: var(--fgColor-muted, var(--color-fg-muted, #656d76)); font-size: 12px; }
    #gst-navigation .gst-retry { padding: 0; border: 0; background: none; color: var(--fgColor-accent, var(--color-accent-fg, #0969da)); cursor: pointer; font: inherit; text-decoration: underline; }
    body.gst-active #profile-lists-container { display: none; }
    body.gst-active #user-profile-frame.gst-overview > div:not(#gst-toolbar) > .tmp-my-3:first-child,
    body.gst-active #user-profile-frame.gst-overview > div:not(#gst-toolbar) > .d-flex.flex-column,
    body.gst-active #user-profile-frame.gst-list > div:not(#gst-toolbar) > a:first-child,
    body.gst-active #user-profile-frame.gst-list button[data-show-dialog-id^="edit-list-dialog-"],
    body.gst-active #user-starred-repos :is(.col-lg-9, .col-lg-12) > .position-relative,
    body.gst-active #user-starred-repos :is(.col-lg-9, .col-lg-12) > .TableObject { display: none !important; }
    body.gst-active #user-profile-frame.gst-list > div:not(#gst-toolbar) { display: flow-root; }
    body.gst-active #user-profile-frame.gst-list > div:not(#gst-toolbar) > .tmp-my-3 { margin-block: 0 !important; }
    body.gst-active #user-profile-frame.gst-list > div:not(#gst-toolbar) > .tmp-my-3 > div:first-child { margin-bottom: 0 !important; }
    body.gst-active #user-starred-repos > .d-lg-flex { display: block !important; margin-top: 20px !important; }
    body.gst-active #user-starred-repos > .d-lg-flex > :is(.col-lg-9, .col-lg-12) { width: 100% !important; max-width: none !important; }
    body.gst-active #user-starred-repos > .d-lg-flex > .col-lg-3 { display: none !important; }
    body.gst-active .gst-repository-grid {
      display: grid !important;
      --gst-card-min-width: 350px;
      --gst-card-gap: 12px;
      --gst-green: var(--fgColor-success, var(--color-success-fg, #1a7f37));
      --gst-yellow: var(--fgColor-severe, var(--color-severe-fg, #bc4c00));
      --gst-red: var(--fgColor-danger, var(--color-danger-fg, #cf222e));
      grid-template-columns: repeat(auto-fit, minmax(min(100%, max(var(--gst-card-min-width), calc((100% - var(--gst-card-gap)) / 2))), 1fr));
      gap: var(--gst-card-gap);
      border-top: 0 !important;
      margin-top: 16px !important;
    }
    body.gst-active .gst-repository-grid#user-list-repositories { margin-top: 6px !important; }
    body.gst-active .gst-repository-grid > :not(.col-12) { grid-column: 1 / -1; }
    body.gst-active .gst-repository-grid.gst-masonry {
      grid-auto-rows: 4px;
      grid-auto-flow: row dense;
      row-gap: 0;
    }
    body.gst-active .gst-repository-grid.gst-masonry > * {
      align-self: start;
      grid-row-end: span var(--gst-grid-span, 1);
    }
    body.gst-active .gst-repository-grid.gst-masonry > .col-12 {
      grid-column: var(--gst-grid-column, auto);
    }
    body.gst-active .gst-repository-grid > .col-12 {
      display: grid !important;
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-areas: 'name actions' 'description description' 'meta meta';
      align-content: start;
      align-items: start;
      align-self: start;
      gap: 8px 10px;
      min-width: 0;
      width: auto !important;
      padding: 12px !important;
      border: 1px solid var(--borderColor-default, var(--color-border-default, #d1d9e0)) !important;
      border-radius: 6px;
      background: var(--bgColor-default, var(--color-canvas-default, #fff));
    }
    body.gst-active .gst-repository-grid > .col-12 > .d-inline-block { grid-area: name; min-width: 0; margin: 0 !important; }
    body.gst-active .gst-repository-grid > .col-12 :is(h2, h3) { margin: 0; font-size: 14px !important; line-height: 1.45; overflow-wrap: anywhere; }
    body.gst-active .gst-repository-grid > .col-12 > .float-right { grid-area: actions; float: none !important; }
    body.gst-active .gst-repository-grid > .col-12 > .float-right > a[href^="/sponsors/"] { display: none !important; }
    body.gst-active .gst-repository-grid > .col-12 > .py-1 { grid-area: description; min-width: 0; padding: 0 !important; }
    body.gst-active .gst-repository-grid > .col-12 > .py-1 p {
      display: block !important;
      overflow: visible;
      -webkit-line-clamp: unset;
      overflow-wrap: anywhere;
      width: 100% !important;
      max-width: 100%;
      margin: 0 !important;
      padding-right: 0 !important;
    }
    /* The metadata row wraps item by item; the updated time is pushed to the
       card's right edge so a wrapped row never ends in a lone fragment. */
    body.gst-active .gst-repository-grid > .col-12 > .f6 {
      display: flex !important;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 2px 12px;
      grid-area: meta;
      margin: 0 !important;
      font-size: 12px;
      line-height: 1.6;
    }
    body.gst-active .gst-repository-grid > .col-12 > .f6 > * { margin-right: 0 !important; }
    body.gst-active .gst-repository-grid > .col-12 > .f6 .octicon {
      margin-right: 2px;
      vertical-align: text-bottom;
    }
    body.gst-active .gst-repository-grid > .col-12 > .f6 > :is(:has(relative-time), relative-time) {
      margin-left: auto !important;
      white-space: nowrap;
    }
    body.gst-active .gst-repository-grid > .col-12 > .f6 .gst-updated {
      color: var(--gst-age-from, inherit);
      color: color-mix(in oklch, var(--gst-age-from) calc((1 - var(--gst-age, 0)) * 100%), var(--gst-age-to));
    }
    body.gst-active .gst-repository-grid > .paginate-container { margin: 8px 0 0; }
    #gst-toolbar { margin: 0 0 14px; }
    #gst-heading { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 12px; margin-bottom: 14px; }
    #gst-toolbar h1 { margin: 0; font-size: 24px !important; line-height: 1.25; }
    #gst-filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    #gst-query { flex: 1 1 140px; min-width: 140px; }
    #gst-filters .gst-filter-menu { position: relative; }
    #gst-filters .gst-filter-menu .SelectMenu-item { width: 100%; text-align: left; }
    #gst-results-status { margin: 0; color: var(--fgColor-muted, var(--color-fg-muted, #656d76)); font-size: 14px; }
    #gst-results-status svg { display: none !important; }
    #gst-results-status:empty { display: none; }
    user-list-menu dialog[data-gst-positioning] { opacity: 0 !important; }
    .gst-stream { grid-column: 1 / -1; display: flex; justify-content: center; gap: 8px; align-items: center; min-height: 24px; margin-top: 8px; color: var(--fgColor-muted, var(--color-fg-muted, #656d76)); font-size: 12px; }
    .gst-empty { grid-column: 1 / -1; margin: 12px 0; color: var(--fgColor-muted, var(--color-fg-muted, #656d76)); }
    @media (max-width: 767px) {
      body.gst-active main .gst-layout { display: block !important; }
      #gst-navigation { position: static; max-height: none; margin-bottom: 18px; padding: 0; overflow: visible; }
      #gst-navigation .gst-links { display: flex; gap: 4px; overflow-x: auto; padding-bottom: 5px; }
      #gst-navigation .gst-link { flex: none; white-space: nowrap; }
      #gst-navigation .gst-section { align-self: center; flex: none; gap: 6px; margin: 0 4px 0 12px; }
      #gst-filters { align-items: stretch; }
      #gst-query { flex-basis: calc(100% - 100px); }
      #gst-navigation .gst-name { overflow-wrap: normal; }
    }
    @media (max-width: 400px) {
      body.gst-active .gst-repository-grid > .col-12 {
        grid-template-columns: minmax(0, 1fr);
        grid-template-areas: 'name' 'description' 'meta' 'actions';
      }
      body.gst-active .gst-repository-grid > .col-12 > .float-right { justify-self: end; }
    }
  `;

  function addStyle() {
    if (document.getElementById('gst-style')) return;
    const style = document.createElement('style');
    style.id = 'gst-style';
    style.textContent = STYLE;
    (document.head || document.documentElement).append(style);
  }

  function makeLink(label, href, count) {
    const link = document.createElement('a');
    link.className = 'gst-link';
    link.href = href;
    link.dataset.turboFrame = 'user-profile-frame';
    link.dataset.turboAction = 'advance';
    const name = document.createElement('span');
    name.className = 'gst-name';
    name.textContent = label;
    link.append(name);
    if (count !== null) {
      const number = document.createElement('span');
      number.className = 'gst-count';
      number.textContent = count;
      link.setAttribute('aria-label', `${label}, ${count} repositories`);
      link.append(number);
    }
    return link;
  }

  function updateSelection(nav, route) {
    for (const link of nav.querySelectorAll('.gst-link')) {
      const destination = getRoute(link.href);
      const selected = destination && destination.kind === route.kind &&
        (route.kind === 'all' || destination.slug === route.slug);
      if (selected) {
        link.setAttribute('aria-current', 'page');
        revealSelection(link.parentElement, link);
      } else link.removeAttribute('aria-current');
    }
  }

  function makeButton(label, id, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn';
    button.textContent = label;
    if (id) button.id = id;
    button.addEventListener('click', action);
    return button;
  }

  function showLists(nav, route, lists) {
    const current = getRoute(location.href);
    if (!nav.isConnected || !current || current.owner.toLowerCase() !== route.owner.toLowerCase()) return;
    renderNavigation(nav, current, lists, null);
  }

  function prepareCreateDialog(doc, route) {
    if (document.querySelector('meta[name="user-login"]')?.content.toLowerCase() !== route.owner.toLowerCase()) return;
    const trigger = [...doc.querySelectorAll('#user-profile-frame button[data-show-dialog-id]')]
      .find(button => button.textContent.trim() === 'Create list');
    const dialog = trigger && doc.getElementById(trigger.dataset.showDialogId);
    const helper = dialog?.closest('dialog-helper');
    if (!helper) return;
    document.getElementById('gst-native-create')?.remove();
    const element = doc === document ? helper : document.importNode(helper, true);
    element.id = 'gst-native-create';
    document.body.append(element);
  }

  function createManageMenu(route) {
    const details = document.createElement('details');
    details.id = 'gst-manage-menu';
    details.className = 'details-reset details-overlay position-relative';

    const summary = document.createElement('summary');
    summary.id = 'gst-manage';
    summary.setAttribute('aria-label', 'Manage lists');
    summary.setAttribute('aria-haspopup', 'menu');
    summary.setAttribute('role', 'button');
    summary.textContent = '⋯';

    const menu = document.createElement('div');
    menu.className = 'gst-menu-dropdown';
    menu.setAttribute('role', 'menu');

    const makeMenuItem = (id, label, iconSvg, isDanger, getTarget) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = id;
      button.className = `gst-menu-item${isDanger ? ' gst-menu-item--danger' : ''}`;
      button.setAttribute('role', 'menuitem');
      button.innerHTML = `${iconSvg}<span>${label}</span>`;
      button.addEventListener('click', () => {
        details.open = false;
        const target = document.querySelector(getTarget());
        if (target) target.showModal();
      });
      return button;
    };

    const createIcon = '<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" class="octicon octicon-plus"><path d="M7.75 2a.75.75 0 0 1 .75.75V7h4.25a.75.75 0 0 1 0 1.5H8.5v4.25a.75.75 0 0 1-1.5 0V8.5H2.75a.75.75 0 0 1 0-1.5H7V2.75A.75.75 0 0 1 7.75 2Z"></path></svg>';
    const editIcon = '<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" class="octicon octicon-pencil"><path d="M11.013 1.427a1.75 1.75 0 0 1 2.474 0l1.086 1.086a1.75 1.75 0 0 1 0 2.474l-8.61 8.61c-.21.21-.47.364-.756.445l-3.251.93a.75.75 0 0 1-.927-.928l.929-3.25c.081-.286.235-.547.445-.758l8.61-8.61Zm1.414 1.06a.25.25 0 0 0-.354 0L10.811 3.75l1.439 1.44 1.263-1.263a.25.25 0 0 0 0-.354l-1.086-1.086ZM11.189 6.25 9.75 4.81 3.286 11.273l-.548 1.92 1.92-.549L11.189 6.25Z"></path></svg>';
    const deleteIcon = '<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" class="octicon octicon-trash"><path d="M11 1.75V3h2.25a.75.75 0 0 1 0 1.5H2.75a.75.75 0 0 1 0-1.5H5V1.75C5 .784 5.784 0 6.75 0h2.5C10.216 0 11 .784 11 1.75ZM4.496 6.675l.66 6.6a.25.25 0 0 0 .249.225h5.19a.25.25 0 0 0 .249-.225l.66-6.6a.75.75 0 0 1 1.492.149l-.66 6.6A1.75 1.75 0 0 1 10.595 15h-5.19a1.75 1.75 0 0 1-1.741-1.576l-.66-6.6a.75.75 0 1 1 1.492-.149ZM6.5 1.75V3h3V1.75a.25.25 0 0 0-.25-.25h-2.5a.25.25 0 0 0-.25.25Z"></path></svg>';

    const createItem = makeMenuItem('gst-manage-create', 'Create list', createIcon, false, () => '#gst-native-create dialog');
    const editItem = makeMenuItem('gst-manage-edit', 'Edit current list', editIcon, false, () => 'dialog[id^="edit-list-dialog-"]');
    const deleteItem = makeMenuItem('gst-manage-delete', 'Delete current list', deleteIcon, true, () => 'dialog[id^="delete-list-dialog-"]');

    const divider = document.createElement('div');
    divider.className = 'gst-menu-divider';
    divider.setAttribute('role', 'separator');

    menu.append(createItem, divider, editItem, deleteItem);

    const updateState = () => {
      const currentRoute = getRoute(location.href) || route;
      const own = document.querySelector('meta[name="user-login"]')?.content.toLowerCase() === currentRoute.owner.toLowerCase();
      createItem.disabled = !own || !document.querySelector('#gst-native-create dialog');
      editItem.disabled = !own || currentRoute.kind !== 'list' || !document.querySelector('dialog[id^="edit-list-dialog-"]');
      deleteItem.disabled = !own || currentRoute.kind !== 'list' || !document.querySelector('dialog[id^="delete-list-dialog-"]');
      if (currentRoute.kind === 'all') {
        editItem.title = 'Select a list to edit it';
        deleteItem.title = 'Select a list to delete it';
      } else {
        editItem.removeAttribute('title');
        deleteItem.removeAttribute('title');
      }
    };

    updateState();
    details.addEventListener('toggle', () => {
      if (details.open) updateState();
    });
    summary.addEventListener('click', updateState);

    details.append(summary, menu);
    return details;
  }

  function renderNavigation(nav, route, lists, status) {
    const links = document.createElement('div');
    links.className = 'gst-links';
    links.append(makeLink('All repositories', `/${route.owner}?tab=stars`, null));
    const section = document.createElement('div');
    section.className = 'gst-section';
    const sectionLabel = document.createElement('span');
    sectionLabel.textContent = 'Lists';
    section.append(sectionLabel, createManageMenu(route));
    links.append(section);
    for (const list of lists) links.append(makeLink(list.name, list.href, list.count));
    if (status) {
      const message = document.createElement('p');
      message.className = 'gst-message';
      message.textContent = status === 'loading' ? 'Loading lists…' : 'Could not load lists. ';
      if (status === 'error') {
        const retry = document.createElement('button');
        retry.className = 'gst-retry';
        retry.type = 'button';
        retry.textContent = 'Retry';
        retry.addEventListener('click', () => loadLists(nav, route));
        message.append(retry);
      }
      links.append(message);
    } else if (!lists.length) {
      const message = document.createElement('p');
      message.className = 'gst-message';
      message.textContent = 'No lists yet';
      links.append(message);
    }
    nav.__gstLists = lists;
    nav.replaceChildren(links);
    updateSelection(nav, route);
  }

  async function loadLists(nav, route) {
    renderNavigation(nav, route, [], 'loading');
    try {
      const response = await fetch(`/${route.owner}?tab=stars`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Failed to load lists');
      const html = await response.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const current = getRoute(location.href);
      if (!nav.isConnected || !current || current.owner.toLowerCase() !== route.owner.toLowerCase()) return;
      prepareCreateDialog(doc, route);
      populateLanguages(doc);
      showLists(nav, current, extractLists(doc, route.owner));
    } catch {
      if (nav.isConnected) renderNavigation(nav, getRoute(location.href) || route, [], 'error');
    }
  }

  let activeSearch = null;
  let activeRequestGate = null;
  let pausedMenuGate = null;
  let pausedMenuDialog = null;
  const replayedMenuButtons = new WeakSet();
  const pendingMenuButtons = new WeakSet();
  const languagesByOwner = new Map();

  function populateLanguages(doc) {
    const select = document.getElementById('gst-language');
    const route = getRoute(location.href);
    if (!select || !route) return;
    const owner = route.owner.toLowerCase();
    const found = new Map();
    for (const link of doc.querySelectorAll('#stars-language-filter-menu-list a[href*="language="]')) {
      const url = new URL(link.getAttribute('href'), ORIGIN);
      const language = url.searchParams.get('language');
      const label = link.textContent.trim();
      if (language && label) found.set(language.toLowerCase(), { language, label });
    }
    if (found.size) languagesByOwner.set(owner, [...found.values()]);
    const seen = new Set([...select.options].map(option => option.value.toLowerCase()));
    const languages = languagesByOwner.get(owner) || [];
    for (const { language, label } of [...languages].sort((a, b) => a.label.localeCompare(b.label))) {
      if (!seen.has(language.toLowerCase())) select.add(new Option(label, language));
    }
    select.__gstRender?.();
  }

  function repositoryKey(card) {
    const link = card.querySelector('.d-inline-block h2 a[href], .d-inline-block h3 a[href]');
    if (!link) return null;
    return new URL(link.getAttribute('href'), ORIGIN).pathname.replace(/\/$/, '').toLowerCase();
  }

  async function fetchRepositoryPage(url, route, signal) {
    const response = await fetch(url, { credentials: 'same-origin', signal });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const root = route.kind === 'list' ? doc.querySelector('#user-list-repositories') :
      doc.querySelector('#user-starred-repos > .d-lg-flex > :is(.col-lg-9, .col-lg-12)');
    if (!root) throw new Error('GitHub repository list was not found');
    const pageNonce = document.querySelector('meta[name="fetch-nonce"]')?.content;
    const repositories = [...root.querySelectorAll(':scope > .col-12')].map(card => {
      if (pageNonce) {
        for (const fragment of card.querySelectorAll('include-fragment[data-nonce]')) {
          fragment.setAttribute('data-nonce', pageNonce);
        }
      }
      return { key: repositoryKey(card), card };
    }).filter(repository => repository.key);
    const countNode = route.kind === 'all' ? doc.querySelector('#user-starred-repos .TableObject-item--primary') :
      [...doc.querySelectorAll('#user-profile-frame > div > .tmp-my-3 > .color-fg-muted')]
        .find(element => element.querySelector('.octicon-repo') || /\b[\d,]+\s+repositor(?:y|ies)\b/i.test(element.textContent));
    const countText = countNode?.textContent.trim().replace(/\s+/g, ' ');
    return { repositories, next: nextPageUrl(root, route), countText: /^[\d,]+\b/.test(countText || '') ? countText : null };
  }

  async function collectRepositories(start, route, signal) {
    const results = [];
    const visited = new Set();
    let url = start;
    while (url) {
      if (visited.has(url)) throw new Error('GitHub returned a repeated page');
      visited.add(url);
      const page = await fetchRepositoryPage(url, route, signal);
      results.push(...page.repositories);
      url = page.next;
    }
    return results;
  }

  // Group the whole "Updated <time>" phrase so it stays on one line and tints as
  // a unit. GitHub renders the label as a bare text node, so it is moved into a
  // wrapper next to its relative-time element.
  function joinUpdatedTime(root) {
    for (const meta of root.querySelectorAll(':scope > .col-12 > .f6')) {
      if (meta.querySelector(':scope > .gst-updated')) continue;
      const holder = meta.querySelector(':scope > *:has(relative-time)');
      if (holder) {
        holder.classList.add('gst-updated');
        continue;
      }
      for (const node of [...meta.childNodes]) {
        if (node.nodeType !== 3 || !/^\s*Updated\s*$/.test(node.nodeValue)) continue;
        const time = node.nextSibling;
        if (time?.nodeName !== 'RELATIVE-TIME') continue;
        const group = document.createElement('span');
        group.className = 'gst-updated';
        meta.insertBefore(group, node);
        group.append(node, time);
        break;
      }
    }
  }

  // Paint the timestamp on a ramp from GitHub green (fresh) through yellow to
  // red (a year or more). The browser interpolates in OKLCH; this only picks the
  // segment and the position inside it.
  function paintActivity(root, now = Date.now()) {
    for (const card of root.querySelectorAll(':scope > .col-12')) {
      const time = card.querySelector('.f6 relative-time[datetime]');
      if (!time) continue;
      const stamp = Date.parse(time.getAttribute('datetime'));
      if (!Number.isFinite(stamp)) continue;
      const ratio = ageRatio(Math.max(0, now - stamp) / DAY);
      const fresh = ratio <= 0.5;
      card.style.setProperty('--gst-age', (fresh ? ratio * 2 : ratio * 2 - 1).toFixed(3));
      card.style.setProperty('--gst-age-from', fresh ? 'var(--gst-green)' : 'var(--gst-yellow)');
      card.style.setProperty('--gst-age-to', fresh ? 'var(--gst-yellow)' : 'var(--gst-red)');
    }
  }

  function decorateCards(root) {
    if (!root) return;
    joinUpdatedTime(root);
    paintActivity(root);
  }

  let activeMasonry = null;

  function installMasonry(root) {
    if (activeMasonry?.root === root) return;
    if (activeMasonry) {
      activeMasonry.resize.disconnect();
      activeMasonry.mutation.disconnect();
      activeMasonry.root.classList.remove('gst-masonry', 'gst-repository-grid');
      activeMasonry = null;
    }
    if (!root) return;
    root.classList.add('gst-repository-grid');
    // Assign cards left to right, then stack each column independently.
    const updateColumns = () => {
      const style = getComputedStyle(root);
      const width = root.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      const minWidth = parseFloat(style.getPropertyValue('--gst-card-min-width')) || 350;
      const gap = parseFloat(style.getPropertyValue('--gst-card-gap'));
      const cards = [...root.children].filter(child => child.classList.contains('col-12'));
      const columns = Math.max(1, Math.min(2, cards.length, Math.floor((width + gap) / (minWidth + gap))));
      cards.forEach((card, index) => card.style.setProperty('--gst-grid-column', String(index % columns + 1)));
    };
    let rootWidth = 0;
    const resize = new ResizeObserver(entries => {
      for (const { target } of entries) {
        if (target === root) {
          if (root.clientWidth !== rootWidth) {
            rootWidth = root.clientWidth;
            updateColumns();
          }
          continue;
        }
        const style = getComputedStyle(target);
        const height = target.getBoundingClientRect().height +
          (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
        // Four-pixel grid tracks leave roughly a 12px gap between cards.
        const span = String(Math.max(1, Math.ceil((height + 12) / 4)));
        if (target.style.getPropertyValue('--gst-grid-span') !== span) target.style.setProperty('--gst-grid-span', span);
      }
    });
    const observeChildren = () => {
      resize.disconnect();
      updateColumns();
      resize.observe(root);
      for (const child of root.children) resize.observe(child);
    };
    const mutation = new MutationObserver(observeChildren);
    activeMasonry = { root, resize, mutation };
    root.classList.add('gst-masonry');
    mutation.observe(root, { childList: true });
    observeChildren();
  }

  let activeStream = null;
  let pageSnapshot = null;
  let classGuard = null;

  function syncActiveClasses(frame) {
    if (!document.body || !frame || !document.getElementById('gst-navigation')) return;
    if (!document.body.classList.contains('gst-active')) document.body.classList.add('gst-active');
    const isList = !!frame.querySelector('#user-list-repositories');
    if (frame.classList.contains('gst-list') !== isList) frame.classList.toggle('gst-list', isList);
    if (frame.classList.contains('gst-overview') !== !isList) frame.classList.toggle('gst-overview', !isList);
  }

  function stopStream() {
    if (!activeStream) return;
    activeStream.controller.abort();
    activeStream.observer.disconnect();
    activeStream.sentinel.remove();
    activeStream = null;
  }

  function stopPageActivity() {
    activeSearch?.abort();
    activeRequestGate?.resumeRequests();
    activeRequestGate = null;
    pausedMenuGate?.resumeRequests();
    pausedMenuGate = null;
    pausedMenuDialog = null;
    stopStream();
    installMasonry(null);
  }

  function startStream(root, hasMore, getNext, onRetry) {
    stopStream();
    const controller = new AbortController();
    const sentinel = document.createElement('div');
    sentinel.className = 'gst-stream';
    sentinel.setAttribute('role', 'status');
    sentinel.setAttribute('aria-live', 'polite');
    root.append(sentinel);
    decorateCards(root);
    let loading = false;
    let failed = false;
    let more = hasMore;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) load();
    }, { rootMargin: '200px 0px' });
    const stream = { root, controller, sentinel, observer };
    activeStream = stream;
    const showEnd = () => { sentinel.textContent = 'All repositories loaded.'; };
    const load = async () => {
      if (!more || loading || failed || activeStream !== stream) return;
      loading = true;
      observer.unobserve(sentinel);
      sentinel.textContent = 'Loading more repositories…';
      try {
        const batch = await getNext(controller.signal);
        if (controller.signal.aborted || !root.isConnected || activeStream !== stream) return;
        for (const card of batch.cards) root.insertBefore(card, sentinel);
        decorateCards(root);
        more = batch.hasMore;
        if (!more) showEnd();
        else {
          sentinel.textContent = '';
          requestAnimationFrame(() => requestAnimationFrame(() => {
            if (activeStream === stream && !controller.signal.aborted) observer.observe(sentinel);
          }));
        }
      } catch {
        if (controller.signal.aborted || activeStream !== stream) return;
        failed = true;
        sentinel.textContent = 'Could not load more repositories.';
        const retry = makeButton('Retry', 'gst-stream-retry', () => stream.retry());
        retry.classList.add('gst-retry');
        sentinel.append(retry);
      } finally {
        loading = false;
      }
    };
    stream.retry = () => {
      if (!failed) return false;
      onRetry?.();
      failed = false;
      load();
      return true;
    };
    if (more) observer.observe(sentinel);
    else showEnd();
  }

  function startNativeStream(root, route) {
    if (activeStream?.root === root) return;
    let next = nextPageUrl(root, route);
    const visited = new Set([location.href]);
    root.querySelector(':scope > .paginate-container')?.remove();
    startStream(root, !!next, async signal => {
      if (visited.has(next)) throw new Error('GitHub returned a repeated page');
      const url = next;
      const page = await fetchRepositoryPage(url, route, signal);
      visited.add(url);
      next = page.next;
      return { cards: page.repositories.map(repository => repository.card), hasMore: !!next };
    });
  }

  const REPOSITORIES_PER_BATCH = 30;

  function formatRepositoryCount(count, qualifier = '') {
    return `${count} ${qualifier}${count === 1 ? 'repository' : 'repositories'}`;
  }

  function renderResults(target, repositories, status, { countText, emptyText }) {
    let index = REPOSITORIES_PER_BATCH;
    const children = repositories.slice(0, REPOSITORIES_PER_BATCH).map(repository => repository.card);
    if (!repositories.length) {
      const empty = document.createElement('p');
      empty.className = 'gst-empty';
      empty.textContent = emptyText;
      children.push(empty);
    }
    target.replaceChildren(...children);
    status.textContent = countText;
    startStream(target, index < repositories.length, async () => {
      const cards = repositories.slice(index, index + REPOSITORIES_PER_BATCH).map(repository => repository.card);
      index += REPOSITORIES_PER_BATCH;
      return { cards, hasMore: index < repositories.length };
    });
  }

  function addOptions(select, values) {
    for (const [value, label] of values) select.add(new Option(label, value));
  }

  function makeFilterMenu(select, label, title, defaultText = null) {
    const details = document.createElement('details');
    details.id = `${select.id}-menu`;
    details.className = 'details-reset details-overlay position-relative gst-filter-menu';
    const summary = document.createElement('summary');
    summary.className = 'btn';
    summary.setAttribute('aria-haspopup', 'true');
    const summaryText = document.createElement('span');
    const caret = document.createElement('span');
    caret.className = 'dropdown-caret';
    summary.append(summaryText, document.createTextNode(' '), caret);
    const menu = document.createElement('details-menu');
    menu.className = 'SelectMenu right-0';
    const modal = document.createElement('div');
    modal.className = 'SelectMenu-modal';
    const header = document.createElement('header');
    header.className = 'SelectMenu-header';
    const heading = document.createElement('span');
    heading.className = 'SelectMenu-title';
    heading.textContent = title;
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'SelectMenu-closeButton';
    close.setAttribute('aria-label', 'Close menu');
    close.innerHTML = '<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" class="octicon octicon-x"><path d="M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.06 1.06L9.06 8l3.22 3.22a.75.75 0 0 1-1.06 1.06L8 9.06l-3.22 3.22a.75.75 0 0 1-1.06-1.06L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z"></path></svg>';
    close.addEventListener('click', () => { details.open = false; summary.focus(); });
    header.append(heading, close);
    const list = document.createElement('div');
    list.className = 'SelectMenu-list';
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', title);
    select.hidden = true;
    select.__gstRender = () => {
      const selected = select.selectedOptions[0];
      const valueText = selected?.index === 0 ? defaultText : selected?.textContent;
      summaryText.textContent = valueText ? `${label}: ${valueText}` : label;
      list.replaceChildren();
      for (const option of select.options) {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'SelectMenu-item';
        item.dataset.value = option.value;
        item.setAttribute('role', 'menuitemradio');
        item.setAttribute('aria-checked', String(option.selected));
        item.innerHTML = '<svg aria-hidden="true" height="16" width="16" viewBox="0 0 16 16" class="octicon octicon-check SelectMenu-icon SelectMenu-icon--check"><path d="M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.75.75 0 0 1 1.06-1.06L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z"></path></svg>';
        item.append(document.createTextNode(option.textContent));
        item.addEventListener('click', () => {
          select.value = option.value;
          select.__gstRender();
          details.open = false;
          summary.focus();
          select.dispatchEvent(new Event('change', { bubbles: true }));
        });
        list.append(item);
      }
    };
    select.__gstRender();
    modal.append(header, list);
    menu.append(modal);
    details.append(summary, menu, select);
    return details;
  }

  function createToolbar(frame, route, previous) {
    const toolbar = document.createElement('div');
    toolbar.id = 'gst-toolbar';
    toolbar.__gstBound = true;
    const oldHeading = previous?.querySelector('h1') ||
      (route.kind === 'list' ? frame.querySelector(':scope > div > .tmp-my-3 > div:first-child h1') : null);
    const previousStatus = previous?.querySelector('#gst-results-status');
    const listCount = route.kind === 'list' && !previousStatus ?
      [...frame.querySelectorAll(':scope > div > .tmp-my-3 > .color-fg-muted')]
        .find(element => element.querySelector('.octicon-repo') || /\b[\d,]+\s+repositor(?:y|ies)\b/i.test(element.textContent)) : null;
    const counter = document.querySelector('[data-tab-item="stars"] [data-component="counter"]');
    const counterText = counter?.textContent || '';
    const count = counterText.match(/\(([\d,]+)\)/)?.[1] ||
      (counter?.querySelector('[aria-hidden="true"]') || counter)?.textContent.trim();
    const overviewTotal = count && /^[\d,]+$/.test(count) ? `${count} repositories` : '';
    const scopeTotal = previous?.dataset.gstScopeTotal ||
      (route.kind === 'list' ? listCount?.textContent.trim().replace(/\s+/g, ' ') : overviewTotal) || '';
    toolbar.dataset.gstScopeTotal = scopeTotal;

    const heading = oldHeading || document.createElement('h1');
    previous?.remove();
    if (!oldHeading) heading.textContent = route.kind === 'all' ? 'All repositories' : route.slug;

    const form = document.createElement('form');
    form.id = 'gst-filters';
    form.setAttribute('role', 'search');
    const query = document.createElement('input');
    query.id = 'gst-query';
    query.type = 'search';
    query.className = 'form-control';
    query.placeholder = 'Search repositories';
    query.setAttribute('aria-label', 'Search repositories');
    const submit = document.createElement('button');
    submit.id = 'gst-submit';
    submit.type = 'submit';
    submit.className = 'btn';
    submit.textContent = 'Search';

    const type = document.createElement('select');
    type.id = 'gst-type';
    type.className = 'form-select';
    type.setAttribute('aria-label', 'Repository type');
    addOptions(type, [['', 'All types'], ['public', 'Public'], ['private', 'Private'], ['source', 'Sources'],
      ['fork', 'Forks'], ['sponsorable', 'Can be sponsored'], ['mirror', 'Mirrors'], ['template', 'Templates']]);
    const language = document.createElement('select');
    language.id = 'gst-language';
    language.className = 'form-select';
    language.setAttribute('aria-label', 'Language');
    addOptions(language, [['', 'All languages']]);
    const sort = document.createElement('select');
    sort.id = 'gst-sort';
    sort.className = 'form-select';
    sort.setAttribute('aria-label', 'Sort repositories');
    addOptions(sort, [['default', 'Recently starred'], ['updated', 'Recently active'], ['stars', 'Most stars'], ['name', 'Name']]);

    const status = document.createElement('span');
    status.id = 'gst-results-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    if (previousStatus) {
      previousStatus.querySelectorAll('svg').forEach(icon => icon.remove());
      status.append(...previousStatus.childNodes);
    } else if (listCount) {
      status.textContent = scopeTotal;
      listCount.remove();
    } else if (route.kind === 'all') {
      const nativeStatus = frame.querySelector('#user-starred-repos .TableObject-item--primary')?.textContent.trim();
      status.textContent = nativeStatus || overviewTotal;
    }

    form.append(query, submit,
      makeFilterMenu(type, 'Type', 'Filter by type', 'All'),
      makeFilterMenu(language, 'Language', 'Filter by language', 'All'),
      makeFilterMenu(sort, 'Sort', 'Sort by', sort.options[0].textContent));
    const titleRow = document.createElement('div');
    titleRow.id = 'gst-heading';
    titleRow.append(heading, status);
    toolbar.append(titleRow, form);
    frame.prepend(toolbar);
    populateLanguages(document);
    return { toolbar, form, query, type, language, sort, status, scopeTotal };
  }

  function restoreToolbarFilters(route, { query, type, language, sort }) {
    if (route.kind === 'all') {
      const params = new URL(location.href).searchParams;
      query.value = params.get('q') || '';
      type.value = params.get('type') || '';
      const selectedLanguage = params.get('language');
      if (selectedLanguage) {
        const option = [...language.options].find(item => item.value.toLowerCase() === selectedLanguage.toLowerCase());
        if (!option) language.add(new Option(selectedLanguage, selectedLanguage));
        language.value = option?.value || selectedLanguage;
      }
      const selectedSort = params.get('sort');
      if (['updated', 'stars'].includes(selectedSort)) sort.value = selectedSort;
    }
    for (const select of [type, language, sort]) select.__gstRender();
  }

  async function loadFilteredListRepositories(route, filters, signal) {
    const allRoute = { owner: route.owner, kind: 'all', slug: null };
    const listUrl = `${ORIGIN}/stars/${route.owner}/lists/${route.slug}`;
    const [all, members] = await Promise.all([
      collectRepositories(buildStarsUrl(route.owner, filters), allRoute, signal),
      collectRepositories(listUrl, route, signal),
    ]);
    return orderRepositoriesByMembership(all, new Set(members.map(repository => repository.key)));
  }

  async function loadNameSortedRepositories(route, filters, signal) {
    const listUrl = `${ORIGIN}/stars/${route.owner}/lists/${route.slug}`;
    if (route.kind === 'list' && !hasRepositoryFilters(filters)) {
      return sortRepositoriesByName(await collectRepositories(listUrl, route, signal));
    }

    const allRoute = { owner: route.owner, kind: 'all', slug: null };
    const searchFilters = { ...filters, sort: 'default' };
    const [all, members] = await Promise.all([
      collectRepositories(buildStarsUrl(route.owner, searchFilters), allRoute, signal),
      route.kind === 'list' ? collectRepositories(listUrl, route, signal) : Promise.resolve(null),
    ]);
    const membership = members ? new Set(members.map(repository => repository.key)) : null;
    return sortRepositoriesByName(filterRepositoriesByMembership(all, membership));
  }

  async function createSearchSession(route, filters, plan, {
    signal, scopeTotal, isActive, onCount, onCountError,
  }) {
    const allRoute = { owner: route.owner, kind: 'all', slug: null };
    const listUrl = `${ORIGIN}/stars/${route.owner}/lists/${route.slug}`;
    const nativeList = plan === 'native-list';
    const pageRoute = nativeList ? route : allRoute;
    const url = nativeList ? listUrl : buildStarsUrl(route.owner, filters);
    const [firstPage, members] = await Promise.all([
      fetchRepositoryPage(url, pageRoute, signal),
      plan === 'search-list' ? collectRepositories(listUrl, route, signal) : Promise.resolve(null),
    ]);
    if (signal.aborted || !isActive()) return null;

    const membership = members ? new Set(members.map(repository => repository.key)) : null;
    const hasFilters = !!(filters.query || filters.type || filters.language);
    const totalLabel = !hasFilters && scopeTotal ? scopeTotal : (membership ? null : firstPage.countText);
    const matches = page => filterRepositoriesByMembership(page.repositories, membership);
    const buffered = matches(firstPage);
    let total = buffered.length;
    let next = firstPage.next;
    let inFlight = null;
    let countError = null;
    let requestsPaused = false;
    const requestResumeWaiters = new Set();
    const visited = new Set([url]);

    function resumeRequests() {
      requestsPaused = false;
      for (const resolve of requestResumeWaiters) resolve();
      requestResumeWaiters.clear();
    }
    async function pauseRequests() {
      requestsPaused = true;
      if (inFlight) await inFlight.catch(() => {});
    }
    async function waitForRequestsToResume() {
      while (requestsPaused && !signal.aborted) {
        await new Promise(resolve => requestResumeWaiters.add(resolve));
      }
    }
    signal.addEventListener('abort', resumeRequests, { once: true });

    const showCount = () => {
      if (!isActive()) return;
      onCount(totalLabel || (next ? 'Counting repositories…' :
        `${total} ${hasFilters ? 'matching ' : ''}${total === 1 ? 'repository' : 'repositories'}`));
    };
    function scanNext() {
      if (inFlight) return inFlight;
      inFlight = (async () => {
        await waitForRequestsToResume();
        if (signal.aborted || !isActive()) return;
        const current = next;
        try {
          if (visited.has(current)) throw new Error('GitHub returned a repeated page');
          const page = await fetchRepositoryPage(current, pageRoute, signal);
          if (signal.aborted || !isActive()) return;
          visited.add(current);
          next = page.next;
          const found = matches(page);
          buffered.push(...found);
          total += found.length;
          showCount();
        } catch (error) {
          if (!signal.aborted && isActive()) {
            countError = error;
            if (!totalLabel) onCountError(retryCount);
          }
          throw error;
        }
      })().finally(() => { inFlight = null; });
      return inFlight;
    }
    async function countInBackground() {
      while (next && !countError && !signal.aborted && isActive()) {
        try { await scanNext(); } catch { return; }
      }
    }
    function retryCount() {
      countError = null;
      showCount();
      if (!totalLabel) countInBackground();
    }
    async function getNext(streamSignal) {
      while (!buffered.length && next && !streamSignal.aborted && !signal.aborted) {
        if (countError) throw countError;
        await scanNext();
      }
      if (streamSignal.aborted || signal.aborted || !isActive()) return { cards: [], hasMore: false };
      const cards = buffered.splice(0, REPOSITORIES_PER_BATCH).map(repository => repository.card);
      return { cards, hasMore: !!(buffered.length || next) };
    }

    showCount();
    const firstBatch = await getNext(signal);
    if (signal.aborted || !isActive()) return null;
    return {
      firstBatch,
      pauseRequests,
      resumeRequests,
      getNext,
      retryCount,
      countInBackground,
      shouldCount: !totalLabel && !!next,
    };
  }

  function replaceInitialResults(target, batch) {
    if (batch.cards.length) {
      target.replaceChildren(...batch.cards);
      return;
    }
    const empty = document.createElement('p');
    empty.className = 'gst-empty';
    empty.textContent = 'No repositories match these filters.';
    target.replaceChildren(empty);
  }

  function installToolbar(frame, route) {
    const previous = frame.querySelector(':scope > #gst-toolbar');
    if (previous?.__gstBound) return;
    activeSearch?.abort();
    const controls = createToolbar(frame, route, previous);
    const { toolbar, form, query, type, language, sort, status, scopeTotal } = controls;
    restoreToolbarFilters(route, controls);

    const apply = async () => {
      activeSearch?.abort();
      activeRequestGate?.resumeRequests();
      activeRequestGate = null;
      pausedMenuGate?.resumeRequests();
      pausedMenuGate = null;
      pausedMenuDialog = null;
      stopStream();
      const controller = new AbortController();
      activeSearch = controller;
      const filters = { query: query.value.trim(), type: type.value, language: language.value, sort: sort.value };
      const plan = getRepositoryLoadPlan(route, filters);
      const hasFilters = hasRepositoryFilters(filters);
      status.textContent = plan === 'name' || hasFilters || !scopeTotal ? 'Loading repositories…' : scopeTotal;
      const isActive = () => toolbar.isConnected && !controller.signal.aborted;
      try {
        const target = route.kind === 'list' ? frame.querySelector('#user-list-repositories') :
          frame.querySelector('#user-starred-repos > .d-lg-flex > :is(.col-lg-9, .col-lg-12)');
        if (!target) throw new Error('GitHub repository list was not found');
        if (plan === 'filtered-list-order') {
          const repositories = await loadFilteredListRepositories(route, filters, controller.signal);
          if (!isActive()) return;
          renderResults(target, repositories, status, {
            countText: formatRepositoryCount(repositories.length, 'matching '),
            emptyText: 'No repositories match these filters.',
          });
          return;
        }
        if (plan === 'name') {
          const repositories = await loadNameSortedRepositories(route, filters, controller.signal);
          if (!isActive()) return;
          renderResults(target, repositories, status, {
            countText: formatRepositoryCount(repositories.length, hasFilters ? 'matching ' : ''),
            emptyText: hasFilters ? 'No repositories match these filters.' : 'No repositories found.',
          });
          return;
        }

        const session = await createSearchSession(route, filters, plan, {
          signal: controller.signal,
          scopeTotal,
          isActive,
          onCount: text => { status.textContent = text; },
          onCountError: retryCount => {
            status.textContent = 'Could not count repositories. ';
            status.append(makeButton('Retry', 'gst-count-retry', () => {
              if (!activeStream?.retry()) retryCount();
            }));
          },
        });
        if (!session || !isActive()) return;
        activeRequestGate = session;
        replaceInitialResults(target, session.firstBatch);
        startStream(target, session.firstBatch.hasMore, session.getNext, session.retryCount);
        if (session.shouldCount) session.countInBackground();
      } catch {
        if (!isActive()) return;
        status.textContent = 'Could not load repositories. ';
        status.append(makeButton('Retry', 'gst-filter-retry', apply));
      }
    };
    form.addEventListener('submit', event => { event.preventDefault(); apply(); });
    for (const select of [type, language, sort]) select.addEventListener('change', apply);
  }

  function activate() {
    const route = getRoute(location.href);
    const { frame, layout, sidebar } = getProfileElements(document);
    if (!route || !frame || !layout || !sidebar) {
      classGuard?.disconnect();
      if (!route || document.readyState !== 'loading') document.documentElement.classList.remove('gst-pending');
      document.body?.classList.remove('gst-active');
      document.getElementById('gst-navigation')?.remove();
      stopPageActivity();
      pageSnapshot = null;
      return;
    }

    addStyle();
    classGuard?.disconnect();
    document.body.classList.add('gst-active');
    layout.classList.add('gst-layout');
    layout.parentElement.classList.add('gst-container');
    frame.classList.toggle('gst-overview', route.kind === 'all');
    frame.classList.toggle('gst-list', route.kind === 'list');
    const root = route.kind === 'list' ? frame.querySelector('#user-list-repositories') :
      frame.querySelector('#user-starred-repos > .d-lg-flex > :is(.col-lg-9, .col-lg-12)');
    if (root && pageSnapshot?.root !== root) {
      pageSnapshot = { frame, root, children: [...frame.childNodes].map(node => node.cloneNode(true)) };
    }
    installToolbar(frame, route);
    decorateCards(root);
    installMasonry(root);
    if (root) startNativeStream(root, route);
    else { stopStream(); pageSnapshot = null; }
    if (frame.dataset.gstReturnToTop) {
      delete frame.dataset.gstReturnToTop;
      window.scrollTo(0, 0);
    }
    let nav = document.getElementById('gst-navigation');
    if (nav && nav.dataset.owner.toLowerCase() !== route.owner.toLowerCase()) {
      nav.remove();
      nav = null;
    }
    if (!nav) {
      nav = document.createElement('nav');
      nav.id = 'gst-navigation';
      nav.dataset.owner = route.owner;
      nav.setAttribute('aria-label', 'Star lists');
      sidebar.prepend(nav);
      if (route.kind === 'list') loadLists(nav, route);
    }
    if (route.kind === 'all') {
      prepareCreateDialog(document, route);
      showLists(nav, route, extractLists(document, route.owner));
    } else if (!nav.__gstLists) loadLists(nav, route);
    else updateSelection(nav, route);
    if (!classGuard && typeof MutationObserver === 'function') {
      classGuard = new MutationObserver(() => syncActiveClasses(document.getElementById('user-profile-frame')));
    }
    classGuard?.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    classGuard?.observe(frame, { attributes: true, attributeFilter: ['class'] });
    document.documentElement.classList.remove('gst-pending');
  }

  // GitHub's fragment requests can be rejected when they race our paginated fetches
  // with mismatched fetch nonces; let the native list menu load between our requests.
  document.addEventListener('click', event => {
    const button = event.target.closest('#user-profile-frame user-list-menu button[aria-haspopup="dialog"][aria-controls]');
    if (!button) return;
    if (replayedMenuButtons.has(button)) {
      replayedMenuButtons.delete(button);
      return;
    }
    const gate = activeRequestGate;
    if (!gate) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (pendingMenuButtons.has(button) || pausedMenuGate) return;
    pendingMenuButtons.add(button);
    pausedMenuGate = gate;
    gate.pauseRequests().then(() => {
      if (!button.isConnected || activeRequestGate !== gate) {
        gate.resumeRequests();
        if (pausedMenuGate === gate) pausedMenuGate = null;
        pendingMenuButtons.delete(button);
        return;
      }
      replayedMenuButtons.add(button);
      button.click();
      pendingMenuButtons.delete(button);
      const dialog = button.closest('user-list-menu')?.querySelector('dialog');
      if (dialog?.open) pausedMenuDialog = dialog;
      else {
        gate.resumeRequests();
        if (pausedMenuGate === gate) pausedMenuGate = null;
      }
    }).catch(() => {
      gate.resumeRequests();
      if (pausedMenuGate === gate) pausedMenuGate = null;
      pendingMenuButtons.delete(button);
    });
  }, true);
  document.addEventListener('close', event => {
    if (event.target !== pausedMenuDialog || !pausedMenuGate) return;
    pausedMenuGate.resumeRequests();
    pausedMenuGate = null;
    pausedMenuDialog = null;
  }, true);
  document.addEventListener('click', event => {
    if (!document.body.classList.contains('gst-active')) return;
    const button = event.target.closest('#user-profile-frame user-list-menu button[aria-haspopup="dialog"][aria-controls]');
    const dialog = button && document.getElementById(button.getAttribute('aria-controls'));
    if (dialog && button.closest('user-list-menu').contains(dialog) && !dialog.open) {
      dialog.setAttribute('data-gst-positioning', '');
      const deadline = performance.now() + 500;
      const revealWhenPositioned = () => {
        if (dialog.open) {
          const anchor = button.getBoundingClientRect();
          const bounds = dialog.getBoundingClientRect();
          const expectedLeft = Math.max(0, Math.min(anchor.right - bounds.width, innerWidth - bounds.width));
          if (bounds.width && Math.abs(bounds.left - expectedLeft) <= 16) {
            dialog.removeAttribute('data-gst-positioning');
            return;
          }
        }
        if (!dialog.isConnected || performance.now() >= deadline) dialog.removeAttribute('data-gst-positioning');
        else requestAnimationFrame(revealWhenPositioned);
      };
      requestAnimationFrame(revealWhenPositioned);
    }
  }, true);
  document.addEventListener('click', event => {
    for (const menu of document.querySelectorAll('#gst-filters .gst-filter-menu[open], #gst-manage-menu[open]')) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    const menu = document.querySelector('#gst-filters .gst-filter-menu[open], #gst-manage-menu[open]');
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); }
  });
  function resetCachedPage() {
    if (!pageSnapshot?.frame.isConnected) return;
    stopPageActivity();
    const { frame, children } = pageSnapshot;
    frame.replaceChildren(...children.map(node => node.cloneNode(true)));
    frame.dataset.gstReturnToTop = 'true';
    pageSnapshot = null;
    return true;
  }

  document.addEventListener('turbo:before-cache', () => {
    if (resetCachedPage()) queueMicrotask(activate);
  });
  document.addEventListener('turbo:render', activate);
  window.addEventListener('pageshow', event => {
    if (event.persisted) { resetCachedPage(); activate(); }
  });
  document.addEventListener('turbo:load', () => {
    activate();
    queueMicrotask(activate);
  });
  window.addEventListener('resize', () => {
    const route = getRoute(location.href);
    const nav = document.getElementById('gst-navigation');
    if (route && nav) updateSelection(nav, route);
  });
  document.addEventListener('turbo:before-frame-render', event => {
    if (event.target.id !== 'user-profile-frame' && event.target.id !== 'user-starred-repos') return;
    if (typeof event.detail?.render === 'function') {
      const render = event.detail.render;
      event.detail.render = (currentElement, newElement) => {
        render(currentElement, newElement);
        activate();
      };
    }
  });
  document.addEventListener('turbo:frame-load', event => {
    if (event.target.id === 'user-profile-frame' || event.target.id === 'user-starred-repos') activate();
  });
  const start = () => {
    if (getRoute(location.href)) {
      document.documentElement.classList.add('gst-pending');
      addStyle();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', activate, { once: true });
    else activate();
  };
  if (document.documentElement) start();
  else {
    const observer = new MutationObserver(() => {
      if (!document.documentElement) return;
      observer.disconnect();
      start();
    });
    observer.observe(document, { childList: true });
  }
})();
