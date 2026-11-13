'use strict';
// Serialized by Playwright; must not reference Node globals.
function snapshotFrame() {
  function visible(el) {
    if (!(el instanceof Element)) return true;
    const style = getComputedStyle(el);
    return !!el.getClientRects().length && style.display !== 'none' && style.visibility !== 'hidden';
  }
  function selector(el) {
    if (el === window) return 'window'; if (el === document) return 'document';
    if (!(el instanceof Element)) return 'event-target';
    const root = el.getRootNode();
    if (el.id) return (root instanceof ShadowRoot ? selector(root.host) + ' >>> ' : '') + el.tagName.toLowerCase() + '#' + CSS.escape(el.id);
    const parts = []; let node = el;
    while (node instanceof Element && parts.length < 5) {
      let p = node.tagName.toLowerCase();
      if (node.parentElement) p += `:nth-child(${Array.from(node.parentElement.children).indexOf(node)+1})`;
      parts.unshift(p); node = node.parentElement;
    }
    return (root instanceof ShadowRoot ? selector(root.host) + ' >>> ' : '') + parts.join(' > ');
  }
  const trim = x => String(x || '').replace(/\s+/g,' ').trim();
  function describe(el) {
    if (!(el instanceof Element)) return {target:selector(el), selector:selector(el), label:'', tag:'', role:'', visible:true, connected:true};
    const native = el.tagName.toLowerCase();
    const labelled = (el.getAttribute('aria-labelledby') || '').split(/\s+/).map(id => document.getElementById(id)?.textContent || '').join(' ');
    const label = trim(el.getAttribute('aria-label') || labelled ||
      (native === 'input' ? (['submit','button','reset'].includes(el.type) ? el.value : el.getAttribute('placeholder')) : el.innerText) || el.getAttribute('title') || '').slice(0,300);
    const shortcuts = ['aria-keyshortcuts','data-hotkey','data-keyboard-shortcut','data-shortcut'].map(attribute => ({attribute,value:el.getAttribute(attribute)})).filter(x => x.value);
    return {selector:selector(el), target:selector(el), tag:native, role:el.getAttribute('role') || '', type:el.type || '',
      label, visible:visible(el), connected:el.isConnected,
      disabled:!!el.disabled || el.matches(':disabled') || !!el.closest('[inert]') || el.getAttribute('aria-disabled') === 'true',
      focusable:el.tabIndex >= 0, area:el.closest('nav,footer,header')?.tagName.toLowerCase() || 'main',
      href:native === 'a' ? el.href : '', accesskey:el.getAttribute('accesskey') || '', shortcuts};
  }
  const roots = [document], all = [];
  for (let ri = 0; ri < roots.length; ri++) {
    for (const el of roots[ri].querySelectorAll('*')) { all.push(el); if (el.shadowRoot) roots.push(el.shadowRoot); }
  }
  const interesting = all.filter(el => el.matches('button,input,select,textarea,a[href],[role="button"],[tabindex],[accesskey],[aria-keyshortcuts],[data-hotkey],[data-keyboard-shortcut],[data-shortcut]'));
  const controls = interesting.slice(0,2500).map(describe);
  const forms = all.filter(el => el.tagName === 'FORM').slice(0,150).map(form => {
    const owned = Array.from(form.elements);
    const submitters = owned.filter(el => el.tagName === 'BUTTON' && el.type === 'submit' || el.tagName === 'INPUT' && ['submit','image'].includes(el.type));
    const textInputs = owned.filter(el => el.tagName === 'INPUT' && ['text','search','email','url','tel','password','number'].includes(el.type) && !el.disabled && visible(el));
    return {selector:selector(form), action:form.action, method:form.method, text_inputs:textInputs.length,
      fields:owned.filter(el => ['INPUT','TEXTAREA','SELECT'].includes(el.tagName)).map(el => ({tag:el.tagName.toLowerCase(), type:el.type, required:el.required, disabled:el.disabled})),
      submit_count:submitters.length, default_submit:submitters[0] ? describe(submitters[0]) : null};
  });
  const headings = all.filter(el => el.tagName === 'H1' && visible(el)).map(el => trim(el.innerText)).filter(Boolean).slice(0,15);
  const fixedPanels = all.filter(el => {
    const s=getComputedStyle(el),r=el.getBoundingClientRect();
    return s.position==='fixed' && Number(s.zIndex)>=10 && visible(el) && r.width*r.height>innerWidth*innerHeight*.2 && trim(el.innerText).length<3000;
  });
  const overlayCandidates = [...new Set([...all.filter(el => el.matches('dialog[open],[role="dialog"],[aria-modal="true"],[class*="captcha" i],[id*="captcha" i],[class*="verification" i],[id*="verification" i]')),...fixedPanels])];
  const loginOverlay = overlayCandidates.some(el => visible(el) && /\blog\s*in\b|\bsign\s*in\b|로그인/i.test(el.innerText || '') &&
    Array.from(el.querySelectorAll('input')).some(x => visible(x) && /password|email|tel|mobile|phone/i.test(x.type+' '+x.placeholder+' '+x.getAttribute('aria-label'))));
  const overlays = overlayCandidates.filter(el => {const r=el.getBoundingClientRect();return visible(el)&&r.width>150&&r.height>50;}).slice(0,30).map(el => ({selector:selector(el),text:trim(el.innerText).slice(0,2000)}));
  const captchaVisible = all.filter(el => el.tagName === 'IFRAME').some(el => {
    const r=el.getBoundingClientRect();
    return visible(el)&&r.width>200&&r.height>50&&r.top<innerHeight&&r.bottom>0&&/recaptcha|hcaptcha|captcha|challenge/i.test(el.src+' '+el.title+' '+el.id);
  });
  let productSchema = false;
  function walk(x, depth=0) {
    if (!x || depth>10 || typeof x !== 'object') return;
    if ([].concat(x['@type'] || []).includes('Product') && x.name) productSchema=true;
    for (const v of Object.values(x)) if (typeof v === 'object') walk(v,depth+1);
  }
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) { try { walk(JSON.parse(s.textContent)); } catch {} }
  const store = window.__tier1CollectorV1;
  const handlers = (store?.records || []).map(r => ({seq:r.seq,type:r.type,source:r.source,source_truncated:r.source_truncated,
    listener_kind:r.listener_kind,removed:r.removed,once:r.once,capture:r.capture,registered_ms:r.registered_ms,
    stack:r.stack, ...describe(r.element), type:r.type}));
  let propertyCount = 0;
  for (const el of [window,document,...interesting.slice(0,2500)]) {
    for (const type of ['keydown','keyup','keypress','click','submit']) {
      try { if (typeof el['on'+type] === 'function') { const source=Function.prototype.toString.call(el['on'+type]);handlers.push({seq:'property-'+propertyCount++,source:source.slice(0,12000),source_truncated:source.length>12000,listener_kind:'property',removed:false,...describe(el),type}); } } catch {}
    }
  }
  return {dom:{url:location.href,title:document.title,lang:document.documentElement.lang,is_top:window===window.top,
    body_text:(document.body?.innerText || '').slice(0,60000),headings,overlays,captcha_visible:captchaVisible,
    product_schema:productSchema,has_password:controls.some(c => c.type==='password' && c.visible),login_overlay:loginOverlay,controls,forms,
    limits:{controls:2500,controls_truncated:interesting.length>2500,forms_truncated:all.filter(el=>el.tagName==='FORM').length>150},
    open_shadow_roots:roots.length-1,handler_stats:store?.stats() || {instrumentation_missing:true}}, handlers};
}
module.exports = {snapshotFrame};
