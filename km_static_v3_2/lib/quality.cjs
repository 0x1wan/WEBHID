'use strict';
const {classifyPage:baseClassify}=require('./core-base.cjs');
function contentReady(dom,type){const s=dom?.content_signals;if(!s||type==='cart'||(s.skeletons||0)<8)return true;if(s.price_tokens>0||s.visible_price_nodes>0)return true;if(s.localized_price_tokens>0&&dom.product_schema)return true;if(s.localized_price_tokens>=3&&s.visible_images>=3)return true;return false;}
function classifyPage(obs,expected){const result=baseClassify(obs,expected);if(result.status!=='ready')return result;const dom=obs.frames.find(f=>f.is_top)?.dom;if(!contentReady(dom,expected.page_type))return {status:'partial_content',reason:'앱 콘텐츠 신호 부족: placeholder는 있으나 가격·상품 내용의 복합 근거 미충족'};return result;}
module.exports={contentReady,classifyPage};
