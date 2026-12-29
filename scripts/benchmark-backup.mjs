// Run after npm run build. No live server or existing browser profile is used.
import { chromium } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const storage = ts.transpile((await readFile('src/receipts/storage.ts', 'utf8'))
  .replace('import.meta.env.MODE', "'production'"), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext })
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' })
try {
  for (const [count, large] of [[1,false], [100,false], [1000,false], [1,true], [24,true], [100,true]]) {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'http://localhost:49497') return route.abort()
      return route.fulfill({ path: 'dist' + (url.pathname === '/' ? '/index.html' : url.pathname) })
    })
    await page.goto('http://localhost:49497/')
    await context.setOffline(true)
    const stats = await page.evaluate(async ({count,large,storage}) => {
      const {saveReceipt} = await import(URL.createObjectURL(new Blob([storage],{type:'text/javascript'})))
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      async function sample(w,h,type) {
        canvas.width=w
        canvas.height=h
        const image=ctx.createImageData(w,h)
        let seed=13293
        for(let i=0;i<image.data.length;i+=4) {
          seed = (Math.imul(seed,1664525)+1013904223)>>>0
          image.data.fill(218+(seed>>>27),i,i+3)
          image.data[i+3]=255
        }
        ctx.putImageData(image,0,0)
        ctx.font='bold 28px sans-serif'
        for(let y=50;y<h;y+=50) ctx.fillText('DUMMY 2026-12-29    item '+ y +'    100 yen',40,y)
        return new Promise(resolve=>canvas.toBlob(resolve,type,.94))
      }
      const original=await sample(...(large?[2304,3072]:[140,180]),'image/jpeg')
      const display=await sample(...(large?[1050,2300]:[120,150]),'image/png')
      const thumb=await sample(100,140,'image/jpeg')
      const times=[]
      function asset(role,blob,width,height) {return {role,assetId:crypto.randomUUID(),blob,width,height}}
      for(let i=0;i<count;i++){
        const draft={receiptId:crypto.randomUUID(),imageVersionId:crypto.randomUUID(),
          fields:{purchaseDate:null,merchant:'DUMMY '+i,totalYen:i,memo:null},
          sources:[asset('original',original,large?2304:140,large?3072:180)],
          display:[asset('corrected',display,large?1050:120,large?2300:150)],
          thumbnail:asset('thumbnail',thumb,100,140)}
        const start=performance.now()
        await saveReceipt(draft)
        times.push(performance.now()-start)
      }
      times.sort((a,b)=>a-b)
      return {original:original.size,display:display.size,median:times[Math.floor(count/2)],p95:times[Math.ceil(count*.95)-1]}
    }, {count,large,storage})
    await page.getByText('全件バックアップ').click()
    const button=page.getByText('ZIPをダウンロード')
    await button.waitFor()
    const cdp=await context.newCDPSession(page)
    let peakBacking = 0
    const heap = async () => {
      const sample = await cdp.send('Runtime.getHeapUsage')
      peakBacking = Math.max(peakBacking, sample.backingStorageSize)
      return sample.usedSize
    }
    const startHeap=await heap()
    let peak=startHeap
    const tick=setInterval(async()=>{peak=Math.max(peak,await heap().catch(()=>0))},25)
    try {
      const parts=await page.evaluate(()=>document.querySelector('section').innerText)
      const sizes=[]
      let write=0,verify=0
      while(await button.count()){
        const start=performance.now()
        const wait=page.waitForEvent('download',{timeout:120000})
        await button.click()
        const download=await wait
        const path=await download.path()
        const written=performance.now()
        const picker=page.locator('input[type=file]').last()
        await picker.setInputFiles(path)
        await page.getByText(/照合日時/).nth(sizes.length).waitFor({timeout:120000})
        write+=written-start
        verify+=performance.now()-written
        sizes.push((await import('node:fs/promises').then(fs=>fs.stat(path))).size)
      }
      await page.getByText('全'+count+'件の内容を照合済み').waitFor()
      console.log(JSON.stringify({count,large,...stats,sizes,write,verify,startHeap,peak,peakBacking,parts:parts.slice(0,22)}))
    } finally {clearInterval(tick)}
    await context.close()
  }
} finally {await browser.close()}
