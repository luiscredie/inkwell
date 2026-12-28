/**
 * Inkwell 3D P0 browser regression. Run from repository root:
 *   npm install --no-save playwright
 *   npx playwright install chromium
 *   python3 -m http.server 8000 --directory site
 *   INKWELL_3D_URL=http://127.0.0.1:8000/3d-demo/ node site/3d-demo/tests/p0-browser.mjs
 * Screenshots are written to a local temporary directory, never committed.
 * Chromium emulation is NOT a substitute for physical iOS Safari / Android Chrome tests.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const url=process.env.INKWELL_3D_URL || 'http://127.0.0.1:8000/3d-demo/';
const output=await mkdtemp(join(tmpdir(),'inkwell-3d-p0-'));
const browser=await chromium.launch({headless:true});
let failures=0;
for(const width of [320,375,390,430,1280]){
  const mobile=width<850;
  const page=await browser.newPage({viewport:{width,height:850},deviceScaleFactor:1,reducedMotion:'reduce'});
  try{
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(url,{waitUntil:'domcontentloaded'});
    await page.locator('.hero-stories .fan .card3d').first().waitFor();
    const hero=await page.locator('.hero-stories .fan .card3d').evaluateAll(cards=>cards.map(c=>{
      const r=c.getBoundingClientRect();
      return {left:r.left,right:r.right,filter:getComputedStyle(c).filter};
    }));
    assert(hero.length>=3,'Missing featured cards');
    if(mobile){
      assert(hero.every(c=>!c.filter.includes('blur(')),'Blurred featured card');
      // A clear card can still be hidden by an ancestor's backdrop blur.
      // Check computed styles rather than only matching a CSS declaration.
      const glass=await page.locator('.hero-stories').evaluate(el=>{
        const style=getComputedStyle(el);
        const parent=getComputedStyle(el.parentElement);
        return {backdrop:style.backdropFilter,webkit:style.webkitBackdropFilter,
          parentBackdrop:parent.backdropFilter,parentWebkit:parent.webkitBackdropFilter};
      });
      for(const [property,value] of Object.entries(glass)){
        assert(!value || value==='none',`Mobile hero backdrop blur remains active: ${property}=${value}`);
      }
      // Verify that every featured card is actually visible at its center,
      // rather than covered by an overlay or another transformed card.
      const visibility=await page.locator('.hero-stories .fan .card3d').evaluateAll(cards=>cards.map(card=>{
        const rect=card.getBoundingClientRect();
        const x=rect.left+rect.width/2,y=rect.top+rect.height/2;
        const top=document.elementFromPoint(x,y);
        return {insideViewport:x>=0&&x<innerWidth&&y>=0&&y<innerHeight,
          unobscured:!!top&&(top===card||card.contains(top)),
          opacity:getComputedStyle(card).opacity};
      }));
      assert(visibility.every(v=>v.insideViewport),'Featured card outside viewport');
      assert(visibility.every(v=>v.unobscured),'Featured card obscured at its center');
      assert(visibility.every(v=>Number(v.opacity)>0.9),'Featured card is faded');
    }
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert(overflow<=2,`Horizontal overflow: ${overflow}px`);
    await page.screenshot({path:join(output,`home-${width}.png`),fullPage:true});
    await page.evaluate(()=>navigate('Coleção'));
    await page.getByRole('button',{name:/Abrir meu fichário/}).click();
    await page.locator('.binder-book:not(.is-closed)').waitFor();
    const slots=await page.locator('.binder-page .binder-pocket').count();
    assert.equal(slots,mobile?9:18,'Wrong number of pockets');
    const stage=page.locator('[data-binder-swipe]');
    const pageCount=await page.evaluate(()=>binderPageCount());
    const beforeLabel=await page.locator('.binder-page').first().getAttribute('aria-label');
    await stage.focus();
    await page.keyboard.press('ArrowRight');
    // Page-turn animation takes 260ms; wait for the rendered stage to settle.
    await page.waitForTimeout(320);
    assert.equal(await stage.count(),1,'Binder stage missing after navigation');
    assert.equal(await stage.evaluate(el=>document.activeElement===el),true,'Keyboard focus lost after page turn');
    const pageLabel=await page.locator('.binder-page').first().getAttribute('aria-label');
    if(pageCount>1) assert(pageLabel?.includes(mobile?'Página 2':'Página 3'),`Page did not advance: ${pageLabel}`);
    else assert.equal(pageLabel,beforeLabel,'Single-spread binder moved beyond its boundary');
    // Vertical scrolling should not accidentally trigger a page turn.
    const stableLabel=pageLabel;
    await stage.dispatchEvent('touchstart',{touches:[{clientX:160,clientY:200}]});
    await stage.dispatchEvent('touchend',{changedTouches:[{clientX:170,clientY:310}]});
    assert.equal(await page.locator('.binder-page').first().getAttribute('aria-label'),stableLabel,'Vertical gesture changed page');
    await page.screenshot({path:join(output,`binder-${width}.png`),fullPage:true});
    // Reduced motion is enabled in every viewport; page should remain usable.
    assert.equal(await page.locator('.binder-pocket').count(),mobile?9:18,'Binder pockets lost after turn');
    assert.deepEqual(errors,[],'Browser JavaScript errors');
    console.log('PASS',width);
  }catch(e){failures++;console.error('FAIL',width,e.message)}
  finally{await page.close()}
}
await browser.close();
console.log('Screenshots:',output);
if(failures)process.exitCode=1;
