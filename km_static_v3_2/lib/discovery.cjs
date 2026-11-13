'use strict';
const {isUnder,hash}=require('./legacy.cjs');
function host(url){try{return new URL(url).hostname;}catch{return '';}}
function allowed(url,site,local=false){
 try{const u=new URL(url);if(!['https:',...(local?['http:']:[])].includes(u.protocol)||u.username||u.password)return false;
  const aliases=site==='shop.app'?['shop.app','shop.com']:[site];if(!aliases.some(s=>isUnder(u.hostname,s)))return false;
  // Only follow observed navigational links; reject explicit mutating routes.
  return !/(?:add.?to.?cart|cart\/add|checkout|place.?order|logout|signout|delete|remove|subscribe|unsubscribe|payment\/confirm|\/buy(?:[/?#]|$))/i.test(u.pathname+u.search);
 }catch{return false;}
}
function canonical(url){const u=new URL(url);u.hash='';for(const key of [...u.searchParams.keys()])if(/^(utm_|ref$|ref_|source$|campaign|affiliate|aff_|spm$|tracking)/i.test(key))u.searchParams.delete(key);return u.href;}
function scoreLink(link,type){
 const u=new URL(link.url),path=u.pathname,text=link.text||'';let score=0;
 if(type==='cart'){
  if(/(?:^|\/)(?:cart|basket|shoppingcart|shoppingbag|bag)(?:[./_-]|$)|\/gp\/cart|\/co\/cart/i.test(path))score+=8;
  if(/^(?:cart|basket)\./i.test(u.hostname))score+=8;
  if(text.length<=80&&!(link.has_image&&link.has_price)&&!/\/(?:ip|product|products|item|itm|listing)\//i.test(path)&&/\b(?:cart|basket|shopping bag)\b|장바구니|쇼핑백|カート|買い物かご|корзина|购物车|keranjang/i.test(text))score+=7;
  if(/^(?:add|담기|추가)/i.test(text))score-=12;
  if(link.area==='header'||link.area==='nav')score+=1;
 }else if(type==='product'){
  if(/\/(?:dp|gp\/product|product|products|item|itm|listing|oferta)\/[^/]+|item\.htm|-p-\d+|-g-\d+|\/catalog\/\d+\/detail|\/ip\/|\/A-\d+|\/-\/A-\d+|goods\.html/i.test(path))score+=8;
  else if(/\/p\/[^/]+/i.test(path))score+=6;
  if(link.has_image&&link.has_price)score+=4;
  if(text.length>8&&text.length<150&&link.has_image)score+=1;
  if(/review|help|support|category|search|wishlist/i.test(path))score-=8;
  if(/\/(?:p\/)?(?:video|wiki|order|shoppingcart|cart|account|login|payment|trade|index)(?:[/.]|$)|\/p\/[^/]+\/(?:home|index)\.html/i.test(path)||/^(?:cart|basket|reviews?|help|support)\./i.test(u.hostname))score-=20;
 }else if(type==='docs'){
  if(/keyboard.{0,12}shortcut|shortcut.{0,12}key|단축키|キーボード.*ショートカット|горячие клавиши/i.test(text))score+=10;
  if(/shortcut|keyboard-shortcut/i.test(path))score+=8;
 }else if(type==='intermediate'){
  if(/shop|category|catalog|collection|department|browse|store/i.test(path+' '+text))score+=3;
  if(/\/(?:b|c|category|categories|catalog|collections?|department|browse)\/|-(?:s?c)-\d+|\/(?:RecommendSelection|recommend|sale)\//i.test(path))score+=5;
  if(link.area==='nav'||link.area==='header')score+=1;
 }
 return score;
}
function candidates(links,type,site,{local=false,exclude=new Set(),limit=5}={}){
 const seen=new Set(),out=[];
 for(const link of links||[]){if(!allowed(link.url,site,local))continue;const url=canonical(link.url);if(seen.has(url)||exclude.has(url))continue;seen.add(url);const score=scoreLink(link,type);const threshold=type==='intermediate'?4:type==='product'?5:6;if(score<threshold)continue;out.push({...link,url,score,discovery_type:type});}
 return out.sort((a,b)=>b.score-a.score||a.url.localeCompare(b.url)).slice(0,limit);
}
function parseSitemap(xml,site,local=false){
 const out=[];for(const m of xml.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi)){const url=m[1].trim().replaceAll('&amp;','&');if(allowed(url,site,local))out.push({url,text:'',visible:false,source:'sitemap'});if(out.length>=15000)break;}return out;
}
function classifyView(dom,url){
 const u=new URL(url),path=u.pathname,head=(dom.headings||[]).join(' '),text=dom.body_text||'';
 const cart=/shopping (?:cart|bag)|your cart|cart items|cart awaits|장바구니|쇼핑 카트|買い物かご|カート|корзин|购物车|keranjang/i;
 if(cart.test(head)||/(?:cart|basket|shoppingbag)/i.test(path)&&cart.test(text)||/^(?:cart|basket)\./i.test(u.hostname)&&/^cart\b/i.test(dom.title||'')&&cart.test(text))return 'cart';
 const nonProduct=/^(?:review|reviews|help|support)\./i.test(u.hostname)||/(?:^|\/)(?:reviews?|feedback|ratings|questions|video|shoppingcart|cart|order)(?:[/.]|$)/i.test(path);
 if(!nonProduct&&(dom.product_schema||/\/(?:dp|gp\/product|product|products|item|itm|p|listing|oferta)\/[^/]+|item\.htm|-p-\d+|-g-\d+|\/catalog\/\d+\/detail|\/ip\/|\/-\/A-\d+|goods\.html/i.test(path)&&head.length>6))return 'product';
 if(/shortcut|keyboard-shortcut/i.test(path))return 'docs';return 'other';
}
module.exports={allowed,canonical,candidates,parseSitemap,classifyView,scoreLink,host};
