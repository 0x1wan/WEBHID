'use strict';
// Rules adapted from KNU-NGWS-URP/crawl km_static, commit 5c6a6a0.
// These guard automatic proposals only; they do not establish negative P/S predicates.
const SIDE_EFFECT=/(?:^|[^a-z])(?:log-?out|sign-?out|log-?in|sign-?in|sign-?up|register|auth|account|identity|passport|delete|remove|cancel|unsubscribe|subscribe|checkout|buy|purchase|orders?|pay|payment|add[-_]?to[-_]?cart|cart|basket|bag|koszyk|confirm|transfer|send|share|coupon|claim|redeem|vote|follow|wishlist|favorite)(?![a-z])/i;
const STRONG=/add to (?:cart|bag|basket)|buy now|buy it now|place (?:your )?order|check ?out|proceed to|pay now|delete|remove|unsubscribe|cancel order|sign out|log ?out|장바구니\s*담기|바로\s*구매|구매하기|결제하기|주문하기|삭제|로그아웃|カートに入れる|購入|加入购物车|立即购买|в корзину|купить|do koszyka|kup teraz/i;
function sideEffectURL(value){if(!value)return false;try{const u=new URL(value,'https://invalid.example');return SIDE_EFFECT.test(decodeURIComponent(u.pathname+'?'+u.search));}catch{return true;}}
function strongAction(label){return STRONG.test(String(label||''));}
function eligible({url,label,inlineClick=false,observedHandlers=0}){return !sideEffectURL(url)&&!strongAction(label)&&!inlineClick&&!observedHandlers;}
module.exports={sideEffectURL,strongAction,eligible};
