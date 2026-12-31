// Run with node prototypes/ux-review/save.test.mjs. No server or real data needed.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'

const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CHANNEL || 'chrome'})
try {
 for (const width of [412,320]) {
  const page = await browser.newPage({
   viewport:{width,height:width===320?640:892}, isMobile:true,hasTouch:true,
   colorScheme:width===320?'dark':'light'
  })
  page.setDefaultTimeout(4000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const action=a=>page.locator('[data-a="'+a+'"]')
  const click=a=>action(a).click()
  const result=async count=>{
   const label=page.getByText('保存しました',{exact:true})
   await label.waitFor()
   assert.equal(await page.locator('.item').count(),count)
   assert.match(await page.locator('h1').innerText(),/^保存したレシート/)
   assert(await label.evaluate(e=>{
    const m=document.querySelector('main').getBoundingClientRect(), box=e.getBoundingClientRect()
    return box.top>=m.top-1 && box.bottom<=m.bottom+1 && document.documentElement.scrollWidth<=innerWidth
   }))
  }
  const edit=async tone=>{
   await click('adjust')
   await click('tone:'+tone)
   assert.equal(await page.locator('footer button').innerText(),'保存する')
  }
  await page.goto(new URL('./index.html',import.meta.url).href)
  if(width===320)await page.evaluate(()=>document.documentElement.style.fontSize='200%')
  await click('camera');await click('snap');await edit('明るく')
  await click('save');await result(9)
  await page.goBack();await action('import').waitFor()
  await click('import');await click('pick:0');await edit('くっきり')
  await click('save');await result(10)
  await click('open:8');await click('info')
  for(const name of ['name','day','price'])await page.locator('[name="'+name+'"]').fill('')
  await click('update')
  await page.getByText('金額未入力').waitFor()
  const original=await page.locator('.ticket').innerHTML()
  await edit('明るく')
  await page.evaluate(()=>{
   const clone=window.structuredClone
   window.structuredClone=()=>{window.structuredClone=clone;throw Error('simulated failure')}
  })
  await click('save')
  await page.getByRole('alert').waitFor()
  assert.equal(await action('tone:明るく').getAttribute('aria-pressed'),'true')
  assert.equal(await page.evaluate(()=>records.find(x=>x.id===8).tone),'標準')
  await action('save').evaluate(b=>{b.click();b.click()})
  await result(10)
  await click('open:8');await edit('くっきり');await click('save');await result(10)
  assert.deepEqual(await page.evaluate(()=>{
   const x=records.find(x=>x.id===8)
   return [x.previousTone,x.tone,x.name,x.day,x.price]
  }),['明るく','くっきり','','',null])
  await click('open:8');await click('original')
  assert.equal(await page.locator('.ticket').innerHTML(),original)
  await click('info');await page.locator('[name=price]').fill('0');await click('update')
  await page.getByText('¥0',{exact:true}).waitFor()
  await click('back');await click('yesterday');await click('open:3')
  await edit('明るく');await click('save');await result(2)
  await page.goBack();await action('camera').waitFor()
  assert.deepEqual(errors,[])
  console.log('PASS',width)
  await page.close()
 }
} finally { await browser.close() }
