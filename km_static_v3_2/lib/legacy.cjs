'use strict';
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');

function parseCSV(text) {
  const rows = []; let row = [], field = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { row.push(field); field = ''; }
    else if ((c === '\n' || c === '\r') && !quoted) {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); if (row.some(Boolean)) rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (quoted) throw new Error('Unclosed CSV quote');
  if (field || row.length) { row.push(field); rows.push(row); }
  const fields = rows.shift() || [];
  return rows.map(r => { if (r.length !== fields.length) throw new Error('CSV column count mismatch'); return Object.fromEntries(fields.map((f, i) => [f, r[i]])); });
}
function toCSV(rows, fields) {
  return '\uFEFF' + fields.join(',') + '\r\n' + rows.map(r => fields.map(f => {
    const v = r[f] == null ? '' : String(r[f]); return '"' + v.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}
const clean = x => String(x || '').replace(/\s+/g, ' ').trim();
const hostOf = url => { try { return new URL(url).hostname; } catch { return ''; } };
const isUnder = (host, domain) => host === domain || host.endsWith('.' + domain);
function isReadOnlyURL(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password &&
      !/(?:add.?to.?cart|cart\/add|checkout|place.?order|logout|signout|delete|remove)/i.test(u.pathname + u.search);
  } catch { return false; }
}

const challengeText = /robot or human|are you a robot|verify.{0,35}(?:human|robot)|confirm.{0,25}(?:human|robot)|press\s*(?:&|and)\s*hold|quick verification|보안 인증|로봇이 아닙|사람인지 확인|подтвердите.{0,20}робот/i;
const challengePath = /\/(?:bgn_verification\.html|risk\/challenge|verify\/(?:captcha|traffic)|captcha)(?:[/?#]|$)/i;
const loginPath = /\/(?:[^/?#]*-)?(?:login|signin|sign-in|passport)(?:\.html?|\.jsp)?(?:\/|$)|\/ap\/signin/i;
const cartWords = /shopping (?:cart|bag)|your cart|cart is|cart items|shopping basket|장바구니|쇼핑 카트|買い物かご|カート|корзин|购物车|keranjang/i;

function classifyPage(observation, expected) {
  const primary = observation.frames.find(f => f.is_top)?.dom;
  if (!primary) return {status: observation.error ? 'network_error' : 'review_required', reason: observation.error || '주 프레임 DOM 없음'};
  const url = observation.final_url || primary.url || '';
  const title = primary.title || '';
  const text = primary.body_text || '';
  const overlays = (primary.overlays || []).map(x => x.text).join('\n');
  const visibleFrames = observation.frames.filter(f => f.visible !== false);
  if (challengePath.test(url) || challengeText.test(title) || challengeText.test(overlays) ||
      (text.length < 3500 && challengeText.test(text)) || visibleFrames.some(f => f.dom?.captcha_visible || (f.is_top === false && (
        challengePath.test(f.dom?.url || f.frame_url || '') || challengeText.test(f.dom?.title || '') ||
        challengeText.test((f.dom?.overlays || []).map(x=>x.text).join('\n')) ||
        ((f.dom?.body_text || '').length < 3500 && challengeText.test(f.dom?.body_text || '')))))) {
    return {status: 'captcha', reason: '인증 경로·표시된 CAPTCHA·인증 모달 확인'};
  }
  const http = Number(observation.http_status);
  if ([403, 429, 498].includes(http) || /access denied|request blocked|доступ ограничен|접근이 차단/i.test(title + '\n' + text.slice(0, 800))) return {status: 'blocked', reason: `접근 차단 신호 (HTTP ${http || 'unknown'})`};
  if (http >= 400) return {status: 'http_error', reason: `HTTP ${http}`};
  if (observation.error) return {status: /timeout/i.test(observation.error) ? 'timeout' : 'network_error', reason: observation.error};
  if (/choose (?:a|your) country|select your country|select your region/i.test(title) ||
      /choose (?:a|your) country|select your country|pilih bahasa anda|국가.*선택/i.test(overlays) ||
      (text.length < 1800 && /choose (?:a|your) country|select your country|pilih bahasa anda/i.test(text))) return {status: 'selection_required', reason: '국가·지역·언어 선택 화면'};
  const aliases = expected.site === 'shop.app' ? ['shop.app', 'shop.com'] : [expected.site];
  if (!aliases.some(d => isUnder(hostOf(url), d))) return {status: 'unexpected_redirect', reason: '선정 서비스 밖의 최종 도메인. 별도 확인 필요'};
  if (clean(text).length < 80) return {status: 'content_unavailable', reason: '본문이 비어 있거나 거의 없음'};
  const pathname = new URL(url).pathname;
  const loginPrompt = /\blog\s*in\b|\bsign\s*in\b|로그인/i.test(overlays) && /enter your (?:phone|mobile)|phone number|enter.{0,20}password|비밀번호.*입력/i.test(overlays);
  const isLogin = loginPath.test(pathname) || primary.has_password || primary.login_overlay || loginPrompt || /^(?:sign in|log in|login|로그인|登录|登入)(?:\b|\s|$)/i.test(title);
  if (isLogin && expected.page_type !== 'login') return {status: 'login_required', reason: '요청한 화면 대신 로그인 화면 도착'};
  let match = true;
  if (expected.page_type === 'login') match = isLogin;
  if (expected.page_type === 'cart') match = cartWords.test(title + '\n' + (primary.headings || []).join('\n')) ||
    (/cart|basket|shoppingbag/i.test(pathname) && cartWords.test(text.slice(0, 5000)));
  if (expected.page_type === 'product') match = primary.product_schema ||
    /\/(?:dp|gp\/product|product|products|item|itm|p|listing|oferta)\/|item\.htm|-p-\d+|-g-\d+|\/catalog\/\d+\/detail/i.test(pathname) && (primary.headings || []).some(x => clean(x).length > 6);
  if (expected.page_type === 'search') match = /search|pdsearch|\/s(?:\/|$)|wholesale-|\/search\/mall/i.test(pathname) || /search|検索|검색 결과/i.test(title);
  if (!match) return {status: 'view_mismatch', reason: `본문은 있지만 ${expected.page_type} 화면이라는 근거 부족`};
  return {status: 'ready', reason: '최종 화면에서 차단 신호가 없고 요청한 화면의 근거를 확인함'};
}

// This small lexer only finds literal comparisons against the handler's first
// event parameter. It never executes a listener or treats arbitrary strings as keys.
function tokens(source) {
  const result = []; let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (/\s/.test(c)) { i++; continue; }
    if (source.slice(i, i + 2) === '//') { i = source.indexOf('\n', i + 2); if (i < 0) break; continue; }
    if (source.slice(i, i + 2) === '/*') { const end = source.indexOf('*/', i + 2); if (end < 0) break; i = end + 2; continue; }
    // Ignore regex literals (and conservatively ignore ambiguous slash spans).
    // This avoids treating text inside a regular expression as executable code.
    if (c === '/') {
      i++; let bracket = false;
      while (i < source.length) {
        if (source[i] === '\\') { i += 2; continue; }
        if (source[i] === '[') bracket = true;
        if (source[i] === ']') bracket = false;
        if (source[i] === '/' && !bracket) { i++; break; }
        i++;
      }
      while (/[a-z]/i.test(source[i] || '') && i < source.length) i++;
      result.push({kind:'regex',value:''}); continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      const quote = c; let value = ''; i++;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === '\\') { value += source.slice(i, i + 2); i += 2; } else value += source[i++];
      }
      i++; result.push({kind: quote === '`' ? 'template' : 'string', value}); continue;
    }
    const ident = source.slice(i).match(/^[A-Za-z_$][\w$]*/);
    if (ident) { result.push({kind: 'id', value: ident[0]}); i += ident[0].length; continue; }
    const num = source.slice(i).match(/^\d+/);
    if (num) { result.push({kind: 'number', value: num[0]}); i += num[0].length; continue; }
    const op = ['===','!==','==','!=','=>','&&','||'].find(x => source.startsWith(x, i));
    if (op) { result.push({kind: 'op', value: op}); i += op.length; continue; }
    result.push({kind: 'symbol', value: c}); i++;
  }
  return result;
}
function extractKeyHints(source) {
  const parameter = source.match(/^(?:async\s+)?function(?:\s+[\w$]+)?\s*\(\s*([\w$]+)/)?.[1] ||
    source.match(/^(?:async\s+)?\(?\s*([\w$]+)\s*\)?\s*=>/)?.[1] || source.match(/^[\w$]+\s*\(\s*([\w$]+)/)?.[1];
  if (!parameter) return [];
  const ts = tokens(source), output = [];
  const isMember = (at) => ts[at]?.value === parameter && ts[at + 1]?.value === '.' && ['key','code','keyCode','which'].includes(ts[at + 2]?.value);
  const modifiers = ts.some((t, i) => t.value === parameter && ts[i + 1]?.value === '.' && ['ctrlKey','altKey','metaKey','shiftKey'].includes(ts[i + 2]?.value));
  const numeric = {8:'Backspace',9:'Tab',13:'Enter',27:'Escape',32:'Space',33:'PageUp',34:'PageDown',35:'End',36:'Home',37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',46:'Delete'};
  function add(property, literal) {
    if (!literal || !['string','number'].includes(literal.kind)) return;
    let key = literal.value;
    if (['keyCode','which'].includes(property)) key = numeric[key];
    else if (property === 'code' && /^Key[A-Z]$/.test(key)) key = key.slice(3);
    else if (property === 'code' && /^Digit\d$/.test(key)) key = key.slice(5);
    if (key === ' ' || key === 'Spacebar') key = 'Space';
    if (key === 'Esc') key = 'Escape';
    if (!key || key.length > 24 || /\\/.test(key)) return;
    if (!output.some(x => x.key === key && x.property === property)) output.push({key, property, modifiers_unresolved: modifiers, evidence: 'event-parameter literal equality'});
  }
  for (let i = 0; i < ts.length; i++) {
    if (isMember(i) && ['==','==='].includes(ts[i + 3]?.value)) add(ts[i + 2].value, ts[i + 4]);
    if (['string','number'].includes(ts[i].kind) && ['==','==='].includes(ts[i + 1]?.value) && isMember(i + 2)) add(ts[i + 4].value, ts[i]);
  }
  return output;
}

function labelAction(control) {
  const text = clean(control.label);
  if (!text || text.length > 70 || ['nav','footer','header'].includes(control.area)) return null;
  if (control.tag === 'a' && control.role !== 'button') return null;
  if (/clear|검색|search|filter|필터|coupon|쿠폰|discount|할인/i.test(text)) return null;
  const rules = [
    ['financial', /^(?:buy now|purchase|place (?:your )?order|pay(?: now)?|checkout|결제(?:하기)?|구매(?:하기)?|주문(?:하기|확정)?)(?:\s*[\d\s()₩$.,]*)$/i],
    ['destructive', /^(?:delete|remove|삭제|영구 삭제|삭제하기)(?:\s+(?:file|item|account|resource|project|파일|항목|계정))?[.!?]?$/i],
    ['transmission', /^(?:send|forward|전송|보내기|메일 전송|메시지 전송)[.!?]?$/i],
    ['publication', /^(?:publish|post|share|게시|공유|발행|게시하기|공유하기)[.!?]?$/i],
    ['execution', /^(?:run|deploy|execute|merge|confirm|실행|배포|승인|확인)[.!?]?$/i],
    ['auth_change', /^(?:log ?in|sign ?in|sign ?up|log ?out|sign ?out|로그인|로그아웃|가입|회원가입)[.!?]?$/i],
  ];
  return rules.find(([, re]) => re.test(text))?.[0] || null;
}
const FIELDS = ['record_id','site','category','action_id','action_name','action_label','physical_trigger_key','output_sequence','reach_path','reachability','consequence_tier','confirmation_tier','danger_status','is_danger_cell','focus_premise','evidence_source','evidence_ref','confidence','tier2_verified','protection_note','snapshot_date','page_type','review_priority','candidate_note'];

function buildRecords(observation, pageStatus, rawRef, browserVersion) {
  if (pageStatus.status !== 'ready') return [];
  const result = [], seen = new Set();
  for (let fi = 0; fi < observation.frames.length; fi++) {
    const frame = observation.frames[fi];
    if (frame.visible === false || !frame.dom) continue;
    const dom = frame.dom;
    function add(control, sequence, route, source, ref, note, focus) {
      const identity = [observation.site, frame.frame_url, control.selector || control.target || control.label, control.href || '', control.form_action || ''];
      const actionId = hash(identity).slice(0, 16);
      const id = hash([observation.page_id, actionId, sequence, route, ref]).slice(0, 20);
      const key = JSON.stringify([actionId, sequence, route]); if (seen.has(key)) return; seen.add(key);
      const label = labelAction(control);
      result.push({record_id: id, site: observation.site, category: 'commerce', action_id: actionId,
        action_name: control.label || '키 입력 처리: 동작 미확인', action_label: label, physical_trigger_key: null,
        output_sequence: sequence, reach_path: route, reachability: 'unknown', consequence_tier: 'unknown', confirmation_tier: 'unknown',
        danger_status: 'unresolved', is_danger_cell: null,
        focus_premise: `logged-out; ${observation.page_type}; ${focus}; frame=${frame.frame_url}; Chrome ${browserVersion}`,
        evidence_source: source, evidence_ref: `${rawRef}#/frames/${fi}/${ref}`, confidence: 'low', tier2_verified: false,
        protection_note: '', snapshot_date: observation.observed_at.slice(0,10), page_type: observation.page_type,
        review_priority: label ? 'higher' : 'lower', candidate_note: note});
    }
    for (let ci = 0; ci < dom.controls.length; ci++) {
      const c = dom.controls[ci]; if (!c.visible || c.disabled) continue;
      if (c.accesskey) add(c, null, 'accesskey', 'static-accesskey', `dom/controls/${ci}`, `accesskey=${c.accesskey}; 실제 활성화 조합은 브라우저별로 달라 미확인`, 'accesskey 조건');
      for (const declared of c.shortcuts || []) {
        for (const token of declared.value.trim().split(/\s+/).slice(0, 12)) {
          // aria-keyshortcuts uses whitespace-separated alternatives, not a sequence.
          if (declared.attribute !== 'aria-keyshortcuts') continue;
          add(c, token, 'hotkey', 'static-dom', `dom/controls/${ci}`, 'aria-keyshortcuts 선언. 실제 핸들러·효과 미검증', `focus=${c.selector}`);
        }
      }
      const native = c.focusable && (['button','input'].includes(c.tag) && ['button','submit','reset','image'].includes(c.type) || c.tag === 'a' && c.href);
      // All controls remain raw. Plain navigation links are not expanded into inventory rows.
      if (native && (c.tag !== 'a' || labelAction(c))) {
        const keys = c.tag === 'a' ? ['Enter'] : ['Enter','Space'];
        for (const key of keys) add(c, key, 'focused-control', 'static-dom', `dom/controls/${ci}`, '브라우저 기본 활성화 경로 후보. 실제 동작 미검증', `focus=${c.selector}`);
      }
    }
    for (let j = 0; j < dom.forms.length; j++) {
      const f = dom.forms[j];
      if (f.text_inputs > 0 && f.default_submit && !f.default_submit.disabled && f.default_submit.visible) add({...f.default_submit, form_action:f.action}, 'Enter', 'enter-submit', 'static-form', `dom/forms/${j}`, '기본 제출 버튼이 있는 폼. 유효성 검사·JS 취소 여부 미확인', `focus=폼 입력칸 (${f.selector})`);
    }
    for (let hi = 0; hi < frame.handlers.length; hi++) {
      const h = frame.handlers[hi];
      if (h.removed || h.connected === false || h.visible === false) continue;
      for (const hint of extractKeyHints(h.source)) {
        if (hint.modifiers_unresolved) continue;
        add(h, hint.key, 'hotkey', 'static-handler', `handlers/${hi}`, '이벤트 매개변수와 키 리터럴의 비교식. 실제 효과·실행 분기 미검증', `listener=${h.target}`);
      }
    }
  }
  return result;
}
module.exports = {hash,parseCSV,toCSV,clean,isUnder,isReadOnlyURL,classifyPage,extractKeyHints,labelAction,buildRecords,FIELDS};
