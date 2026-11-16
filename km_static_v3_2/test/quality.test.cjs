'use strict';const {test}=require('node:test'),assert=require('node:assert/strict');const {contentReady}=require('../lib/quality.cjs');
test('Localized product prices prevent the v2.2 false-loading exclusion',()=>{assert(contentReady({product_schema:true,content_signals:{skeletons:12,price_tokens:0,localized_price_tokens:2,visible_images:2}},'product'));});
test('A bare comma-separated number does not establish main content readiness',()=>{assert(!contentReady({content_signals:{skeletons:12,price_tokens:0,localized_price_tokens:1,visible_images:0}},'main'));});
