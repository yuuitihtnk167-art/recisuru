import './prototype.css'

const items = ['こめ', '麦茶', 'みそ', '乾めん', 'りんご', '無地ノート', '木綿とうふ', '緑茶', 'えんぴつ']
const money = new Intl.NumberFormat('ja-JP')

export function Sample({ wide, short }: { wide: boolean; short: boolean }) {
  const rows = Array.from({ length: short ? 8 : 48 }, (_, index) => ({
    number: index + 1,
    item: items[index >= 16 && index < 23 ? 0 : index % items.length],
    value: index >= 16 && index < 23 ? 120 : 95 + (index * 37 % 730),
  }))
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  return (
    <main className="p07-sample-page">
      <section className="p07-print-actions">
        <h1>印刷用ダミーレシート</h1>
        <div className="p07-actions">
          <a href={`?p07=sample${short ? '&short' : ''}`}>58 mm</a>
          <a href={`?p07=sample&wide${short ? '&short' : ''}`}>80 mm</a>
          <a href={`?p07=sample${wide ? '&wide' : ''}&short`}>短尺</a>
          <a href={`?p07=sample${wide ? '&wide' : ''}`}>長尺</a>
          <button type="button" onClick={() => window.print()}>印刷</button>
        </div>
        <p>A4・倍率 100% が目安です。紙の左右に沿って切り取ります。</p>
      </section>
      <section className={wide ? 'p07-paper p07-paper--wide' : 'p07-paper'} aria-label="架空のレシート">
        <h2>レシスル 試験商店</h2>
        <p>2026-12-12　試験原稿</p>
        <ol>
          {rows.map((row) => (
            <li key={row.number} className={row.number >= 32 && row.number <= 36 ? 'p07-paper-faint' : undefined}>
              <span>{String(row.number).padStart(2, '0')} {row.item}</span><span>¥{money.format(row.value)}</span>
            </li>
          ))}
        </ol>
        <p className="p07-paper-total">合計 ¥{money.format(total)}</p>
        <p>最終行 {rows.length}　以上</p>
      </section>
    </main>
  )
}
